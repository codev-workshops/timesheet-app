"""Keyed pseudonymization of identifiers and PII scrubbing of free text."""

from __future__ import annotations

import hashlib
import hmac
import re
from dataclasses import dataclass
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

PLACEHOLDERS = ("<EMAIL>", "<URL>", "<PHONE>", "<CLIENT>", "<PERSON>")

_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_URL = re.compile(r"\bhttps?://\S+|\bwww\.\S+", re.IGNORECASE)
# Phone-like digit grouping only (e.g. +1 (555) 123-4567, 555-123-4567, +44 20 7946 0958):
# a bare run of digits (ticket/order numbers) or a date plus time is not a phone number.
_PHONE = re.compile(r"(?<![\w-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]\d{3,4}(?![\w-])")
_ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}")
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


@dataclass(frozen=True)
class Scrubber:
    """Replaces emails, URLs, phone numbers, client names and known person names in free text."""

    client_ci: Optional[Pattern] = None
    client_cs: Optional[Pattern] = None
    person: Optional[Pattern] = None

    def _patterns(self):
        yield "<CLIENT>", self.client_ci
        yield "<CLIENT>", self.client_cs
        yield "<PERSON>", self.person

    def scrub(self, text: str) -> str:
        text = _EMAIL.sub("<EMAIL>", text)
        text = _URL.sub("<URL>", text)
        text = _PHONE.sub(lambda m: m.group(0) if _ISO_DATE.match(m.group(0)) else "<PHONE>", text)
        text = _HONORIFIC_NAME.sub("<PERSON>", text)
        for placeholder, pattern in self._patterns():
            if pattern is not None:
                text = pattern.sub(placeholder, text)
        return text

    def find(self, text: str) -> list[str]:
        hits = _EMAIL.findall(text) + _URL.findall(text) + _HONORIFIC_NAME.findall(text)
        hits += [m.group(0) for m in _PHONE.finditer(text) if not _ISO_DATE.match(m.group(0))]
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
