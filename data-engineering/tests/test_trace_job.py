import datetime, decimal
from processing.trace_job import compare, canon
from processing.extra_sources import normalize_linkedin
from processing.load import internal_id, make_job_key, COLUMNS, clean

LI = {"id": 4001, "title": "Backend Engineer", "companyName": "Acme Tech", "descriptionText": "Build services.",
      "postedAt": "2026-12-20", "scrapedAt": "2026-12-21T08:00:00Z", "location": "Cairo, Egypt", "applyUrl": "https://example.com/4001"}


def stored_from(nz):
    st = {c: nz.get(c) for c in COLUMNS[1:]}
    st.update(job_id=internal_id(nz["source"], nz["job_id"]), source_job_id=nz["job_id"], job_key=make_job_key(nz))
    return st


def test_matching_row_has_no_differences():
    nz = {k: clean(v) for k, v in normalize_linkedin(LI).items()}
    assert all(r[4] for r in compare(nz, stored_from(nz), "linkedin"))


def test_a_changed_field_is_reported():
    nz = {k: clean(v) for k, v in normalize_linkedin(LI).items()}
    st = stored_from(nz); st["title"] = "Other"
    assert [r[0] for r in compare(nz, st, "linkedin") if not r[4]] == ["title"]


def test_canon_handles_decimal_and_timezones():
    assert canon(decimal.Decimal("5000")) == 5000
    a = datetime.datetime(2026, 12, 20, 12, tzinfo=datetime.timezone.utc)
    b = datetime.datetime(2026, 12, 20, 14, tzinfo=datetime.timezone(datetime.timedelta(hours=2)))
    assert canon(a) == canon(b)
