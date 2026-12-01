"""AC-10 service-only latency benchmark: in-process HTTPX ASGITransport, no Uvicorn or sockets.

Usage (from ml/): PYTHONPATH=.:serving python serving/scripts/latency.py [--json out.json]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import platform
import random
import secrets
import sys
import time
from pathlib import Path

import httpx
import jwt
import numpy as np
from timesheet_serving.app import create_app
from timesheet_serving.config import Settings

from timesheet_ml.data.pseudonymize import SYNTHETIC_DEV_KEY

ML_ROOT = Path(__file__).resolve().parents[2]
MODEL_VERSION = "cod10-01f21ac1f5b4"
SUBJECTS = ("alice.smith@example.com", "bob.garcia@example.com", "carol.brown@example.com")
WORDS = "fix login bug review meeting deploy api report design docs client sprint planning migration test".split()
FIXED_DATE = "2026-12-01"
P95_LIMIT_MS = 100.0


def _description(rng: random.Random) -> str:
    target = rng.randint(20, 1000)
    text = ""
    while len(text) < target:
        text += rng.choice(WORDS) + " "
    return text[:target].strip().ljust(20, "x")


def _token(sub: str, secret: str) -> str:
    now = int(time.time())
    claims = {"sub": sub, "aud": "timesheet-ml", "iss": "timesheet-backend", "iat": now, "exp": now + 60}
    return jwt.encode(claims, secret, algorithm="HS256")


async def run_benchmark(requests: int = 1000, warmup: int = 50, seed: int = 37) -> dict:
    metadata = json.loads((ML_ROOT / "models" / MODEL_VERSION / "metadata.json").read_text())
    secret = secrets.token_hex(32)
    settings = Settings(
        jwt_secret=secret,
        pseudonym_key=SYNTHETIC_DEV_KEY,
        model_root=str(ML_ROOT / "models"),
        model_dir=MODEL_VERSION,
        model_sha256=os.environ.get("ML_MODEL_SHA256", metadata["artifact_sha256"]),
        rate_limit_per_tenant=10 * (requests + warmup),
    )
    app = create_app(settings)
    rng = random.Random(seed)
    latencies = []
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app, client=("127.0.0.1", 40000))
        async with httpx.AsyncClient(transport=transport, base_url="http://ml-serving") as client:
            for i in range(warmup + requests):
                sub = SUBJECTS[i % len(SUBJECTS)]
                payload = {"description": _description(rng), "date": FIXED_DATE}
                headers = {"Authorization": f"Bearer {_token(sub, secret)}"}
                started = time.perf_counter()
                response = await client.post("/predict", json=payload, headers=headers)
                elapsed = (time.perf_counter() - started) * 1000
                if response.status_code != 200:
                    raise SystemExit(f"non-200 response: {response.status_code}")
                if i >= warmup:
                    latencies.append(elapsed)
    p50, p95, p99 = (float(np.percentile(latencies, q)) for q in (50, 95, 99))
    return {
        "requests": len(latencies),
        "warmup": warmup,
        "p50_ms": round(p50, 3),
        "p95_ms": round(p95, 3),
        "p99_ms": round(p99, 3),
        "model_version": MODEL_VERSION,
        "runner": {
            "platform": platform.platform(),
            "python": platform.python_version(),
            "cpus": os.cpu_count(),
            "ci": os.environ.get("GITHUB_ACTIONS") == "true",
            "runner_name": os.environ.get("RUNNER_NAME", platform.node()),
        },
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--requests", type=int, default=1000)
    parser.add_argument("--warmup", type=int, default=50)
    parser.add_argument("--json", type=Path)
    args = parser.parse_args(argv)
    result = asyncio.run(run_benchmark(args.requests, args.warmup))
    print(
        f"p50={result['p50_ms']:.2f}ms p95={result['p95_ms']:.2f}ms p99={result['p99_ms']:.2f}ms "
        f"n={result['requests']} runner={json.dumps(result['runner'])}"
    )
    if args.json:
        args.json.write_text(json.dumps(result, indent=2) + "\n")
    if result["p95_ms"] >= P95_LIMIT_MS:
        print(f"FAIL: p95 {result['p95_ms']:.2f}ms >= {P95_LIMIT_MS}ms", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
