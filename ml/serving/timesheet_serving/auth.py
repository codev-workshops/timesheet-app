"""Service JWT verification (AC-1). HS256 only; times checked against an injectable clock."""

from __future__ import annotations

import re
from dataclasses import dataclass

import jwt

AUDIENCE = "timesheet-ml"
ISSUER = "timesheet-backend"
MAX_LIFETIME_S = 60
SKEW_S = 5
_EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


class AuthError(Exception):
    pass


@dataclass(frozen=True)
class Identity:
    sub: str
    cid: int | None


def _number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def bearer_token(authorization_headers: list[str]) -> str:
    if len(authorization_headers) != 1:
        raise AuthError()
    scheme, _, token = authorization_headers[0].strip().partition(" ")
    token = token.strip()
    if scheme.lower() != "bearer" or not token or " " in token:
        raise AuthError()
    return token


def verify(token: str, secret: str, now: float) -> Identity:
    try:
        if jwt.get_unverified_header(token).get("alg") != "HS256":
            raise AuthError()
        claims = jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            audience=AUDIENCE,
            issuer=ISSUER,
            options={
                "require": ["sub", "aud", "iss", "iat", "exp"],
                "verify_exp": False,
                "verify_iat": False,
                "verify_nbf": False,
            },
        )
    except jwt.PyJWTError:
        raise AuthError() from None
    iat, exp = claims.get("iat"), claims.get("exp")
    if not (_number(iat) and _number(exp)):
        raise AuthError()
    if now > exp + SKEW_S or iat > now + SKEW_S or exp <= iat or exp - iat > MAX_LIFETIME_S:
        raise AuthError()
    sub = claims.get("sub")
    if not isinstance(sub, str) or not _EMAIL.fullmatch(sub.strip().lower()):
        raise AuthError()
    cid = claims.get("cid")
    if cid is not None and (not isinstance(cid, int) or isinstance(cid, bool) or cid < 1):
        raise AuthError()
    return Identity(sub=sub.strip().lower(), cid=cid)
