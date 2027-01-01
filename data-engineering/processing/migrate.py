"""Apply db/migrations/*.sql in order, once each, and record which commit and database applied them.
  python -m processing.migrate          # database from POSTGRES_DB in .env (or the environment)
Fresh database: apply db/schema.sql first. Every migration is idempotent and runs in one transaction.
"""
import datetime, json, pathlib, subprocess, sys
from processing.load import connect

MIGRATIONS = pathlib.Path("db/migrations")
CHECK_NULLS = ("posted_at", "description", "company", "location_city", "country")


class MigrationError(RuntimeError):
    pass


def commit_hash():
    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    except Exception:
        return "unknown"


def snapshot(cur):
    cur.execute("SELECT to_regclass('public.jobs')")
    if cur.fetchone()[0] is None:
        return None
    cur.execute("SELECT count(*), count(DISTINCT job_id) FROM jobs"); rows, ids = cur.fetchone()
    cur.execute("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='jobs'")
    cols = {r[0] for r in cur.fetchall()}
    nulls = {}
    for c in CHECK_NULLS:
        if c in cols:
            cur.execute(f"SELECT count(*) FILTER (WHERE {c} IS NULL) FROM jobs"); nulls[c] = cur.fetchone()[0]
    return {"rows": rows, "distinct_job_ids": ids, "columns": len(cols), "null_counts": nulls}


def run(directory=None):
    directory = pathlib.Path(directory or MIGRATIONS)
    conn = connect(); cur = conn.cursor()
    try:
        cur.execute("SELECT current_database()"); db = cur.fetchone()[0]
        before = snapshot(cur)
        if before is None:
            raise MigrationError("table jobs not found: apply db/schema.sql to this database first")
        cur.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, "
                    "applied_at timestamptz NOT NULL DEFAULT now(), git_commit text, database_name text)")
        conn.commit()
        cur.execute("SELECT version FROM schema_migrations"); done = {r[0] for r in cur.fetchall()}
        applied, skipped = [], []
        for f in sorted(directory.glob("*.sql")):
            if f.stem in done:
                skipped.append(f.stem); continue
            try:
                cur.execute(f.read_text(encoding="utf-8"))
                cur.execute("INSERT INTO schema_migrations (version, git_commit, database_name) VALUES (%s, %s, %s)",
                            (f.stem, commit_hash(), db))
                conn.commit(); applied.append(f.stem)
            except Exception as e:
                conn.rollback()
                raise MigrationError(f"{f.name} failed and was rolled back (nothing from it was applied): {e}")
        return {"time": datetime.datetime.now().isoformat(timespec="seconds"), "database": db, "git_commit": commit_hash(),
                "applied": applied, "skipped": skipped, "before": before, "after": snapshot(cur)}
    finally:
        conn.close()


def main():
    try:
        r = run()
    except MigrationError as e:
        sys.exit(f"ERROR: {e}")
    print(f"database: {r['database']}   commit: {r['git_commit']}")
    print(f"applied: {r['applied']}   already applied: {r['skipped']}")
    print(f"before: {r['before']}\nafter : {r['after']}")
    same = (r["before"]["rows"], r["before"]["distinct_job_ids"]) == (r["after"]["rows"], r["after"]["distinct_job_ids"])
    print("IDENTITY OK: row count and distinct job_ids unchanged" if same else "WARNING: row count or distinct job_ids changed")
    pathlib.Path("data").mkdir(exist_ok=True)
    with open("data/migration_runs.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps(r) + "\n")


if __name__ == "__main__":
    main()
