"""FastAPI app factory: /predict, /health and /model-info (COD-11)."""

from __future__ import annotations

import asyncio
import datetime as dt
import hmac
import json
import logging
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from threading import BoundedSemaphore
from typing import Callable

import numpy as np
from fastapi import FastAPI, Request
from fastapi.openapi.utils import get_openapi
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from threadpoolctl import threadpool_limits

from timesheet_ml.data.pseudonymize import Pseudonymizer, build_scrubber
from timesheet_ml.training import prediction_bounds, round_hours

from . import auth, schemas
from .artifact import ArtifactError, LoadedModel, load_artifact
from .config import Settings
from .histogram import PredictionHistogram
from .limits import FixedWindowLimiter

MAX_BODY_BYTES = 16 * 1024
ROUTES = ("/predict", "/health", "/model-info")
UNAVAILABLE = "Prediction unavailable"
logger = logging.getLogger("timesheet_serving")
REQUEST_ID_HEADER = {
    "X-Request-ID": {"description": "UUID4 generated per request", "schema": {"type": "string", "format": "uuid"}}
}
RETRY_AFTER_HEADER = {
    "Retry-After": {"description": "Seconds until the window resets", "schema": {"type": "integer", "minimum": 1}}
}


def _responses(models: dict) -> dict:
    responses = {}
    for status, model in models.items():
        headers = dict(REQUEST_ID_HEADER)
        if status == 429:
            headers.update(RETRY_AFTER_HEADER)
        responses[status] = {"model": model, "headers": headers}
    return responses


class _Reject(Exception):
    def __init__(self, status: int, body: dict, headers: dict | None = None):
        self.response = JSONResponse(body, status_code=status, headers=headers)


def _unavailable(code: str) -> _Reject:
    return _Reject(503, {"error": UNAVAILABLE, "code": code})


@dataclass
class ServiceState:
    settings: Settings
    clock: Callable[[], float]
    model: LoadedModel | None = None
    model_reason: str | None = "model_missing"
    pseudonymizer: Pseudonymizer | None = None
    executor: ThreadPoolExecutor | None = None
    slots: BoundedSemaphore | None = None
    histogram: PredictionHistogram = field(default_factory=PredictionHistogram)

    @property
    def health_reason(self) -> str | None:
        if not self.settings.auth_configured:
            return "auth_misconfigured"
        if self.pseudonymizer is None:
            return "pseudonym_misconfigured"
        return self.model_reason

    @property
    def model_version(self) -> str | None:
        return self.model.version if self.model else None

    def load(self) -> None:
        self.histogram.reset()
        if self.settings.pseudonym_configured:
            self.pseudonymizer = Pseudonymizer(self.settings.pseudonym_key)
        try:
            self.model = load_artifact(self.settings.model_root, self.settings.model_dir, self.settings.model_sha256)
            self.model_reason = None
        except ArtifactError as exc:
            self.model, self.model_reason = None, exc.reason
        except Exception:
            self.model, self.model_reason = None, "model_invalid"
        self.executor = ThreadPoolExecutor(max_workers=self.settings.max_workers, thread_name_prefix="inference")
        self.slots = BoundedSemaphore(self.settings.max_workers)


def _log(record: dict) -> None:
    logger.info(json.dumps(record, separators=(",", ":")))


class RequestContextMiddleware:
    """Outermost app middleware: request IDs, one sanitized log line, and opaque 500s."""

    def __init__(self, app, state: ServiceState):
        self.app = app
        self.state = state

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        request_id = str(uuid.uuid4())
        started = time.perf_counter()
        status = {"code": 500, "started": False}

        async def send_with_id(message):
            if message["type"] == "http.response.start":
                status["code"], status["started"] = message["status"], True
                headers = [(k, v) for k, v in message.get("headers", []) if k.lower() != b"x-request-id"]
                message = {**message, "headers": [*headers, (b"x-request-id", request_id.encode())]}
            await send(message)
            if (
                message["type"] == "http.response.body"
                and not message.get("more_body")
                and status["code"] == 200
                and "prediction_hours" in scope
            ):
                self.state.histogram.record(self.state.clock(), self.state.model_version, scope.pop("prediction_hours"))

        try:
            await self.app(scope, receive, send_with_id)
        except Exception as exc:
            _log(
                {
                    "event": "unhandled_exception",
                    "request_id": request_id,
                    "exception_type": type(exc).__name__,
                    "message": "Unhandled exception",
                }
            )
            if not status["started"]:
                response = JSONResponse({"error": "Internal server error"}, status_code=500)
                await response(scope, receive, send_with_id)
            status["code"] = 500
        finally:
            path = scope.get("path", "")
            _log(
                {
                    "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds"),
                    "request_id": request_id,
                    "route": path if path in ROUTES else "unmatched",
                    "status": status["code"],
                    "latency_ms": round((time.perf_counter() - started) * 1000, 3),
                    "model_version": self.state.model_version,
                }
            )


