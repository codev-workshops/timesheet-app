"""Keyed pseudonymization of identifiers and PII scrubbing of free text."""

from __future__ import annotations

import hashlib
import hmac
import re
from dataclasses import dataclass
from ipaddress import ip_address
from pathlib import Path
from typing import Iterable, Optional, Pattern

KEY_ENV_VAR = "TIMESHEET_ML_PSEUDONYM_KEY"
SYNTHETIC_DEV_KEY = "timesheet-ml-synthetic-dev-key"
MIN_CASE_INSENSITIVE_LEN = 3
MIN_NAME_TOKEN_LEN = 3

# Email local-part tokens that are roles, not people's names.
GENERIC_LOCAL_PARTS = frozenset(
    {
        "accounts",
        "admin",
        "billing",
        "contact",
        "dev",
        "finance",
        "hello",
        "help",
        "info",
        "mail",
        "noreply",
        "office",
        "sales",
        "support",
        "team",
        "test",
        "user",
    }
)

PLACEHOLDERS = ("<EMAIL>", "<URL>", "<PHONE>", "<CLIENT>", "<PERSON>", "<NAME>", "<ADDRESS>", "<IBAN>")

_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_TLDS = "com|net|org|io|co|ai|dev|app|biz|info|me|us|uk|de|fr|in|au|ca"
_AT = r"(?:@|\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\}|\bat\b)"
_DOT = r"(?:\.|\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\}|\bdot\b)"
_EMAIL_DOMAIN_PART = r"[a-z0-9](?:[a-z0-9-]*[a-z0-9])?"
_OBFUSCATED_EMAIL = re.compile(
    rf"(?<![\w.+%-])[\w.+%-]+\s*{_AT}\s*(?:{_EMAIL_DOMAIN_PART}\s*{_DOT}\s*)+(?:{_TLDS}|example|test)\b",
    re.IGNORECASE,
)
_URL = re.compile(rf"\bhttps?://\S+|\bwww\.\S+|(?<![\w@.-])(?:[A-Za-z0-9-]+\.)+(?:{_TLDS})\b(?:/\S*)?", re.IGNORECASE)
_ADDRESS = re.compile(
    r"(?<![\w./-])(?<!\d:)\d{1,6}[a-z]? +(?:[^\W_]+(?:['’-][^\W_]+)*\.? +){1,5}"
    r"(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|way|boulevard|blvd|court|ct|place|pl|terrace|ter)\b"
    r"(?:\.?(?:, *| +)(?:(?:apt|unit|suite|ste)\.? *#? *|#)[a-z]?\d+[a-z]?\b)?",
    re.IGNORECASE,
)
_IBAN = re.compile(
    r"\b[A-Z]{2}\d{2}(?:[A-Z0-9]{11,30}|(?:[ -][A-Z0-9]{4}){2,6}[ -][A-Z0-9]{1,4})\b",
    re.IGNORECASE,
)
_STRUCTURED_PII = (
    ("<EMAIL>", _OBFUSCATED_EMAIL),
    ("<ADDRESS>", _ADDRESS),
    ("<IBAN>", _IBAN),
)
_TECHNICAL_NUMBER = re.compile(
    r"(?<![\w.])v\d+(?:\.\d+)+(?:-[a-z][a-z0-9.-]*)?(?:\+[a-z0-9.-]+)?(?!\w|\.\d)"
    r"|(?<![\w.])\d{1,3}(?:\.\d{1,3}){2}(?!\w|\.\d)"
    r"|(?<![\w:.])(?:[0-9a-f]*:){2,}[0-9a-f:.]*(?![\w:])"
    r"|(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?!\w|\.\d)",
    re.IGNORECASE,
)
# Dates and times are kept; any other run of 7+ digits joined by phone punctuation (spaces, dots, dashes,
# slashes, parentheses, optional leading +) is a phone number: 07700 900123, (555)1234567, +15551234567.
MIN_PHONE_DIGITS = 7
_DATE_TIME = (
    r"\d{4}-\d{2}-\d{2}(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?|\d{1,2}:\d{2}(?::\d{2})?|\d{1,2}/\d{1,2}/\d{2,4}"
)
_EXTENSION = r" *(?:(?:, *)?(?:ext(?:ension)?\.?|x)|#) *\d+\b"
_NUMBERS = re.compile(
    rf"(?<!\d)(?:{_DATE_TIME})(?!\d)|(?<![\w+])(?P<num>\+?\(?\d(?:[\s().\-/]{{0,3}}\d)*)(?:{_EXTENSION})?",
    re.IGNORECASE,
)
_LEFTOVER_EXTENSION = re.compile(rf"<PHONE>{_EXTENSION}", re.IGNORECASE)
_STANDALONE_EXTENSION = re.compile(
    r"(?<![\w.])(?:ext\.? +|(?<!\bbrowser )extension\.? +|x(?!64\b|86\b)|(?<!\d )x +)\d+(?!\w|\.\d)",
    re.IGNORECASE,
)
# Validator: 7+ digits joined by any punctuation except commas (amounts), after dates/times are removed.
_LOOSE_DIGITS = re.compile(r"\d(?:[^\w<>,]{0,3}\d){6,}")
_LOOSE_DATE_TIME = re.compile(rf"(?<!\d)(?:{_DATE_TIME})(?!\d)")
_LOOSE_CONTACT = re.compile(rf"\S@\S|://|\bwww\.|(?<![\w@.-])(?:[A-Za-z0-9-]+\.)+(?:{_TLDS})\b", re.IGNORECASE)
# Word-like tokens; placeholders such as <CLIENT> are skipped by the guards.
_WORD = re.compile(r"(?<![\w<])[^\W\d_]+(?:['’-][^\W\d_]+)*(?![\w>])")
_CONTRACTION = re.compile(r"['’](?:s|t|re|ll|ve|d|m)$")
_SENTENCE_END = re.compile(r"(?:^|[.!?;:\n(\[\"])\W*$")
_NAME_PLACEHOLDER_GAP = re.compile(r"\s*<(?:NAME|PERSON)>\s*")
# Words after which an ambiguous name (May, Will, Grace) is taken as a person.
CONTACT_CUES = frozenset(
    "ask asked call called cc contact contacted email emailed meet met message messaged per ping pinged "
    "tell told text texted thank thanks with from".split()
)
COMMON_AFTER_NAME = 3000


