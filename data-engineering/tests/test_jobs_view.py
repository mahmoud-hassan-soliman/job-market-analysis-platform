import pytest
from processing.load import connect


def test_jobs_v1_matches_eligibility_rule():
    try:
        conn = connect()
    except Exception as e:
        pytest.skip(f"database not available: {e}")
    cur = conn.cursor()
    cur.execute("SELECT to_regclass('public.jobs_v1')")
    assert cur.fetchone()[0] is not None, "jobs_v1 is missing: run python -m processing.migrate"
    cur.execute("SELECT * FROM public.jobs_v1 LIMIT 0")
    assert [d[0] for d in cur.description] == ["job_id", "title", "description"]
    cur.execute("SELECT count(*) FROM public.jobs_v1")
    n = cur.fetchone()[0]
    cur.execute("SELECT count(*) FROM jobs WHERE is_tech = 'tech' AND is_valid_for_analysis IS TRUE")
    assert n == cur.fetchone()[0]
    cur.execute("SELECT count(*) FROM public.jobs_v1 v JOIN jobs j USING (job_id) "
                "WHERE j.is_tech <> 'tech' OR j.is_valid_for_analysis IS NOT TRUE")
    assert cur.fetchone()[0] == 0
    conn.close()
