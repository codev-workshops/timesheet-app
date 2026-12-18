"""Synthetic fixture generator for timesheet work entries and clients.

Generates realistic data matching the schema in backend/src/database/init.js
and writes it as a CSV, JSON, or SQLite database so the evaluation harness
can be run end-to-end without a production database.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
from datetime import date, timedelta
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd

SAMPLE_CLIENTS: List[Dict[str, object]] = [
    {
        "id": 1,
        "name": "Acme Platform",
        "description": "Core platform modernization",
        "department": "Engineering",
        "email": "platform@acme.example",
        "user_email": "alice@example.com",
    },
    {
        "id": 2,
        "name": "Nimbus Cloud",
        "description": "Cloud infrastructure and reliability",
        "department": "Engineering",
        "email": "cloud@nimbus.example",
        "user_email": "alice@example.com",
    },
    {
        "id": 3,
        "name": "Brightleaf Retail",
        "description": "Consumer web redesign",
        "department": "Design",
        "email": "ux@brightleaf.example",
        "user_email": "bob@example.com",
    },
    {
        "id": 4,
        "name": "Northstar Analytics",
        "description": "Product discovery and roadmap",
        "department": "Product",
        "email": "pm@northstar.example",
        "user_email": "bob@example.com",
    },
    {
        "id": 5,
        "name": "Helios Logistics",
        "description": "Production operations and support",
        "department": "Operations",
        "email": "ops@helios.example",
        "user_email": "carol@example.com",
    },
    {
        "id": 6,
        "name": "Summit Enterprise",
        "description": "Enterprise customer onboarding",
        "department": "Sales",
        "email": "accounts@summit.example",
        "user_email": "carol@example.com",
    },
]

TASK_TEMPLATES: List[Tuple[str, str, float]] = [
    ("development", "Implement REST API feature and refactor service layer", 5.5),
    ("bugfix", "Fix production bug and debug regression error in worker", 3.5),
    ("testing", "Write unit test suite and run e2e validation checks", 3.0),
    ("review", "Code review for pull request and address feedback", 1.5),
    ("meeting", "Sprint standup meeting and stakeholder sync call", 1.25),
    ("design", "Create UI wireframe mockup and architecture spec", 4.0),
    ("planning", "Quarterly roadmap planning and backlog triage", 2.25),
    ("support", "Client onboarding support ticket and docs update", 2.5),
]

DEPARTMENT_BASE_HOURS: Dict[str, float] = {
    "Engineering": 1.2,
    "Design": 0.6,
    "Product": 0.2,
    "Operations": 0.9,
    "Sales": -0.4,
}


def generate_sample_tables(
    n_rows: int = 400,
    seed: int = 42,
) -> Tuple[pd.DataFrame, pd.DataFrame]:
    """Generate synthetic clients and work_entries DataFrames."""
    rng = np.random.default_rng(seed)
    clients_df = pd.DataFrame(SAMPLE_CLIENTS)

    start_date = date(2025, 1, 1)
    entries: List[Dict[str, object]] = []

    for entry_id in range(1, n_rows + 1):
        client = SAMPLE_CLIENTS[int(rng.integers(0, len(SAMPLE_CLIENTS)))]
        dept = str(client["department"])

        task_idx = int(rng.integers(0, len(TASK_TEMPLATES)))
        task_type, base_desc, task_hours = TASK_TEMPLATES[task_idx]

        day_offset = int(rng.integers(0, 365))
        entry_date = start_date + timedelta(days=day_offset)
        dow = entry_date.weekday()
        month = entry_date.month

        extra_detail = " — " + " ".join(["details"] * int(rng.integers(1, 8)))
        description = f"{base_desc}{extra_detail}"

        hours = (
            task_hours
            + DEPARTMENT_BASE_HOURS[dept]
            + (0.015 * len(description))
            + (0.08 * month)
            - (1.2 if dow >= 5 else 0.0)
            + float(rng.normal(0.0, 0.75))
        )
        # Non-linear interaction (Operations bugfix / incident spikes) to test bias detection
        if dept == "Operations" and task_type == "bugfix":
            hours += 2.2

        hours = round(float(np.clip(hours, 0.25, 16.0)), 2)

        entries.append(
            {
                "id": entry_id,
                "client_id": client["id"],
                "user_email": client["user_email"],
                "hours": hours,
                "description": description,
                "date": entry_date.isoformat(),
            }
        )

    entries_df = pd.DataFrame(entries)
    return clients_df, entries_df


def write_sample_data(
    output_path: Path,
    fmt: str = "csv",
    n_rows: int = 400,
    seed: int = 42,
) -> Path:
    """Write synthetic timesheet data to CSV, JSON, or SQLite."""
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    clients_df, entries_df = generate_sample_tables(n_rows=n_rows, seed=seed)
    joined_df = entries_df.merge(
        clients_df.rename(
            columns={
                "name": "client_name",
                "description": "client_description",
                "email": "client_email",
            }
        )[["id", "client_name", "client_description", "department", "client_email"]],
        left_on="client_id",
        right_on="id",
        how="left",
        suffixes=("", "_client"),
    ).drop(columns=["id_client"])

    fmt = fmt.lower()
    if fmt == "csv":
        joined_df.to_csv(output_path, index=False)
    elif fmt == "json":
        with output_path.open("w", encoding="utf-8") as fh:
            json.dump(joined_df.to_dict(orient="records"), fh, indent=2)
    elif fmt == "sqlite":
        if output_path.exists():
            output_path.unlink()
        conn = sqlite3.connect(str(output_path))
        try:
            cur = conn.cursor()
            cur.executescript(
                """
                CREATE TABLE users (
                    email TEXT PRIMARY KEY,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE clients (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    description TEXT,
                    department TEXT,
                    email TEXT,
                    user_email TEXT NOT NULL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE work_entries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    client_id INTEGER NOT NULL,
                    user_email TEXT NOT NULL,
                    hours DECIMAL(5,2) NOT NULL,
                    description TEXT,
                    date DATE NOT NULL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                );
                """
            )
            users = sorted(set(clients_df["user_email"].tolist()))
            cur.executemany("INSERT INTO users (email) VALUES (?)", [(u,) for u in users])
            clients_df.to_sql("clients", conn, if_exists="append", index=False)
            entries_df.to_sql("work_entries", conn, if_exists="append", index=False)
            conn.commit()
        finally:
            conn.close()
    else:
        raise ValueError(f"Unsupported format {fmt!r}. Expected csv, json, or sqlite.")

    return output_path


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate synthetic timesheet data for the ML evaluation harness."
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(__file__).resolve().parent / "output" / "sample_work_entries.csv",
        help="Destination file path.",
    )
    parser.add_argument(
        "--format",
        choices=["csv", "json", "sqlite"],
        default="csv",
        help="Output format (default: csv).",
    )
    parser.add_argument(
        "--rows",
        type=int,
        default=400,
        help="Number of synthetic work entries to generate (default: 400).",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Random seed for deterministic generation (default: 42).",
    )
    return parser.parse_args()


def main() -> None:
    args = _parse_args()
    out = write_sample_data(
        output_path=args.output,
        fmt=args.format,
        n_rows=args.rows,
        seed=args.seed,
    )
    print(f"Wrote {args.rows} synthetic work entries ({args.format}) to {out}")


if __name__ == "__main__":
    main()
