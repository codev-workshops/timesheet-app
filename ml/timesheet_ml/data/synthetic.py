"""Deterministic synthetic work entries for local development and CI.

Includes deliberate noise (empty/short descriptions, duplicates, outliers,
PII in descriptions, mixed date encodings) so the cleaning steps are exercised.

    python -m timesheet_ml.data.synthetic --out synthetic.sqlite --seed 42
"""

from __future__ import annotations

import argparse
import sqlite3
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone

import numpy as np
import pandas as pd

from .extract import RAW_COLUMNS, SYNTHETIC_MARKER_TABLE

FEATURES = ["billing", "login", "reporting", "search", "notifications", "onboarding", "export", "dashboard"]

# (template, typical hours)
TASKS = {
    "Engineering": [
        ("Implement {f} API endpoint", 3.0),
        ("Fix bug in {f} module", 1.5),
        ("Code review for {f} pull request", 0.75),
        ("Write unit tests for {f} service", 2.0),
        ("Refactor {f} data access layer", 3.5),
    ],
    "Design": [
        ("Create wireframes for {f} screen", 2.5),
        ("Usability testing session on {f} flow", 1.5),
        ("Update design system tokens for {f}", 1.0),
    ],
    "Marketing": [
        ("Draft launch email for {f} feature", 1.5),
        ("Plan campaign for {f} release", 2.0),
        ("Analyze conversion metrics for {f}", 1.25),
    ],
    "Finance": [
        ("Reconcile invoices for {f} project", 2.0),
        ("Prepare monthly budget report for {f}", 3.0),
    ],
    "Support": [
        ("Triage customer tickets about {f}", 1.0),
        ("Write knowledge base article on {f}", 1.5),
        ("Weekly status meeting about {f}", 0.5),
    ],
}

COMPANIES = [
    ("Acme Corp", "Engineering"),
    ("Globex Industries", "Engineering"),
    ("Initech", "Finance"),
    ("Umbrella Health", "Support"),
    ("Stark Logistics", "Engineering"),
    ("Wayne Media", "Marketing"),
    ("Hooli Labs", "Design"),
    ("Vandelay Imports", "Finance"),
    ("Soylent Foods", "Marketing"),
    ("Cyberdyne Systems", "Engineering"),
    ("Pied Piper", "Design"),
    ("Wonka Retail", "Support"),
]

FIRST_NAMES = ["alice", "bob", "carol", "dave", "erin", "frank", "grace", "heidi", "ivan", "judy"]
LAST_NAMES = ["smith", "jones", "lee", "garcia", "khan", "nguyen", "brown", "silva", "patel", "kim"]
# People who are not users (customer contacts), so only the allowlist rule can catch them.
OUTSIDE_NAMES = ["Jane Synthetic", "Omar Testperson", "Mei Placeholder", "Lars Fakename"]
# Single names that are also ordinary words, and phone formats other than E.164.
AMBIGUOUS_CONTACTS = ["May", "Grace", "will", "Mark"]
PHONE_FORMATS = ["07700 9{:05d}", "(555){:07d}", "555.{:03d}.4567", "+44 20 7946 {:04d}", "0{:09d}"]
SHORT_NOISE = ["wip", "misc", "stuff", "meeting", "tbd"]


@dataclass(frozen=True)
class SyntheticConfig:
    seed: int = 42
    n_users: int = 8
    start_date: str = "2025-01-06"
    n_days: int = 365
    entries_per_workday: float = 2.5
    empty_rate: float = 0.03
    short_rate: float = 0.03
    duplicate_rate: float = 0.02
    outlier_rate: float = 0.005
    pii_rate: float = 0.03
    free_text_department_rate: float = 0.15


def _full_name(users: list[str], rng: np.random.Generator) -> str:
    first, last = users[int(rng.integers(len(users)))].split("@", 1)[0].split(".", 1)
    return f"{first.title()} {last.rstrip('0123456789').title()}"


