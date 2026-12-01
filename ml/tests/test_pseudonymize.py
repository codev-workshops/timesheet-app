import pytest

from timesheet_ml.data.pseudonymize import Pseudonymizer, build_scrubber, person_name_tokens


def test_pseudonyms_are_stable_keyed_and_normalized():
    a, b = Pseudonymizer("k1"), Pseudonymizer("k2")
    assert a.user("Alice@Example.com ") == a.user("alice@example.com")
    assert a.user("alice@example.com") != b.user("alice@example.com")
    assert "alice" not in a.user("alice@example.com")


def test_client_key_is_scoped_to_its_user():
    p = Pseudonymizer("k")
    assert p.client("A@x.com", 1) == p.client("a@x.com", 1)
    # Same company name under two users must not produce a shared key.
    assert p.client("a@x.com", 1) != p.client("b@x.com", 2)
    assert p.client("a@x.com", 1) != p.client("a@x.com", 2)


def test_scrub_text_removes_pii():
    s = build_scrubber(["Acme Corp", "Initech", "HP"], ["alice.smith@example.com"])
    text = (
        "Call +1 (555) 123-4567 re ACME corp invoice, cc bob@example.com, see https://x.io/a "
        "on 2025-01-06 10:30 with Alice and Dr. Ramirez for HP, ticket #4521, order 1234567890"
    )
    out = s.scrub(text)
    assert out == (
        "Call <PHONE> re <CLIENT> invoice, cc <EMAIL>, see <URL> "
        "on 2025-01-06 10:30 with <PERSON> and <PERSON> for <CLIENT>, ticket #4521, order <PHONE>"
    )
    assert s.find(out) == []


def test_short_client_names_are_case_sensitive():
    s = build_scrubber(["GE", "3M"])
    assert s.scrub("Ship 3M order, GE review, get approval") == "Ship <CLIENT> order, <CLIENT> review, get approval"


def test_find_reports_every_identifier_kind():
    s = build_scrubber(["Initech"], ["carol.lee@example.com"])
    hits = s.find("Initech: ping carol at 555-123-4567, https://x.io, Ms. Kim, a@b.co")
    for expected in ["Initech", "carol", "555-123-4567", "://", "Ms. Kim", "a@b"]:
        assert any(expected in hit for hit in hits), expected


def test_person_name_tokens():
    tokens = person_name_tokens(["alice.smith2@example.com", "info@example.com", "j_o@example.com"], ["Grace Hopper"])
    assert tokens == {"alice", "smith", "grace", "hopper"}
    s = build_scrubber([], ["client.user@example.com"])
    assert s.scrub("Met client") == "Met <PERSON>"
    assert s.scrub(s.scrub("Met client")) == "Met <PERSON>"


def test_unknown_capitalized_names_and_compact_phones_are_scrubbed():
    s = build_scrubber([])
    out = s.scrub("Sync with Jane Synthetic, call +15551234567 about the Q3 API release")
    assert out == "Sync with <NAME> <NAME>, call <PHONE> about the Q3 API release"
    assert s.find(out) == []
    assert set(s.find("Call Jane on +15551234567")) == {"15551234567", "Jane"}


def test_allowlist_handles_possessives_and_hyphens():
    s = build_scrubber([])
    assert s.scrub("Follow-up on Customer's ticket for O'Brien") == "Follow-up on Customer's ticket for <NAME>"


PHONES = [
    "07700 900123",
    "(555)1234567",
    "(555) 123 4567",
    "555.123.4567",
    "555 123 4567",
    "+44 20 7946 0958",
    "+1-555-123-4567",
    "+15551234567",
    "5551234567",
    "020 7946 0958",
    "555-1234 x89",
]


@pytest.mark.parametrize("phone", PHONES)
def test_phone_formats_are_scrubbed_and_validated(phone):
    s = build_scrubber([])
    out = s.scrub(f"Call back on {phone} today")
    assert out.startswith("Call back on <PHONE>") and not any(c.isdigit() for c in out.split("x")[0]), out
    assert s.find(f"Call back on {phone} today"), phone


