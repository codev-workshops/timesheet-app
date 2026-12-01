"""Service settings read once from the environment at startup."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Mapping

DEFAULT_MODEL_ROOT = "/app/models"
MIN_JWT_SECRET_BYTES = 32


def _int(env: Mapping[str, str], name: str, default: int) -> int:
    value = env.get(name, "").strip()
    if not value:
        return default
    parsed = int(value)
    if parsed < 1:
        raise ValueError(f"{name} must be a positive integer")
    return parsed


@dataclass(frozen=True)
class Settings:
    jwt_secret: str | None = None
    pseudonym_key: str | None = None
    model_root: str = DEFAULT_MODEL_ROOT
    model_dir: str = ""
    model_sha256: str | None = None
    enable_docs: bool = False
    rate_limit_per_tenant: int = 60
    rate_limit_auth_fail_per_ip: int = 20
    rate_limit_window_s: int = 60
    max_workers: int = 2
    timeout_ms: int = 1000
    operator_token: str | None = field(default=None, repr=False)

    @property
    def auth_configured(self) -> bool:
        return bool(self.jwt_secret) and len(self.jwt_secret.encode("utf-8")) >= MIN_JWT_SECRET_BYTES

    @property
    def pseudonym_configured(self) -> bool:
        return bool(self.pseudonym_key)

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> "Settings":
        env = os.environ if env is None else env
        return cls(
            jwt_secret=env.get("ML_SERVICE_JWT_SECRET") or None,
            pseudonym_key=env.get("TIMESHEET_ML_PSEUDONYM_KEY") or None,
            model_root=env.get("ML_MODEL_ROOT") or DEFAULT_MODEL_ROOT,
            model_dir=env.get("ML_MODEL_DIR", ""),
            model_sha256=env.get("ML_MODEL_SHA256") or None,
            enable_docs=env.get("ML_SERVING_ENABLE_DOCS", "false").strip().lower() == "true",
            rate_limit_per_tenant=_int(env, "ML_RATE_LIMIT_PER_TENANT", 60),
            rate_limit_auth_fail_per_ip=_int(env, "ML_RATE_LIMIT_AUTH_FAIL_PER_IP", 20),
            max_workers=_int(env, "ML_INFERENCE_MAX_WORKERS", 2),
            timeout_ms=_int(env, "ML_INFERENCE_TIMEOUT_MS", 1000),
            operator_token=env.get("ML_OPERATOR_TOKEN") or None,
        )
