"""Request/response models. Requests are validated manually so errors never echo input (AC-5)."""

from __future__ import annotations

import datetime as dt
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr, ValidationError, field_validator

_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
FIELD_MESSAGES = {
    "description": "must be a string with 1 to 1000 characters after trimming",
    "client_id": "must be a positive integer or null",
    "date": "must be a valid calendar date in YYYY-MM-DD format or null",
}


class PredictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    description: StrictStr = Field(min_length=1, max_length=1000)
    client_id: StrictInt | None = Field(default=None, gt=0)
    date: StrictStr | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")

    @field_validator("description", mode="before")
    @classmethod
    def _trim(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("date")
    @classmethod
    def _calendar(cls, value):
        if value is not None:
            if not _DATE.fullmatch(value):
                raise ValueError("invalid date")
            dt.date.fromisoformat(value)
        return value


class PredictResponse(BaseModel):
    predicted_hours: float = Field(ge=0.25, le=24, multiple_of=0.25)
    lower: float = Field(ge=0.25, le=24, multiple_of=0.25)
    upper: float = Field(ge=0.25, le=24, multiple_of=0.25)
    interval_level: float = Field(gt=0, lt=1)
    confidence: None = None
    model_version: str


class ErrorDetail(BaseModel):
    field: str
    message: str


class ValidationErrorBody(BaseModel):
    error: Literal["Validation error"]
    details: list[ErrorDetail]


class ErrorBody(BaseModel):
    error: str


class UnavailableBody(BaseModel):
    error: Literal["Prediction unavailable"]
    code: Literal["model_unavailable", "tenant_model_unavailable", "timeout"]


class HealthOk(BaseModel):
    status: Literal["ok"]
    model_version: str


class HealthUnavailable(BaseModel):
    status: Literal["unhealthy"]
    reason: Literal[
        "model_missing",
        "model_integrity_failed",
        "model_runtime_mismatch",
        "model_invalid",
        "pseudonym_misconfigured",
        "auth_misconfigured",
    ]


class ModelInfo(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model_version: str
    checksum: str
    input_schema: dict[str, str]
    interval_level: float
    library_versions: dict[str, str]


def validation_details(obj) -> list[dict] | None:
    """Return sanitized error details, or None when `obj` is a valid request.

    Unknown keys are reported as `body` so no client-chosen text is echoed back.
    """
    if not isinstance(obj, dict):
        return [{"field": "body", "message": "must be a JSON object"}]
    try:
        PredictRequest.model_validate(obj)
    except ValidationError as exc:
        details = []
        for error in exc.errors():
            if error["type"] == "extra_forbidden":
                detail = {"field": "body", "message": "contains unknown fields"}
            else:
                name = str(error["loc"][0])
                message = "is required" if error["type"] == "missing" else FIELD_MESSAGES[name]
                detail = {"field": name, "message": message}
            if detail not in details:
                details.append(detail)
        return details
    return None
