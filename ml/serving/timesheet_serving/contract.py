"""Write the app-generated OpenAPI contract: `python -m timesheet_serving.contract [path]`."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from .app import create_app
from .config import Settings

CONTRACT_DIR = Path(__file__).resolve().parents[1] / "contract"


def openapi_document() -> str:
    return json.dumps(create_app(Settings()).openapi(), indent=2, sort_keys=True) + "\n"


def main(argv: list[str] | None = None) -> None:
    argv = sys.argv[1:] if argv is None else argv
    target = Path(argv[0]) if argv else CONTRACT_DIR / "openapi.json"
    target.write_text(openapi_document(), encoding="utf-8")


if __name__ == "__main__":
    main()