def _word_lines(text: str) -> list[str]:
    return [line.strip() for line in text.splitlines() if line.strip() and not line.startswith("#")]


def _word_file(name: str) -> list[str]:
    return _word_lines(Path(__file__).with_name(name).read_text(encoding="utf-8"))


ALLOWED_WORDS = frozenset(_word_file("allowed_words.txt"))
_ENGLISH = _word_file("english_words.txt")
ENGLISH_WORDS = frozenset(_ENGLISH)
COMMON_WORDS = frozenset(_ENGLISH[:COMMON_AFTER_NAME])
_LEXICON_BYTES = Path(__file__).with_name("name_lexicon.txt").read_bytes()
_LEXICON = _word_lines(_LEXICON_BYTES.decode("utf-8"))
NAME_LEXICON = frozenset(w for w in _LEXICON if not w.startswith("~"))
AMBIGUOUS_NAMES = frozenset(w[1:] for w in _LEXICON if w.startswith("~"))
NAME_LEXICON_METADATA = {
    "sha256": hashlib.sha256(_LEXICON_BYTES).hexdigest(),
    "entries": len(NAME_LEXICON | AMBIGUOUS_NAMES),
    "bytes": len(_LEXICON_BYTES),
}
_HONORIFIC_NAME = re.compile(r"\b(?:Mr|Mrs|Ms|Mx|Dr|Prof)\.?\s+[A-Z][A-Za-z'-]+")
_LOCAL_PART_SPLIT = re.compile(r"[^a-z]+")


