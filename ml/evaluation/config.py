"""Configuration models and defaults for the work-entry hours evaluation harness."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional

DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parent / "output"

DEFAULT_CATEGORY_KEYWORDS: Dict[str, List[str]] = {
    "review": [
        "code review",
        "pull request",
        "review",
        "reviewing",
        "pr",
        "feedback",
    ],
    "bugfix": [
        "bug",
        "bugs",
        "bugfix",
        "fix",
        "fixing",
        "hotfix",
        "patch",
        "debug",
        "debugging",
        "troubleshoot",
        "incident",
        "error",
    ],
    "testing": [
        "unit test",
        "test",
        "tests",
        "testing",
        "qa",
        "verify",
        "validation",
        "e2e",
        "integration",
        "audit",
    ],
    "meeting": [
        "meeting",
        "meetings",
        "standup",
        "sync",
        "call",
        "demo",
        "retro",
        "retrospective",
        "workshop",
        "interview",
    ],
    "design": [
        "design",
        "designing",
        "architecture",
        "wireframe",
        "mockup",
        "ux",
        "ui",
        "prototype",
        "spec",
    ],
    "planning": [
        "plan",
        "planning",
        "roadmap",
        "estimate",
        "sprint",
        "backlog",
        "triage",
        "research",
    ],
    "support": [
        "support",
        "oncall",
        "on-call",
        "helpdesk",
        "ticket",
        "client",
        "onboarding",
        "documentation",
        "docs",
    ],
    "development": [
        "develop",
        "development",
        "implement",
        "implementation",
        "feature",
        "code",
        "coding",
        "refactor",
        "refactoring",
        "api",
        "backend",
        "frontend",
        "migration",
        "build",
    ],
}


def load_category_keywords(path: Path) -> Dict[str, List[str]]:
    """Load a JSON mapping of {category_name: [keyword, ...]} from disk."""
    with path.open("r", encoding="utf-8") as fh:
        raw = json.load(fh)
    if not isinstance(raw, dict):
        raise ValueError("Category keywords file must contain a JSON object.")
    parsed: Dict[str, List[str]] = {}
    for category, keywords in raw.items():
        if not isinstance(category, str) or not isinstance(keywords, list):
            raise ValueError(
                f"Invalid keyword entry for {category!r}: expected list of strings."
            )
        parsed[category] = [str(kw).strip().lower() for kw in keywords if str(kw).strip()]
    return parsed


@dataclass
class EvaluationConfig:
    """Configuration for a single evaluation run."""

    data_path: Path
    data_format: Optional[str] = None
    output_dir: Path = field(default_factory=lambda: DEFAULT_OUTPUT_DIR)
    train_ratio: float = 0.70
    val_ratio: float = 0.15
    test_ratio: float = 0.15
    random_seed: int = 42
    segment_column: str = "department"
    category_column: str = "project_type"
    category_source: str = "description"
    category_mode: str = "auto"  # "auto", "keywords", or "direct"
    category_keywords: Dict[str, List[str]] = field(
        default_factory=lambda: {k: list(v) for k, v in DEFAULT_CATEGORY_KEYWORDS.items()}
    )
    bias_threshold: float = 0.5
    bias_alpha: float = 0.05
    min_group_size: int = 5
    eval_split: str = "test"  # "test", "val", or "all"

    def __post_init__(self) -> None:
        self.data_path = Path(self.data_path)
        self.output_dir = Path(self.output_dir)

        for name, val in (
            ("train_ratio", self.train_ratio),
            ("val_ratio", self.val_ratio),
            ("test_ratio", self.test_ratio),
        ):
            if val <= 0.0 or val >= 1.0:
                raise ValueError(f"{name} must be strictly between 0 and 1, got {val}.")

        ratio_sum = self.train_ratio + self.val_ratio + self.test_ratio
        if abs(ratio_sum - 1.0) > 1e-6:
            raise ValueError(
                f"Split ratios must sum to 1.0, got {ratio_sum:.6f} "
                f"({self.train_ratio}/{self.val_ratio}/{self.test_ratio})."
            )

        if self.data_format is not None:
            self.data_format = self.data_format.lower()
            if self.data_format not in {"sqlite", "csv", "json"}:
                raise ValueError(
                    f"Unsupported data_format {self.data_format!r}. "
                    "Expected one of: sqlite, csv, json."
                )

        if self.category_mode not in {"auto", "keywords", "direct"}:
            raise ValueError(
                f"Unsupported category_mode {self.category_mode!r}. "
                "Expected one of: auto, keywords, direct."
            )

        if self.bias_threshold < 0:
            raise ValueError(f"bias_threshold must be >= 0, got {self.bias_threshold}.")

        if not (0.0 < self.bias_alpha < 1.0):
            raise ValueError(f"bias_alpha must be in (0, 1), got {self.bias_alpha}.")

        if self.min_group_size < 1:
            raise ValueError(f"min_group_size must be >= 1, got {self.min_group_size}.")

        if self.eval_split not in {"test", "val", "all"}:
            raise ValueError(
                f"Unsupported eval_split {self.eval_split!r}. "
                "Expected one of: test, val, all."
            )

    def to_dict(self) -> Dict[str, object]:
        """Return a JSON-serializable summary of the active configuration."""
        return {
            "data_path": str(self.data_path),
            "data_format": self.data_format or "auto",
            "output_dir": str(self.output_dir),
            "train_ratio": self.train_ratio,
            "val_ratio": self.val_ratio,
            "test_ratio": self.test_ratio,
            "random_seed": self.random_seed,
            "segment_column": self.segment_column,
            "category_column": self.category_column,
            "category_source": self.category_source,
            "category_mode": self.category_mode,
            "bias_threshold": self.bias_threshold,
            "bias_alpha": self.bias_alpha,
            "min_group_size": self.min_group_size,
            "eval_split": self.eval_split,
        }
