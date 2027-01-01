"""Automated pipeline: collect -> load -> verify. Dry run unless --go."""
import os, sys, json, argparse, datetime, requests
from pathlib import Path
from dotenv import load_dotenv
load_dotenv()
from ingestion.run_scale import fetch, SOURCES, ALL_ROLES
from processing.load import load_all, connect


def fee(source):
    return 0.005 if source == "wuzzuf" else 0.0


def collect(sources, roles, cap, window):
    stats = {}
    for s in sources:
        st = {"raw": 0, "api": 0, "cached": 0, "failed": 0, "stopped": None, "est_cost": 0.0}
        price = SOURCES[s][1]
        for role in roles:
            try:
                items, cached = fetch(s, role, cap, window)
            except RuntimeError as e:          # actor run failed: skip this search
                st["failed"] += 1
                print(f"SKIP  {s}/{role}: {e}")
                continue
            except requests.RequestException as e:   # network/credit problem: stop this source
                st["stopped"] = f"{role}: {e}"
                print(f"STOP  {s} at {role}: {e}")
                break
            st["raw"] += len(items)
            if cached:
                st["cached"] += 1
            else:
                st["api"] += 1
                st["est_cost"] += len(items) * price / 1000 + fee(s)
            print(f"{'CACHE' if cached else 'API  '} {s}/{role}: {len(items)}")
        stats[s] = st
    return stats


def db_count():
    conn = connect()
    cur = conn.cursor()
    cur.execute("SELECT count(*) FROM jobs")
    n = cur.fetchone()[0]
    conn.close()
    return n


def verify(replay=False):
    conn = connect()
    cur = conn.cursor()
    cur.execute("SELECT count(*), count(posted_at), count(description), count(location_city), "
                "max(posted_at)::date FROM jobs")
    total, dated, desc, city, newest = cur.fetchone()
    conn.close()
    pct = lambda n: round(100 * n / total) if total else 0
    checks = {
        "jobs in DB > 0": total > 0,
        "descriptions >= 90%": pct(desc) >= 90,
        "posted date >= 90%": pct(dated) >= 90,
        "newest posting within 14 days": bool(newest) and (datetime.date.today() - newest).days <= 14,
    }
    print(f"\nVERIFY: total={total} dated={pct(dated)}% description={pct(desc)}% city={pct(city)}% newest={newest}")
    for name, ok in checks.items():
        if replay and not ok and name.startswith("newest posting"):
            print(f"  WARN  {name} (expected for a saved snapshot; not counted as a failure)")
        else:
            print(f"  {'PASS' if ok else 'FAIL'}  {name}")
    return {k: v for k, v in checks.items() if not (replay and k.startswith("newest posting"))}


def print_report(ls):
    conn = connect(); cur = conn.cursor()
    cur.execute("""SELECT count(*) FILTER (WHERE review_candidate_of IS NOT NULL),
        count(*) FILTER (WHERE NOT is_valid_for_analysis),
        count(*) FILTER (WHERE description IS NULL OR length(description) < 100),
        count(*) FILTER (WHERE posted_at IS NULL),
        count(*) FILTER (WHERE location_raw IS NULL),
        count(*) FILTER (WHERE is_tech = 'tech'), count(*) FILTER (WHERE is_tech = 'non_tech'),
        count(*) FILTER (WHERE is_tech = 'unknown') FROM jobs""")
    rev, inval, short, nodate, noloc, t, n, u = cur.fetchone(); conn.close()
    print("\nRUN REPORT")
    print(f"  ingested (raw records read)       : {ls['ingested']}")
    print(f"  stored jobs                       : {ls['stored']}")
    print(f"  exact duplicates (same source id) : {ls['exact_duplicates']}")
    print(f"  review candidates (similar ads)   : {rev}  (flagged, kept)")
    print(f"  rejected at load                  : {sum(ls['rejected'].values())} {ls['rejected']}")
    print(f"  invalid for analysis              : {inval}  (short description {short}, no location {noloc})")
    print(f"  undated (valid, dropped by date filters): {nodate}")
    print(f"  tech / non_tech / unknown         : {t} / {n} / {u}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--go", action="store_true", help="actually collect and load (spends credit)")
    ap.add_argument("--window", choices=["week", "month"], default="week")
    ap.add_argument("--cap", type=int, default=50)
    ap.add_argument("--sources", default="linkedin,wuzzuf")
    ap.add_argument("--roles", help="comma-separated; default is the full role list")
    ap.add_argument("--skip-collect", action="store_true", help="only load and verify")
    ap.add_argument("--raw-dir", default="data/raw", help="folder with saved raw files (a snapshot's raw/ folder for replay)")
    a = ap.parse_args()
    import processing.load as _L
    _L.RAW_DIR = a.raw_dir.rstrip('/')
    sources = [x.strip() for x in a.sources.split(",")]
    roles = [r.strip() for r in a.roles.split(",")] if a.roles else ALL_ROLES
    maxc = sum(len(roles) * (a.cap * SOURCES[s][1] / 1000 + fee(s)) for s in sources)
    if Path(a.raw_dir) != Path("data/raw"):   # a snapshot: verify before any database write
        from processing.make_snapshot import check_clean
        err = check_clean(a.raw_dir)
        if err:
            sys.exit("ERROR: " + err)
    if not a.skip_collect:
        print(f"PLAN: sources={sources} roles={len(roles)} cap={a.cap} window={a.window}")
        print(f"max cost at listed price: ${maxc:.2f} (real cost is lower when searches return fewer than the cap)")
    else:
        from processing.load import raw_inventory
        inv = raw_inventory()
        print("REPLAY of saved raw files (no collection, no token, nothing spent). Scanned:")
        for folder, n in inv:
            print(f"  {a.raw_dir}/{folder}/*.json : {n} file(s)")
        if sum(n for _, n in inv) == 0:
            sys.exit("ERROR: no raw sample found in the folders above. Run from the data-engineering/ "
                     "folder and place the snapshot files there (see README), then rerun.")
    if not a.go and not a.skip_collect:
        print("DRY RUN (no token needed, nothing spent). Add --go to collect, or --skip-collect to rebuild from saved raw files.")
        sys.exit(0)
    if a.go and not a.skip_collect and not os.environ.get("APIFY_TOKEN"):
        sys.exit("APIFY_TOKEN is missing in .env. Collection needs it; --skip-collect does not.")
    before = db_count()
    stats = {} if a.skip_collect else collect(sources, roles, a.cap, a.window)
    load_stats = load_all()
    from processing import dedup, quality, categorize, classify
    for step in (dedup, quality, categorize, classify):
        step.main()
    after = db_count()
    checks = verify(replay=a.skip_collect)
    print_report(load_stats)
    est = sum(s["est_cost"] for s in stats.values())
    print(f"\nSUMMARY: unique jobs {before} -> {after} (+{after - before}), estimated cost ${est:.2f}")
    Path("data").mkdir(exist_ok=True)
    with open("data/pipeline_runs.jsonl", "a") as f:
        f.write(json.dumps({"time": datetime.datetime.now().isoformat(timespec="seconds"),
                            "window": a.window, "cap": a.cap, "before": before, "after": after,
                            "new_unique": after - before, "est_cost": round(est, 3),
                            "stats": stats, "checks": checks}) + "\n")
    sys.exit(0 if all(checks.values()) else 1)