class Pseudonymizer:
    """HMAC-SHA256 pseudonyms; stable for a given key, not reversible without it."""

    def __init__(self, key: str):
        if not key:
            raise ValueError("A non-empty pseudonymization key is required")
        self._key = key.encode("utf-8")

    def token(self, namespace: str, value: str, length: int = 12) -> str:
        digest = hmac.new(self._key, f"{namespace}:{value}".encode("utf-8"), hashlib.sha256)
        return digest.hexdigest()[:length]

    def user(self, email: str) -> str:
        return "user_" + self.token("user", email.strip().lower())

    def client(self, user_email: str, client_id) -> str:
        """Tenant-scoped: the same company name under two users gets two unrelated keys."""
        return "client_" + self.token("client", f"{user_email.strip().lower()}:{client_id}")

    def record(self, entry_id) -> str:
        return "rec_" + self.token("record", str(entry_id), 16)


def _word_pattern(words: Iterable[str], flags: int = 0) -> Optional[Pattern]:
    words = sorted({w for w in words if w}, key=lambda w: (-len(w), w))
    if not words:
        return None
    # `<`/`>` guards keep placeholders such as <CLIENT> from being rescrubbed.
    return re.compile(r"(?<![\w<])(" + "|".join(re.escape(w) for w in words) + r")(?![\w>])", flags)


def person_name_tokens(emails: Iterable[str], extra_names: Iterable[str] = ()) -> set[str]:
    """Name tokens of known people: email local parts (alice.smith -> alice, smith) plus a denylist."""
    tokens = set()
    for email in emails:
        local = str(email).strip().lower().split("@", 1)[0]
        tokens.update(t for t in _LOCAL_PART_SPLIT.split(local) if len(t) >= MIN_NAME_TOKEN_LEN)
    tokens -= GENERIC_LOCAL_PARTS
    for name in extra_names:
        tokens.update(t for t in str(name).strip().lower().split() if len(t) >= MIN_NAME_TOKEN_LEN)
    return tokens


def _parts(token: str) -> list[str]:
    word = _CONTRACTION.sub("", token.lower())
    return [p for p in re.split(r"['’-]", word) if len(p) > 1]


def _scrub_number(m: re.Match) -> str:
    num = m.group("num")
    if num is None or sum(c.isdigit() for c in num) < MIN_PHONE_DIGITS:
        return m.group(0)
    return "<PHONE>"


def _technical_spans(text: str) -> Iterable[tuple[int, int]]:
    for m in _TECHNICAL_NUMBER.finditer(text):
        token = m.group().rstrip(".")
        if ":" in token or (token.count(".") == 3 and token[0].isdigit()):
            try:
                ip_address(token)
            except ValueError:
                continue
        yield m.start(), m.start() + len(token)


def _scrub_numbers(text: str) -> str:
    def scrub_part(part: str) -> str:
        part = _NUMBERS.sub(_scrub_number, part)
        part = _LEFTOVER_EXTENSION.sub("<PHONE>", part)
        return _STANDALONE_EXTENSION.sub("<PHONE>", part)

    parts = []
    pos = 0
    for start, end in _technical_spans(text):
        parts.extend((scrub_part(text[pos:start]), text[start:end]))
        pos = end
    parts.append(scrub_part(text[pos:]))
    return "".join(parts)


def _mask_technical_numbers(text: str) -> str:
    for start, end in reversed(list(_technical_spans(text))):
        text = text[:start] + " " * (end - start) + text[end:]
    return text