@pytest.mark.parametrize(
    ("value", "placeholder"),
    [
        ("742 Example Lane, Apt 4B", "<ADDRESS>"),
        ("19B Test Rd. #12", "<ADDRESS>"),
        ("GB82 WEST 1234 5698 7654 32", "<IBAN>"),
        ("DE89370400440532013000", "<IBAN>"),
        ("qa.person [at] example [dot] com", "<EMAIL>"),
        ("qa.person (at) example.com", "<EMAIL>"),
        ("qa.person at example dot com", "<EMAIL>"),
        ("qa.person\t[\tat\t]\texample\t(\tdot\t)\tcom", "<EMAIL>"),
        ("+1 (202) 555-0100 ext. 902", "<PHONE>"),
        ("020 7946 0958 extension 77", "<PHONE>"),
        ("555-1234 x89", "<PHONE>"),
    ],
)
def test_structured_pii_is_fully_removed(value, placeholder):
    scrubber = build_scrubber([])
    raw = f"Review {value} today"
    scrubbed = f"Review {placeholder} today"
    assert scrubber.find(raw)
    assert scrubber.scrub(raw) == scrubbed
    assert scrubber.find(scrubbed) == []


def test_validator_flags_extension_left_after_phone_redaction():
    assert build_scrubber([]).find("Call <PHONE> ext. 902 today") == ["<PHONE> ext. 902"]


def test_standalone_extension_is_detected_and_scrubbed():
    scrubber = build_scrubber([])
    assert scrubber.find("ext 123") == ["ext 123"]
    assert scrubber.scrub("ext 123") == "<PHONE>"


@pytest.mark.parametrize(
    "text",
    [
        "Upgrade Kubernetes for API deployment",
        "Release v2025.123.456.7 and 123.456.789",
        "Upgrade to v12.345.678-rc.1+build.22",
        "Route traffic to 192.0.2.123.",
        "Update DNS for 198.51.100.42 and 2001:db8:1234:5678::1",
    ],
)
def test_preserve_technical_descriptions(text):
    scrubber = build_scrubber([])
    assert scrubber.scrub(text) == text
    assert scrubber.find(text) == []


@pytest.mark.parametrize(
    "kept",
    [
        "on 2025-01-06 10:30",
        "2025-01-06T10:30:00+05:30",
        "from 09:00 to 17:30",
        "on 12/31/2025",
        "ticket #4521",
        "3.5 hours",
        "budget 1,250,000",
        "Q3 2025 roadmap",
        "v1.2.3 release",
    ],
)
def test_dates_times_and_short_numbers_are_kept(kept):
    s = build_scrubber([])
    assert s.scrub(kept) == kept and s.find(kept) == []


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("jane synthetic reviewed the quote", "<NAME> <NAME> reviewed the quote"),
        ("thanks priya, cc omar", "thanks <NAME>, cc <NAME>"),
        ("ask May via email", "ask <NAME> via email"),
        ("ask may about it", "ask <NAME> about it"),
        ("Sync with Grace", "Sync with <NAME>"),
        ("Grace Hopper reviewed", "<NAME> <NAME> reviewed"),
        ("Notes from Zyxwvut", "Notes from <NAME>"),
        ("met li wei", "met <NAME> <NAME>"),
    ],
)
def test_lowercase_and_single_token_names_are_scrubbed(text, expected):
    s = build_scrubber([])
    assert s.scrub(text) == expected
    assert s.find(text) and s.find(expected) == []


TASK_TEXT = [
    "Triage Elasticsearch Regression",
    "Review API Design",
    "Fix Login Bug",
    "Monday standup",
    "Upgrade Kubernetes Cluster",
    "Migrate Postgres Database to AWS",
    "Sprint Planning and Retro",
    "Write Unit Tests for Billing Service",
    "Deploy Hotfix to Production",
    "QA the iOS Release Candidate",
    "Prepare Quarterly KPI Report",
    "Customer Onboarding Workshop",
    "Investigate Memory Leak in Worker",
    "Will update the docs",
    "Grant Proposal Review",
]


@pytest.mark.parametrize("text", TASK_TEXT)
def test_capitalized_task_words_are_not_redacted(text):
    s = build_scrubber([])
    assert s.scrub(text) == text and s.find(text) == []
