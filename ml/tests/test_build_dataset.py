import json
import re

import pandas as pd
import pytest

from timesheet_ml.data import synthetic
from timesheet_ml.data.build_dataset import BuildConfig, build_dataset, main
from timesheet_ml.data.pseudonymize import KEY_ENV_VAR


def _files(path):
    return {p.name: p.read_bytes() for p in sorted(path.iterdir())}


def test_synthetic_build_is_deterministic(tmp_path, small_config):
    cfg = dict(use_synthetic=True, seed=small_config.seed, synthetic=small_config)
    a = build_dataset(BuildConfig(output_dir=tmp_path / "a", **cfg))
    b = build_dataset(BuildConfig(output_dir=tmp_path / "b", **cfg))
    assert a.name == b.name and a.name.startswith("v1-")
    assert _files(a) == _files(b)
    other = build_dataset(BuildConfig(output_dir=tmp_path / "c", use_synthetic=True, seed=99,
                                      synthetic=synthetic.SyntheticConfig(seed=99, n_users=4, n_days=90)))
    assert other.name != a.name


def test_artifacts_contain_no_pii_and_card_is_consistent(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    out = build_dataset(BuildConfig(db_url=f"sqlite:///{synthetic_db}", output_dir=tmp_path))

    clients, _ = synthetic.generate(synthetic.SyntheticConfig(seed=7, n_users=4, n_days=90))
    blob = b"".join(_files(out).values()).decode("utf-8", errors="ignore").lower()
    assert not re.search(r"[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}", blob)
    for name in clients["name"].unique():
        assert name.lower() not in blob

    card = json.loads((out / "data_card.json").read_text())
    total = 0
    for split in ("train", "validation", "test"):
        csv = pd.read_csv(out / f"{split}.csv")
        pq = pd.read_parquet(out / f"{split}.parquet")
        assert len(csv) == len(pq) == card["splits"][split]["rows"]
        assert set(csv["split"]) == {split}
        total += len(csv)
    assert total == card["overall"]["rows"] == card["cleaning_stats"]["output_rows"]
    assert card["splits"]["train"]["date_max"] < card["splits"]["validation"]["date_min"]
    assert card["splits"]["validation"]["date_max"] < card["splits"]["test"]["date_min"]
    assert card["overall"]["hours"]["max"] <= card["hours_cap"] <= 24
    assert (out / "data_card.md").read_text().startswith("# Data card")


def test_real_source_requires_key(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.delenv(KEY_ENV_VAR, raising=False)
    with pytest.raises(ValueError, match=KEY_ENV_VAR):
        build_dataset(BuildConfig(db_url=f"sqlite:///{synthetic_db}", output_dir=tmp_path))


def test_cli(tmp_path, capsys):
    main(["--synthetic", "--synthetic-users", "3", "--synthetic-days", "60", "--formats", "csv",
          "--output-dir", str(tmp_path), "--version", "dev"])
    assert "Wrote dev" in capsys.readouterr().out
    assert sorted(p.name for p in (tmp_path / "dev").iterdir()) == [
        "data_card.json", "data_card.md", "test.csv", "train.csv", "validation.csv"]
