"""Startup-only trusted loading of the COD-10 tenant model bundle (AC-4)."""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import re
import stat
import sys
from dataclasses import dataclass, field
from pathlib import Path

import joblib
import sklearn

from timesheet_ml.training import TenantModel

MODEL_FILE = "model.joblib"
METADATA_FILE = "metadata.json"
_SHA256 = re.compile(r"[0-9a-f]{64}")
_BUNDLE_PREFIX = b"timesheet-ml-bundle-v1\x00"
_SYNTHETIC_SOURCE = re.compile(r"synthetic \(seed=\d+, users=[1-9]\d*, days=[1-9]\d*\)")


class ArtifactError(Exception):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class LoadedModel:
    models: dict[str, TenantModel]
    metadata: dict = field(repr=False)
    checksum: str = ""

    @property
    def version(self) -> str:
        return self.metadata["version"]

    @property
    def interval_level(self) -> float:
        return float(self.metadata["interval"]["nominal_coverage"])


def bundle_sha256(model_bytes: bytes, metadata_bytes: bytes) -> str:
    inner = hashlib.sha256(model_bytes).digest() + hashlib.sha256(metadata_bytes).digest()
    return hashlib.sha256(_BUNDLE_PREFIX + inner).hexdigest()


def _inside(path: Path, root: Path) -> bool:
    return path == root or path.is_relative_to(root)


def _trusted_file(directory: Path, name: str, root: Path) -> Path:
    path = directory / name
    if not path.exists() and not path.is_symlink():
        raise ArtifactError("model_missing")
    resolved = path.resolve()
    if not _inside(resolved, root) or not stat.S_ISREG(resolved.stat().st_mode):
        raise ArtifactError("model_integrity_failed")
    return resolved


def _major_minor(version: str) -> str:
    return ".".join(str(version).split(".")[:2])


def _check_metadata(metadata, digest: str) -> None:
    try:
        version = metadata["version"]
        source = metadata["dataset_source"]
        recorded = metadata["artifact_sha256"]
        metadata["feature_schema"]["inputs"]
        float(metadata["interval"]["nominal_coverage"])
        python, sk = str(metadata["python"]), str(metadata["sklearn"])
    except (KeyError, TypeError, ValueError):
        raise ArtifactError("model_integrity_failed") from None
    if recorded != digest or version != f"cod10-{digest[:12]}":
        raise ArtifactError("model_integrity_failed")
    if not isinstance(source, str) or not _SYNTHETIC_SOURCE.fullmatch(source):
        raise ArtifactError("model_integrity_failed")
    running = f"{sys.version_info.major}.{sys.version_info.minor}"
    if _major_minor(python) != running or sk != sklearn.__version__:
        raise ArtifactError("model_runtime_mismatch")


def _check_bundle(models) -> dict[str, TenantModel]:
    if (
        not isinstance(models, dict)
        or not models
        or not all(isinstance(k, str) and isinstance(v, TenantModel) for k, v in models.items())
    ):
        raise ArtifactError("model_invalid")
    return models


def load_artifact(model_root: str, model_dir: str, expected_sha256: str | None) -> LoadedModel:
    root = Path(model_root).resolve()
    directory = (root / model_dir) if model_dir else root
    if not _inside(directory.resolve(), root):
        raise ArtifactError("model_integrity_failed")
    if not directory.exists():
        raise ArtifactError("model_missing")
    model_path = _trusted_file(directory, MODEL_FILE, root)
    metadata_path = _trusted_file(directory, METADATA_FILE, root)
    expected = (expected_sha256 or "").strip().lower()
    if not _SHA256.fullmatch(expected):
        raise ArtifactError("model_integrity_failed")
    try:
        payload = model_path.read_bytes()
        metadata_bytes = metadata_path.read_bytes()
    except OSError:
        raise ArtifactError("model_integrity_failed") from None
    # The pin covers both files; nothing is parsed or trusted until it matches.
    if not hmac.compare_digest(bundle_sha256(payload, metadata_bytes), expected):
        raise ArtifactError("model_integrity_failed")
    try:
        metadata = json.loads(metadata_bytes.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise ArtifactError("model_integrity_failed") from None
    if not isinstance(metadata, dict):
        raise ArtifactError("model_integrity_failed")
    _check_metadata(metadata, hashlib.sha256(payload).hexdigest())
    try:
        # Deserialize the verified bytes, not a second read of the file.
        models = joblib.load(io.BytesIO(payload))
    except Exception:
        raise ArtifactError("model_invalid") from None
    return LoadedModel(_check_bundle(models), metadata, expected)


def main(argv: list[str] | None = None) -> None:
    """Print the bundle pin for a release directory (promotion tooling, not the service)."""
    directory = Path((argv if argv is not None else sys.argv[1:])[0])
    print(bundle_sha256((directory / MODEL_FILE).read_bytes(), (directory / METADATA_FILE).read_bytes()))


if __name__ == "__main__":
    main()