def name_spans(text: str) -> list[tuple[int, int]]:
    """Spans of words that look like person names, whatever their case.

    A word is a name when it is in the name lexicon; when it is an ambiguous name (May, Grace) right
    after a contact cue, before a capitalized non-task word, or capitalized mid-sentence outside Title
    Case text; when it is capitalized
    and in neither the task allowlist nor the English word list; or when it directly follows a name
    and is not a task word (capitalized) or a task/common word (lowercase), which catches surnames.
    """
    tokens = list(_WORD.finditer(text))
    title_case = len(tokens) >= 3 and all(t.group(0)[0].isupper() for t in tokens)
    spans, prev, prev_name = [], None, False
    for i, t in enumerate(tokens):
        token, parts = t.group(0), _parts(t.group(0))
        gap = text[prev.end() : t.start()] if prev else text[: t.start()]
        adjacent = prev is not None and gap.isspace()
        after_name = (adjacent and prev_name) or bool(_NAME_PLACEHOLDER_GAP.fullmatch(gap))
        cue = adjacent and prev.group(0).lower() in CONTACT_CUES
        initial = prev is None and not gap.strip() or bool(_SENTENCE_END.search(text[: t.start()]))
        cap = token[0].isupper()
        if not parts:
            is_name = False
        elif any(p in NAME_LEXICON for p in parts):
            is_name = True
        elif after_name:
            vocab = ALLOWED_WORDS if cap else ALLOWED_WORDS | COMMON_WORDS
            is_name = not all(p in vocab for p in parts)
        elif any(p in AMBIGUOUS_NAMES for p in parts):
            nxt = tokens[i + 1] if i + 1 < len(tokens) else None
            # "Grace Hopper reviewed": a capitalized non-task word right after makes it a full name.
            full_name = (
                cap
                and nxt is not None
                and text[t.end() : nxt.start()].isspace()
                and nxt.group(0)[0].isupper()
                and not all(p in ALLOWED_WORDS for p in _parts(nxt.group(0)))
            )
            is_name = cue or full_name or (cap and not initial and not title_case)
        else:
            is_name = cap and not all(p in ALLOWED_WORDS or p in ENGLISH_WORDS for p in parts)
        if is_name:
            spans.append((t.start(), t.end()))
        prev, prev_name = t, is_name
    return spans


@dataclass(frozen=True)
class Scrubber:
    """Replaces emails, URLs, phone numbers, client names and person names in free text.

    Known client and person names (the vocabulary) are replaced first; then ``name_spans`` replaces
    every remaining word that looks like a name with ``<NAME>``. ``find`` rechecks redaction rules;
    the dataset builder also runs the separate contextual name audit.
    """

    client_ci: Optional[Pattern] = None
    client_cs: Optional[Pattern] = None
    person: Optional[Pattern] = None

    def _patterns(self):
        yield "<CLIENT>", self.client_ci
        yield "<CLIENT>", self.client_cs
        yield "<PERSON>", self.person

    def scrub(self, text: str) -> str:
        text = _EMAIL.sub("<EMAIL>", text)
        for placeholder, pattern in _STRUCTURED_PII:
            text = pattern.sub(placeholder, text)
        text = _URL.sub("<URL>", text)
        text = _scrub_numbers(text)
        text = _HONORIFIC_NAME.sub("<PERSON>", text)
        for placeholder, pattern in self._patterns():
            if pattern is not None:
                text = pattern.sub(placeholder, text)
        for start, end in reversed(name_spans(_mask_technical_numbers(text))):
            text = text[:start] + "<NAME>" + text[end:]
        return text

    def find(self, text: str) -> list[str]:
        hits = _LOOSE_CONTACT.findall(text) + _HONORIFIC_NAME.findall(text)
        hits += _LEFTOVER_EXTENSION.findall(text)
        hits += [m.group() for _, pattern in _STRUCTURED_PII for m in pattern.finditer(text)]
        masked = _mask_technical_numbers(text)
        hits += _STANDALONE_EXTENSION.findall(_LEFTOVER_EXTENSION.sub("<PHONE>", masked))
        hits += _LOOSE_DIGITS.findall(_LOOSE_DATE_TIME.sub(" ", masked))
        hits += [text[a:b] for a, b in name_spans(masked)]
        for _, pattern in self._patterns():
            if pattern is not None:
                hits.extend(m.group(0) for m in pattern.finditer(text))
        return hits


def build_scrubber(
    client_names: Iterable[str], user_emails: Iterable[str] = (), extra_person_names: Iterable[str] = ()
) -> Scrubber:
    names = {str(n).strip() for n in client_names if n and str(n).strip()}
    # Short names ("HP", "3M") are matched case-sensitively so ordinary words are not scrubbed.
    long_names = {n for n in names if len(n) >= MIN_CASE_INSENSITIVE_LEN}
    return Scrubber(
        client_ci=_word_pattern(long_names, re.IGNORECASE),
        client_cs=_word_pattern(names - long_names),
        person=_word_pattern(person_name_tokens(user_emails, extra_person_names), re.IGNORECASE),
    )
