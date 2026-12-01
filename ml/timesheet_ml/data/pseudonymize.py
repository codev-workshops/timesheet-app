"""Keyed pseudonymization of identifiers and PII scrubbing of free text."""
from __future__ import annotations

import hashlib
import hmac
import re
from typing import Iterable

KEY_ENV_VAR = "TIMESHEET_ML_PSEUDONYM_KEY"
SYNTHETIC_DEV_KEY = "timesheet-ml-synthetic-dev-key"
MIN_CLIENT_NAME_LEN = 3

_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_URL = re.compile(r"\bhttps?://\S+|\bwww\.\S+", re.IGNORECASE)
_PHONE_CANDIDATE = re.compile(r"\+?\d[\d\s().-]{7,}\d")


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

    def client(self, name: str) -> str:
        return "client_" + self.token("client", name.strip().lower())

    def record(self, entry_id) -> str:
        return "rec_" + self.token("record", str(entry_id), 16)


def _replace_phones(text: str) -> str:
    def repl(match: re.Match) -> str:
        digits = sum(ch.isdigit() for ch in match.group(0))
        return "<PHONE>" if digits >= 9 else match.group(0)

    return _PHONE_CANDIDATE.sub(repl, text)


def client_name_pattern(names: Iterable[str]):
    names = sorted({n.strip() for n in names if n and len(n.strip()) >= MIN_CLIENT_NAME_LEN}, key=len, reverse=True)
    if not names:
        return None
    return re.compile(r"(?<!\w)(" + "|".join(re.escape(n) for n in names) + r")(?!\w)", re.IGNORECASE)


def scrub_text(text: str, client_pattern, pseudonymizer: Pseudonymizer) -> str:
    """Remove emails, URLs, phone numbers and client names from a description."""
    text = _EMAIL.sub("<EMAIL>", text)
    text = _URL.sub("<URL>", text)
    text = _replace_phones(text)
    if client_pattern is not None:
        text = client_pattern.sub(lambda m: pseudonymizer.client(m.group(0)), text)
    return text


def find_pii(text: str, client_pattern) -> list[str]:
    hits = _EMAIL.findall(text)
    if client_pattern is not None:
        hits.extend(m.group(0) for m in client_pattern.finditer(text))
    return hits
