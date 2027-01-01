# Regression tests for the eligibility and country rules agreed on 2027-01-02.
import pytest
from processing.load import normalize_apify, connect
from processing.quality import VALID


def wuzzuf(**kw):
    base = {"jobId": "w1", "title": "Dev", "company": "Acme", "description": "x" * 120,
            "location": "Cairo", "postedAt": "2026-12-20T10:00:00Z"}
    base.update(kw)
    return base


@pytest.mark.parametrize("raw,expected", [
    ({}, None),                       # country absent
    ({"country": None}, None),
    ({"country": ""}, None),          # blank
    ({"country": "   "}, None),
    ({"country": "Egypt"}, "EG"),     # explicit Egyptian
    ({"country": "Saudi Arabia"}, "SA"),
    ({"country": "France"}, None),    # unsupported
])
def test_wuzzuf_country(raw, expected):
    assert normalize_apify(wuzzuf(**raw))["country"] == expected


@pytest.fixture
def cur():
    try:
        conn = connect()
    except Exception as e:
        pytest.skip(f"database not available: {e}")
    c = conn.cursor()
    c.execute("CREATE TEMP TABLE t (id int, title text, company text, description text, "
              "location_raw text, posted_at timestamptz, country text)")
    rows = [
        (1, "Dev", "A", "x" * 120, "Cairo", "2026-12-20 10:00+00", "EG"),
        (2, "Dev", "B", "x" * 120, "Cairo", None, "EG"),                   # eligible, undated
        (3, "Dev", "C", "short", "Cairo", None, "EG"),                     # invalid for another reason, undated
        (4, "Dev", "D", "x" * 120, "Cairo", "2026-12-22 10:00+00", "EG"),
        (5, "Dev", "E", "x" * 120, "Dubai", "2026-12-20 12:00+00", None),  # unknown country
    ]
    c.executemany("INSERT INTO t VALUES (%s,%s,%s,%s,%s,%s,%s)", rows)
    yield c
    conn.rollback()
    conn.close()


def ids(cur, extra="", args=()):
    cur.execute(f"SELECT id FROM t WHERE {VALID} {extra} ORDER BY id", args)
    return [r[0] for r in cur.fetchall()]


def test_undated_visible_without_date_bounds(cur):
    assert ids(cur) == [1, 2, 4, 5]          # job 2 kept, job 3 (short description) still excluded


def test_undated_excluded_by_any_date_bound(cur):
    assert ids(cur, "AND posted_at >= %s", ("2026-12-21",)) == [4]
    assert ids(cur, "AND posted_at < %s", ("2026-12-21",)) == [1, 5]
    assert ids(cur, "AND posted_at >= %s AND posted_at < %s", ("2026-12-20", "2026-12-22")) == [1, 5]


def test_unknown_country_in_overall_but_not_in_selected_country(cur):
    assert 5 in ids(cur)
    assert ids(cur, "AND country = %s", ("EG",)) == [1, 2, 4]
