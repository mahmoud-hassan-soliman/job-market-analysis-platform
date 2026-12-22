from datetime import datetime, timezone
from processing.load import normalize_apify, dedupe_by_source_id
from processing.extra_sources import normalize_linkedin, normalize_bayt
from processing.clean import normalize_country, date_with_note

WZ = {"jobId": "11111111-aaaa", "title": "Backend Engineer", "company": "Acme", "description": " Build APIs ",
      "requirements": "Python", "postedAt": "2026-12-20T10:00:00Z", "location": "Nasr City, Cairo, Egypt",
      "country": "Egypt", "url": "https://wuzzuf.net/jobs/p/x"}
LI = {"id": 123, "title": "QA Engineer", "companyName": "Valeo", "descriptionText": "Test things",
      "postedAt": "2026-12-19", "scrapedAt": "2026-12-21T08:00:00Z", "location": "Riyadh, Saudi Arabia",
      "applyUrl": "https://example.com/a"}
BY = {"jobId": "99", "title": "Data Analyst", "company": "Acme", "listingSummary": "Short summary",
      "postedAtRelative": "3 days ago", "scrapedAt": "2026-12-21T08:00:00Z",
      "location": "Dubai, United Arab Emirates", "listingUrl": "https://bayt.com/x"}


def test_wuzzuf_fields():
    r = normalize_apify(WZ)
    assert (r["job_id"], r["source"], r["country"], r["location_city"]) == ("11111111-aaaa", "apify_wuzzuf", "EG", "Cairo")
    assert r["description"] == "Build APIs\n\nPython" and r["posted_at_note"] == "iso"
    assert r["apply_link"] == "https://wuzzuf.net/jobs/p/x"


def test_linkedin_fields():
    r = normalize_linkedin(LI)
    assert (r["job_id"], r["source"], r["country"], r["location_city"]) == ("123", "linkedin", "SA", "Riyadh")
    assert r["posted_at_note"] == "iso" and r["apply_link"] == "https://example.com/a"


def test_bayt_fields_and_relative_date():
    r = normalize_bayt(BY)
    assert (r["job_id"], r["source"], r["country"], r["location_city"]) == ("99", "bayt", "AE", "Dubai")
    assert r["posted_at"] == datetime(2026, 12, 18, 8, 0, tzinfo=timezone.utc)
    assert r["posted_at_note"] == "relative_estimate" and r["description"] == "Short summary"


def test_unknown_country_is_null_not_egypt():
    assert normalize_country("Narnia") is None and normalize_country("") is None
    r = normalize_linkedin({"id": 1, "title": "x", "location": "Remote"})
    assert r["country"] is None
    assert normalize_linkedin({"id": 1, "title": "x", "location": "Remote", "_search_country": "sa"})["country"] == "SA"


def test_invalid_and_missing_dates_have_reasons():
    r = normalize_apify({**WZ, "postedAt": "not a date"})
    assert r["posted_at"] is None and r["posted_at_note"] == "unreadable"
    assert normalize_apify({**WZ, "postedAt": None})["posted_at_note"] == "missing"
    b = normalize_bayt({k: v for k, v in BY.items() if k != "scrapedAt"})
    assert b["posted_at"] is None and b["posted_at_note"] == "no_scrape_date"
    assert date_with_note("2026-13-45")[1] == "unreadable"


def test_missing_description_stays_null():
    assert normalize_linkedin({k: v for k, v in LI.items() if k != "descriptionText"})["description"] is None
    assert normalize_apify({k: v for k, v in WZ.items() if k not in ("description", "requirements")})["description"] is None


def test_missing_source_id_or_title_is_rejected():
    _, st = dedupe_by_source_id([normalize_linkedin({"title": "x"}), normalize_linkedin({"id": 5})])
    assert st["rejected"] == {"missing source_job_id": 1, "missing title": 1}
