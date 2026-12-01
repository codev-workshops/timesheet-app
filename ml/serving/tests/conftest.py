import hashlib
import json
import shutil
import sys
import time
from pathlib import Path

import joblib
import jwt
import pytest
from starlette.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parent))

import serving_stubs  # noqa: E402
from timesheet_serving.app import create_app  # noqa: E402
from timesheet_serving.artifact import bundle_sha256  # noqa: E402
from timesheet_serving.config import Settings  # noqa: E402

from timesheet_ml.data.pseudonymize import SYNTHETIC_DEV_KEY, Pseudonymizer  # noqa: E402
from timesheet_ml.training import TenantModel  # noqa: E402

ML_ROOT = Path(__file__).resolve().parents[2]
PINNED_DIR = ML_ROOT / "models" / "cod10-01f21ac1f5b4"
PINNED_META = json.loads((PINNED_DIR / "metadata.json").read_text())
# Trusted promotion pin for the approved COD-10 release: SHA256 over both files (AC-4).
PINNED_BUNDLE_SHA256 = "42d873f72d734b0c4744fde4e76ba7da4ed8c4c05043172d42fb3c1dfaf63480"
SECRET = "s" * 40
NOW = 1_800_000_000.0
A, B = "a@x.com", "b@x.com"


class Clock:
    def __init__(self, now: float = NOW):
        self.now = now

    def __call__(self) -> float:
        return self.now


def tenant_key(sub: str, key: str = SYNTHETIC_DEV_KEY) -> str:
    return Pseudonymizer(key).user(sub)


def make_token(sub: str = A, now: float = NOW, secret: str = SECRET, **overrides) -> str:
    claims = {"sub": sub, "aud": "timesheet-ml", "iss": "timesheet-backend", "iat": int(now), "exp": int(now) + 30}
    claims.update(overrides)
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, secret, algorithm="HS256")


def auth(sub: str = A, **overrides) -> dict:
    return {"Authorization": f"Bearer {make_token(sub, **overrides)}"}


def write_bundle(directory: Path, models, **metadata_overrides) -> str:
    directory.mkdir(parents=True, exist_ok=True)
    joblib.dump(models, directory / "model.joblib")
    digest = hashlib.sha256((directory / "model.joblib").read_bytes()).hexdigest()
    metadata = {**PINNED_META, "artifact_sha256": digest, "version": f"cod10-{digest[:12]}"}
    metadata.update(metadata_overrides)
    (directory / "metadata.json").write_text(json.dumps(metadata))
    return pin(directory)


def pin(directory: Path) -> str:
    return bundle_sha256((directory / "model.joblib").read_bytes(), (directory / "metadata.json").read_bytes())


def const(value: float, radius: float = 0.5, name: str = "const") -> TenantModel:
    return TenantModel(serving_stubs.ConstPipeline(value, name), value, radius)


@pytest.fixture(autouse=True)
def _reset_stubs():
    serving_stubs.CALLS.clear()
    serving_stubs.EVENTS.clear()
    yield


@pytest.fixture
def model_root(tmp_path) -> Path:
    root = tmp_path / "models"
    root.mkdir()
    return root


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def serve(model_root, clock):
    """Start a service (lifespan included) over a bundle written into the model root."""
    clients = []

    def _serve(models=None, *, digest=None, peer="10.0.0.1", **settings_overrides):
        if models is not None and "model_sha256" not in settings_overrides:
            digest = write_bundle(model_root / "bundle", models)
        settings = Settings(
            **{
                "jwt_secret": SECRET,
                "pseudonym_key": SYNTHETIC_DEV_KEY,
                "model_root": str(model_root),
                "model_dir": "bundle",
                "model_sha256": digest,
                **settings_overrides,
            }
        )
        client = TestClient(create_app(settings, clock=clock), client=(peer, 50000), raise_server_exceptions=False)
        client.__enter__()
        clients.append(client)
        return client

    yield _serve
    for client in clients:
        client.__exit__(None, None, None)


@pytest.fixture
def pinned_root(model_root) -> Path:
    shutil.copytree(PINNED_DIR, model_root / "bundle")
    return model_root


@pytest.fixture
def ab(serve):
    return serve({tenant_key(A): const(2.0, name="A"), tenant_key(B): const(5.5, name="B")})


def body(description: str = "Fix login bug", **fields) -> dict:
    return {"description": description, **fields}


def wait_for(predicate, timeout: float = 5.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.01)
    return False
