import json, os, pathlib
import psycopg2, pytest
import processing.load as L

DESC = "We are hiring. Build and maintain backend services with Python, SQL and Docker on AWS. " * 2
LI = {"id": 4001, "title": "Backend Engineer", "companyName": "Acme Tech", "descriptionText": DESC,
      "postedAt": "2026-12-20", "scrapedAt": "2026-12-21T08:00:00Z", "location": "Cairo, Egypt",
      "applyUrl": "https://example.com/4001"}
BY = {"jobId": "b77", "title": "Backend Engineer", "company": "Acme Tech", "listingSummary": DESC,
      "postedAtRelative": "2 days ago", "scrapedAt": "2026-12-21T08:00:00Z", "location": "Cairo, Egypt",
      "listingUrl": "https://bayt.com/b77"}


@pytest.fixture
def raw(monkeypatch, tmp_path):
    try:
        adm = psycopg2.connect(host="localhost", port=5433, user=os.environ["POSTGRES_USER"],
                               password=os.environ["POSTGRES_PASSWORD"], dbname="postgres")
    except Exception as e:
        pytest.skip(f"database not reachable: {e}")
    adm.autocommit = True
    cur = adm.cursor()
    cur.execute("DROP DATABASE IF EXISTS jobmarket_test WITH (FORCE)")
    cur.execute("CREATE DATABASE jobmarket_test")
    monkeypatch.setenv("POSTGRES_DB", "jobmarket_test")
    conn = L.connect()
    with conn, conn.cursor() as c:
        c.execute(pathlib.Path("db/schema.sql").read_text())
    conn.close()
    root = tmp_path / "raw"
    (root / "linkedin").mkdir(parents=True)
    (root / "bayt").mkdir()
    monkeypatch.setattr(L, "RAW_DIR", str(root))
    yield root
    adm.close()


def write(root, folder, records):
    (root / folder / "a.json").write_text(json.dumps(records), encoding="utf-8")


def rows(sql="select job_id, source, title, location_city, description from jobs order by job_id"):
    conn = L.connect(); cur = conn.cursor(); cur.execute(sql); out = cur.fetchall(); conn.close()
    return out


def test_replay_keeps_distinct_id_count(raw):
    write(raw, "linkedin", [LI])
    L.load_all(); first = rows()
    L.load_all(); second = rows()
    assert len(first) == len(second) == 1 and first[0][0] == second[0][0]


def test_changed_title_city_description_update_the_same_job_id(raw):
    write(raw, "linkedin", [LI])
    L.load_all(); before = rows()[0]
    changed = {**LI, "title": "Senior Backend Engineer", "location": "Alexandria, Egypt", "descriptionText": DESC + " New requirement: Kubernetes."}
    write(raw, "linkedin", [changed])
    L.load_all(); after = rows()
    assert len(after) == 1 and after[0][0] == before[0]
    assert after[0][2] == "Senior Backend Engineer" and after[0][3] == "Alexandria" and "Kubernetes" in after[0][4]


def test_rows_without_identity_or_title_are_rejected(raw):
    write(raw, "linkedin", [LI, {"title": "No id here", "descriptionText": DESC}, {"id": 4002, "descriptionText": DESC}])
    stats = L.load_all()
    assert stats["rejected"] == {"BAD_IDENTITY": 1, "MISSING_TITLE": 1}
    assert len(rows()) == 1


def test_similar_postings_from_two_sources_are_flagged_and_both_kept(raw):
    from processing import dedup
    write(raw, "linkedin", [LI]); write(raw, "bayt", [BY])
    L.load_all(); dedup.main()
    got = rows("select job_id, source, title, location_city, description, review_candidate_of from jobs order by job_id")
    assert len(got) == 2 and {r[1] for r in got} == {"linkedin", "bayt"}
    assert sum(1 for r in got if r[5] is not None) == 1      # flagged for review, never merged or deleted
