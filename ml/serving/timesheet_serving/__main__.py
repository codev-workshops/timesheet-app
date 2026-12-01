"""Run the service: `python -m timesheet_serving` (Uvicorn access logs and proxy headers disabled)."""

from __future__ import annotations

import logging
import os
import sys

import uvicorn

from .app import create_app


def configure_logging() -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(logging.Formatter("%(message)s"))
    service = logging.getLogger("timesheet_serving")
    service.handlers[:] = [handler]
    service.setLevel(logging.INFO)
    service.propagate = False


def main() -> None:
    configure_logging()
    uvicorn.run(
        create_app(),
        host=os.environ.get("ML_SERVING_HOST", "0.0.0.0"),
        port=int(os.environ.get("ML_SERVING_PORT", "8000")),
        access_log=False,
        proxy_headers=False,
        server_header=False,
        log_level="warning",
        log_config=None,
    )


if __name__ == "__main__":
    main()
