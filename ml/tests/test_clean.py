import pandas as pd

from timesheet_ml.data.clean import CleaningConfig, cap_outliers, clean, normalize_department


def _raw(rows):
    cols = ["entry_id", "description", "hours", "client_id", "date", "user_email", "client_name", "department"]
    return pd.DataFrame(rows, columns=cols)


def test_clean_rules():
    raw = _raw(
        [
            (1, "Implement login API endpoint", 2.0, 1, "2025-01-06", "A@x.com", "Acme", "Eng"),
            (2, "  Implement   login API endpoint ", 2.0, 1, "2025-01-06", "a@x.com", "Acme", "Eng"),  # dup
            (3, "", 1.0, 1, "2025-01-06", "a@x.com", "Acme", "Eng"),
            (4, None, 1.0, 1, "2025-01-06", "a@x.com", "Acme", "Eng"),
            (5, "wip", 1.0, 1, "2025-01-06", "a@x.com", "Acme", "Eng"),
            (6, "Longsingletoken", 1.0, 1, "2025-01-06", "a@x.com", "Acme", "Eng"),
            (7, "Valid description here", 30.0, 1, "2025-01-06", "a@x.com", "Acme", "Eng"),
            (8, "Valid description here", 0, 1, "2025-01-06", "a@x.com", "Acme", "Eng"),
            (9, "Valid description here", 1.0, 1, "not-a-date", "a@x.com", "Acme", "Eng"),
            (10, "Review pull request for search", 0.5, 1, "2025-01-07", "a@x.com", "Acme", None),
        ]
    )
    df, stats = clean(raw, CleaningConfig())
    assert df["entry_id"].tolist() == [1, 10]
    assert stats == {
        "input_rows": 10,
        "dropped_invalid_date": 1,
        "dropped_invalid_hours": 2,
        "dropped_empty_description": 2,
        "dropped_short_description": 2,
        "dropped_duplicates": 1,
        "output_rows": 2,
    }
    assert df.loc[1, "department"] == "Unknown"
    assert df.loc[0, "user_email"] == "a@x.com"


def test_cap_outliers():
    assert cap_outliers(pd.Series([1.0, 5.0, 20.0]), 6.0).tolist() == [1.0, 5.0, 6.0]


def test_department_is_mapped_to_allowlisted_categories():
    assert normalize_department(" engineering ") == "Engineering"
    assert normalize_department("Engineering (lead: Alice Smith)") == "Other"
    assert normalize_department("") == "Unknown"
    assert normalize_department(None) == "Unknown"
