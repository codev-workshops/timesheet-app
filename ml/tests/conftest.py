import pytest

from timesheet_ml.data.synthetic import SyntheticConfig, write_sqlite

SMALL = SyntheticConfig(seed=7, n_users=4, n_days=90)


@pytest.fixture
def small_config():
    return SMALL


@pytest.fixture
def synthetic_db(tmp_path):
    path = tmp_path / "timesheet.sqlite"
    write_sqlite(str(path), SMALL)
    return path
