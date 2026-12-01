from timesheet_ml.data.pseudonymize import Pseudonymizer, client_name_pattern, find_pii, scrub_text


def test_pseudonyms_are_stable_keyed_and_normalized():
    a, b = Pseudonymizer("k1"), Pseudonymizer("k2")
    assert a.user("Alice@Example.com ") == a.user("alice@example.com")
    assert a.user("alice@example.com") != b.user("alice@example.com")
    assert a.client("Acme Corp") == a.client("acme corp")
    assert "alice" not in a.user("alice@example.com")


def test_scrub_text_removes_pii():
    p = Pseudonymizer("k")
    pattern = client_name_pattern(["Acme Corp", "Initech", "AB"])
    text = "Call +1 (555) 123-4567 re ACME corp invoice, cc bob@example.com, see https://x.io/a on 2025-01-06 for AB"
    out = scrub_text(text, pattern, p)
    assert "<PHONE>" in out and "<EMAIL>" in out and "<URL>" in out
    assert p.client("Acme Corp") in out
    assert "2025-01-06" in out  # dates are not phone numbers
    assert out.endswith("for AB")  # names shorter than 3 chars are left alone
    assert find_pii(out, pattern) == []
