import os, pathlib
import psycopg2, pytest
import processing.load as L
import processing.migrate as M


@pytest.fixture
def fresh(monkeypatch):
    try:
        adm = psycopg2.connect(host="localhost", port=5433, user=os.environ["POSTGRES_USER"],
                               password=os.environ["POSTGRES_PASSWORD"], dbname="postgres")
    except Exception as e:
        pytest.skip(f"database not reachable: {e}")
    adm.autocommit = True
    cur = adm.cursor()
    cur.execute("DROP DATABASE IF EXISTS jobmarket_test_migrate WITH (FORCE)")
    cur.execute("CREATE DATABASE jobmarket_test_migrate")
    monkeypatch.setenv("POSTGRES_DB", "jobmarket_test_migrate")
    conn = L.connect()
    with conn, conn.cursor() as c:
        c.execute(pathlib.Path("db/schema.sql").read_text())
    conn.close()
    yield
    adm.close()


def query(sql):
    conn = L.connect(); cur = conn.cursor(); cur.execute(sql); out = cur.fetchall(); conn.close(); return out


def test_fresh_database_gets_every_column_and_a_second_run_applies_nothing(fresh):
    n = len(list(pathlib.Path("db/migrations").glob("*.sql")))
    r1, r2 = M.run(), M.run()
    assert len(r1["applied"]) == n and r2["applied"] == [] and len(r2["skipped"]) == n
    cols = {r[0] for r in query("select column_name from information_schema.columns where table_name='jobs'")}
    assert {"review_candidate_of", "review_reason", "is_valid_for_analysis", "is_tech", "class_basis",
            "class_rule_version", "posted_at_note", "job_key", "search_category"} <= cols
    assert query("select count(*) from schema_migrations")[0][0] == n


def test_a_failing_migration_is_rolled_back_and_not_recorded(fresh, tmp_path):
    (tmp_path / "001_bad.sql").write_text("ALTER TABLE jobs ADD COLUMN half_done text; SELECT * FROM table_that_does_not_exist;")
    with pytest.raises(M.MigrationError):
        M.run(tmp_path)
    assert not query("select 1 from information_schema.columns where table_name='jobs' and column_name='half_done'")
    assert query("select count(*) from schema_migrations")[0][0] == 0