def generate(config: SyntheticConfig = SyntheticConfig()) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return ``(clients, work_entries)`` frames shaped like the backend tables."""
    if config.n_users < 1 or config.n_days < 1:
        raise ValueError("Synthetic data needs at least one user and one day")
    rng = np.random.default_rng(config.seed)
    users = [
        f"{FIRST_NAMES[i % 10]}.{LAST_NAMES[(i * 3) % 10]}{i // 10 or ''}@example.com" for i in range(config.n_users)
    ]

    client_rows = []
    for user in users:
        for idx in sorted(rng.choice(len(COMPANIES), size=int(rng.integers(3, 6)), replace=False)):
            name, dept = COMPANIES[idx]
            # Free-text departments with a person's name in them, as users type them.
            stored = (
                f"{dept} (lead: {_full_name(users, rng)})" if rng.random() < config.free_text_department_rate else dept
            )
            client_rows.append(
                {"id": len(client_rows) + 1, "name": name, "department": stored, "task_area": dept, "user_email": user}
            )
    clients = pd.DataFrame(client_rows)

    start = date.fromisoformat(config.start_date)
    entries = []
    for offset in range(config.n_days):
        day = start + timedelta(days=offset)
        if day.weekday() >= 5:
            continue
        for user in users:
            user_clients = clients[clients["user_email"] == user]
            for _ in range(int(rng.poisson(config.entries_per_workday))):
                client = user_clients.iloc[int(rng.integers(len(user_clients)))]
                tasks = TASKS[client["task_area"]]
                template, base_hours = tasks[int(rng.integers(len(tasks)))]
                description = template.format(f=FEATURES[int(rng.integers(len(FEATURES)))])
                hours = float(np.clip(np.round(rng.lognormal(np.log(base_hours), 0.35) * 4) / 4, 0.25, 12))

                roll = rng.random()
                if roll < config.empty_rate:
                    description = "" if rng.random() < 0.5 else None
                elif roll < config.empty_rate + config.short_rate:
                    description = SHORT_NOISE[int(rng.integers(len(SHORT_NOISE)))]
                elif roll < config.empty_rate + config.short_rate + config.pii_rate:
                    variant = int(rng.integers(5))
                    if variant == 0:
                        description = f"{description} for {client['name']}, cc {user}"
                    elif variant == 1:
                        description = f"{description} with {_full_name(users, rng)}"
                    elif variant == 4:
                        contact = OUTSIDE_NAMES[int(rng.integers(len(OUTSIDE_NAMES)))].lower()
                        cue = AMBIGUOUS_CONTACTS[int(rng.integers(len(AMBIGUOUS_CONTACTS)))]
                        fmt = PHONE_FORMATS[int(rng.integers(len(PHONE_FORMATS)))]
                        phone = fmt.format(int(rng.integers(0, 999)))
                        description = f"{contact} reviewed {description.lower()}; ask {cue} via {phone}"
                    elif variant == 3:
                        contact = OUTSIDE_NAMES[int(rng.integers(len(OUTSIDE_NAMES)))]
                        description = f"{description}, ping {contact} on +1555{int(rng.integers(1000000, 9999999))}"
                    else:
                        description = f"{description}, call Dr. {LAST_NAMES[int(rng.integers(10))].title()} at 555-201-{int(rng.integers(1000, 9999))}"
                if rng.random() < config.outlier_rate:
                    hours = float(np.round(rng.uniform(16, 24) * 4) / 4)

                entries.append(
                    {
                        "id": len(entries) + 1,
                        "client_id": int(client["id"]),
                        "user_email": user,
                        "hours": hours,
                        "description": description,
                        "date": day.isoformat(),
                    }
                )
                if rng.random() < config.duplicate_rate:
                    entries.append({**entries[-1], "id": len(entries) + 1})

    clients = clients.drop(columns="task_area")
    work_entries = pd.DataFrame(entries, columns=["id", "client_id", "user_email", "hours", "description", "date"])
    # Mimic node-sqlite3, which stores JS Date objects as epoch milliseconds.
    as_epoch = rng.random(len(work_entries)) < 0.2
    work_entries["date"] = [
        int(datetime.fromisoformat(d).replace(tzinfo=timezone.utc).timestamp() * 1000) if e else d
        for d, e in zip(work_entries["date"], as_epoch)
    ]
    return clients, work_entries


def to_identifiers(clients: pd.DataFrame) -> pd.DataFrame:
    """Same shape :func:`extract.extract_identifiers` returns."""
    email = clients["email"] if "email" in clients else pd.Series([None] * len(clients))
    return pd.DataFrame(
        {
            "client_id": clients["id"],
            "client_name": clients["name"],
            "client_email": email.to_numpy(),
            "user_email": clients["user_email"],
        }
    )


def to_raw(clients: pd.DataFrame, work_entries: pd.DataFrame) -> pd.DataFrame:
    """Join synthetic tables into the same shape :func:`extract.extract` returns."""
    merged = work_entries.merge(
        clients.rename(columns={"id": "client_id", "name": "client_name"}),
        on=["client_id", "user_email"],
        how="inner",
    ).rename(columns={"id": "entry_id"})
    return merged[RAW_COLUMNS].sort_values("entry_id").reset_index(drop=True)


# Mirrors backend/src/database/init.js
_SCHEMA = """
CREATE TABLE users (email TEXT PRIMARY KEY, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT, department TEXT,
  email TEXT, user_email TEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_email) REFERENCES users (email) ON DELETE CASCADE);
CREATE TABLE work_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, client_id INTEGER NOT NULL, user_email TEXT NOT NULL,
  hours DECIMAL(5,2) NOT NULL, description TEXT, date DATE NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
  FOREIGN KEY (user_email) REFERENCES users (email) ON DELETE CASCADE);
"""


def write_sqlite(path: str, config: SyntheticConfig = SyntheticConfig()) -> None:
    clients, work_entries = generate(config)
    conn = sqlite3.connect(path)
    try:
        conn.executescript(_SCHEMA)
        conn.execute(f"CREATE TABLE {SYNTHETIC_MARKER_TABLE} (seed INTEGER NOT NULL)")
        conn.execute(f"INSERT INTO {SYNTHETIC_MARKER_TABLE} (seed) VALUES (?)", (config.seed,))
        conn.executemany("INSERT INTO users (email) VALUES (?)", [(u,) for u in sorted(clients["user_email"].unique())])
        conn.executemany(
            "INSERT INTO clients (id, name, department, user_email) VALUES (?, ?, ?, ?)",
            clients[["id", "name", "department", "user_email"]].itertuples(index=False, name=None),
        )
        conn.executemany(
            "INSERT INTO work_entries (id, client_id, user_email, hours, description, date) VALUES (?, ?, ?, ?, ?, ?)",
            [
                (int(r.id), int(r.client_id), r.user_email, float(r.hours), r.description, r.date)
                for r in work_entries.itertuples(index=False)
            ],
        )
        conn.commit()
    finally:
        conn.close()


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description="Write a synthetic timesheet SQLite database")
    parser.add_argument("--out", required=True, help="Path of the SQLite file to create")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--users", type=int, default=SyntheticConfig.n_users)
    parser.add_argument("--days", type=int, default=SyntheticConfig.n_days)
    args = parser.parse_args(argv)
    write_sqlite(args.out, SyntheticConfig(seed=args.seed, n_users=args.users, n_days=args.days))
    print(f"Wrote synthetic database to {args.out}")


if __name__ == "__main__":
    main()