def _peer(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _utc_date(timestamp: float) -> str:
    return dt.datetime.fromtimestamp(timestamp, dt.timezone.utc).date().isoformat()


async def _read_body(request: Request) -> bytes:
    declared = request.headers.get("content-length")
    if declared is not None and (not declared.isdigit() or int(declared) > MAX_BODY_BYTES):
        raise _Reject(413, {"error": "Payload too large"})
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > MAX_BODY_BYTES:
            raise _Reject(413, {"error": "Payload too large"})
    return bytes(body)


def _is_json(content_type: str | None) -> bool:
    return (content_type or "").split(";", 1)[0].strip().lower() == "application/json"


def _validation(details: list[dict]) -> _Reject:
    return _Reject(400, {"error": "Validation error", "details": details})


def _run_prediction(model, features: dict, radius: float) -> tuple[float, float, float]:
    predicted = round_hours(np.asarray(model.predict(features), dtype=float).reshape(-1)[:1])
    lower, upper = prediction_bounds(predicted, radius)
    return float(predicted[0]), float(lower[0]), float(upper[0])


def create_app(settings: Settings | None = None, clock: Callable[[], float] = time.time) -> FastAPI:
    settings = settings or Settings.from_env()
    state = ServiceState(settings=settings, clock=clock)
    window = settings.rate_limit_window_s
    tenant_limiter = FixedWindowLimiter(settings.rate_limit_per_tenant, window, clock)
    auth_fail_limiter = FixedWindowLimiter(settings.rate_limit_auth_fail_per_ip, window, clock)

    @asynccontextmanager
    async def lifespan(_app):
        threadpool_limits(limits=1)
        state.load()
        try:
            yield
        finally:
            state.executor.shutdown(wait=False, cancel_futures=True)

    docs = settings.enable_docs
    app = FastAPI(
        title="Timesheet ML serving",
        version="1.0.0",
        lifespan=lifespan,
        docs_url="/docs" if docs else None,
        redoc_url="/redoc" if docs else None,
        openapi_url="/openapi.json" if docs else None,
    )
    app.state.service = state
    app.state.tenant_limiter = tenant_limiter
    app.state.auth_fail_limiter = auth_fail_limiter

    def auth_failure(request: Request, status: int, error: str) -> _Reject:
        peer = _peer(request)
        retry = auth_fail_limiter.retry_after(peer)
        if retry is not None:
            return _Reject(429, {"error": "Rate limit exceeded"}, {"Retry-After": str(retry)})
        auth_fail_limiter.hit(peer)
        return _Reject(status, {"error": error})

    def authenticate(request: Request) -> auth.Identity:
        if not settings.auth_configured:
            raise _unavailable("model_unavailable")
        try:
            token = auth.bearer_token(request.headers.getlist("authorization"))
            return auth.verify(token, settings.jwt_secret, state.clock())
        except auth.AuthError:
            raise auth_failure(request, 401, "Unauthorized") from None

    @app.exception_handler(_Reject)
    async def _reject(_request, exc: _Reject):
        return exc.response

    @app.exception_handler(StarletteHTTPException)
    async def _http(_request, exc: StarletteHTTPException):
        if exc.status_code == 405:
            return JSONResponse({"error": "Method not allowed"}, status_code=405)
        return JSONResponse({"error": "Not found"}, status_code=404)

    @app.get(
        "/health",
        responses=_responses({200: schemas.HealthOk, 503: schemas.HealthUnavailable}),
        response_model=None,
    )
    async def health():
        reason = state.health_reason
        if reason:
            return JSONResponse({"status": "unhealthy", "reason": reason}, status_code=503)
        return {"status": "ok", "model_version": state.model_version}

    @app.get(
        "/model-info",
        response_model=None,
        responses=_responses(
            {200: schemas.ModelInfo, 401: schemas.ErrorBody, 429: schemas.ErrorBody, 503: schemas.UnavailableBody}
        ),
    )
    async def model_info(request: Request):
        authenticate(request)
        if state.pseudonymizer is None or state.model is None:
            raise _unavailable("model_unavailable")
        meta = state.model.metadata
        return {
            "model_version": meta["version"],
            "checksum": state.model.checksum,
            "input_schema": dict(meta["feature_schema"]["inputs"]),
            "interval_level": state.model.interval_level,
            "library_versions": {"python": str(meta["python"]), "sklearn": str(meta["sklearn"])},
        }

    @app.get("/operator/prediction-histogram", include_in_schema=False)
    async def prediction_histogram(request: Request):
        if not settings.operator_token:
            raise _Reject(503, {"error": "Operator access unavailable"})
        if "x-user-email" in request.headers:
            raise _Reject(403, {"error": "Forbidden"})
        credentials = request.headers.getlist("authorization")
        if not credentials:
            raise _Reject(401, {"error": "Unauthorized"})
        try:
            token = auth.bearer_token(credentials)
        except auth.AuthError:
            raise _Reject(403, {"error": "Forbidden"}) from None
        if not hmac.compare_digest(token.encode(), settings.operator_token.encode()):
            raise _Reject(403, {"error": "Forbidden"})
        if settings.auth_configured:
            try:
                auth.verify(token, settings.jwt_secret, state.clock())
            except auth.AuthError:
                pass
            else:
                raise _Reject(403, {"error": "Forbidden"})
        return state.histogram.report(state.clock(), state.model_version)

    @app.post(
        "/predict",
        response_model=None,
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {"application/json": {"schema": {"$ref": "#/components/schemas/PredictRequest"}}},
            }
        },
        responses=_responses(
            {
                200: schemas.PredictResponse,
                400: schemas.ValidationErrorBody,
                401: schemas.ErrorBody,
                403: schemas.ErrorBody,
                413: schemas.ErrorBody,
                415: schemas.ErrorBody,
                429: schemas.ErrorBody,
                500: schemas.ErrorBody,
                503: schemas.UnavailableBody,
            }
        ),
    )
    async def predict(request: Request):
        identity = authenticate(request)
        if not _is_json(request.headers.get("content-type")):
            raise _Reject(415, {"error": "Unsupported media type"})
        raw = await _read_body(request)
        try:
            payload = json.loads(raw)
        except (UnicodeDecodeError, ValueError):
            raise _validation([{"field": "body", "message": "must be valid JSON"}]) from None
        details = schemas.validation_details(payload)
        if details:
            raise _validation(details)
        client_id = payload.get("client_id")
        if client_id is not None and client_id != identity.cid:
            raise auth_failure(request, 403, "Forbidden")
        if state.pseudonymizer is None or state.model is None:
            raise _unavailable("model_unavailable")
        tenant_key = state.pseudonymizer.user(identity.sub)
        retry = tenant_limiter.acquire(tenant_key)
        if retry is not None:
            raise _Reject(429, {"error": "Rate limit exceeded"}, {"Retry-After": str(retry)})
        tenant_model = state.model.models.get(tenant_key)
        if tenant_model is None:
            raise _unavailable("tenant_model_unavailable")
        features = {
            "description": payload["description"].strip(),
            "client_key": state.pseudonymizer.client(identity.sub, client_id) if client_id is not None else None,
            "department": None,
            "weekday": None,
            "date": payload.get("date") or _utc_date(state.clock()),
            "user_key": tenant_key,
        }
        predicted, lower, upper = await _infer(state, tenant_model, features, identity.sub)
        request.scope["prediction_hours"] = predicted
        return {
            "predicted_hours": predicted,
            "lower": lower,
            "upper": upper,
            "interval_level": state.model.interval_level,
            "confidence": None,
            "model_version": state.model.version,
        }

    def openapi():
        if app.openapi_schema is None:
            schema = get_openapi(title=app.title, version=app.version, routes=app.routes)
            schema["components"]["schemas"]["PredictRequest"] = schemas.PredictRequest.model_json_schema(
                ref_template="#/components/schemas/{model}"
            )
            app.openapi_schema = schema
        return app.openapi_schema

    app.openapi = openapi
    app.add_middleware(RequestContextMiddleware, state=state)
    return app


def _scrub_and_predict(model, features: dict, sub: str) -> tuple[float, float, float]:
    scrubber = build_scrubber([], user_emails=[sub])
    features = {**features, "description": scrubber.scrub(features["description"])}
    return _run_prediction(model, features, model.radius_hours)


async def _infer(state: ServiceState, model, features: dict, sub: str) -> tuple[float, float, float]:
    if not state.slots.acquire(blocking=False):
        raise _unavailable("timeout")
    try:
        future = state.executor.submit(_scrub_and_predict, model, features, sub)
    except BaseException:
        state.slots.release()
        raise
    future.add_done_callback(lambda _f: state.slots.release())
    try:
        return await asyncio.wait_for(asyncio.wrap_future(future), state.settings.timeout_ms / 1000)
    except TimeoutError:
        raise _unavailable("timeout") from None
