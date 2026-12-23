"""Trace one job from its raw record to its PostgreSQL row.
  python -m processing.trace_job --job-id j_xxxxxxxxxxxxxxxx
  python -m processing.trace_job --manifest data/snapshot/2026-12-22/manifest.json   # first job of every source
Run from data-engineering/. Set POSTGRES_DB to trace in another database (for example the snapshot replay database).
"""
import argparse, datetime, decimal, hashlib, json, pathlib, sys
from processing.load import connect, SOURCES, COLUMNS, clean, internal_id, make_job_key

RAW_FIELDS = {
    "apify": {"source_job_id": "jobId", "title": "title", "company": "company", "description": "description + requirements",
              "posted_at": "postedAt", "location_raw": "location", "country": "country", "apply_link": "url"},
    "linkedin": {"source_job_id": "id", "title": "title", "company": "companyName", "description": "descriptionText",
                 "posted_at": "postedAt", "location_raw": "location", "country": "location / _search_country",
                 "apply_link": "applyUrl | link"},
    "bayt": {"source_job_id": "jobId", "title": "title", "company": "company", "description": "listingSummary",
             "posted_at": "postedAtRelative + scrapedAt", "location_raw": "location",
             "country": "location / _search_country", "apply_link": "listingUrl | url"},
}
LATER = ["is_valid_for_analysis", "is_tech", "class_basis", "class_rule_version", "role", "search_category",
         "review_candidate_of", "review_reason"]


def canon(v):
    if isinstance(v, datetime.datetime):
        return v.astimezone(datetime.timezone.utc).isoformat() if v.tzinfo else v.isoformat()
    if isinstance(v, decimal.Decimal):
        return float(v)
    return v


def short(v, n=52):
    s = "None" if v is None else str(v).replace("\n", "\\n")
    return s if len(s) <= n else s[:n - 3] + "..."


def compare(nz, st, folder):
    """List of (field, raw path, normalized, stored, ok). nz = normalized row, st = stored row (dicts)."""
    rows = []

    def add(field, n, s, raw=None):
        rows.append((field, raw or RAW_FIELDS.get(folder, {}).get(field, ""), n, s, canon(n) == canon(s)))
    add("job_id", internal_id(nz["source"], nz["job_id"]), st.get("job_id"), "sha1(source:source_job_id)")
    add("source_job_id", nz["job_id"], st.get("source_job_id"))
    add("job_key", make_job_key(nz), st.get("job_key"), "built from the fields below")
    for c in COLUMNS[1:]:
        add(c, nz.get(c), st.get(c))
    return rows


def fetch_row(job_id):
    conn = connect(); cur = conn.cursor()
    cur.execute("SELECT * FROM jobs WHERE job_id = %s", (job_id,))
    row = cur.fetchone()
    st = dict(zip([d[0] for d in cur.description], row)) if row else None
    conn.close()
    return st


def trace(job_id):
    st = fetch_row(job_id)
    if st is None:
        print(f"ERROR: {job_id} is not in this database (check POSTGRES_DB and the job_id).")
        return 2
    path, idx = st["raw_ref"].rsplit("#", 1)
    folder = pathlib.PurePosixPath(path).parent.name
    spec = next((x for x in SOURCES if x[0] == folder and folder != "jsearch"), None)
    if spec is None or not pathlib.Path(path).exists():
        print(f"ERROR: cannot read raw record {st['raw_ref']} (run from data-engineering/; source folder '{folder}').")
        return 2
    raw = spec[1](json.loads(pathlib.Path(path).read_text(encoding="utf-8")))[int(idx)]
    nz = {k: clean(v) for k, v in spec[2](raw).items()}
    print(f"=== TRACE {job_id}  ({st['source']}) ===")
    print(f"\n[1] RAW RECORD  {st['raw_ref']}")
    preview = {k: (v[:160] + "..." if isinstance(v, str) and len(v) > 160 else v) for k, v in raw.items()}
    print(json.dumps(preview, ensure_ascii=False, indent=1)[:2500])
    print("\n[2] NORMALIZED (what the loader builds) vs [3] STORED (PostgreSQL row)")
    bad = 0
    for field, rawp, n, s, ok in compare(nz, st, folder):
        bad += (not ok)
        print(f"  {'ok  ' if ok else 'DIFF'} {field:20} raw: {rawp:28} -> {short(n)}" + ("" if ok else f"   STORED: {short(s)}"))
    print("\n[4] SET LATER BY THE PIPELINE (stored only)")
    for c in LATER:
        if c in st:
            print(f"  {c:22} {short(st[c])}")
    desc = st.get("description") or ""
    print(f"\n[5] DESCRIPTION EXACTLY AS STORED ({len(desc)} characters, sha256 {hashlib.sha256(desc.encode('utf-8')).hexdigest()})")
    print(desc[:500] + ("..." if len(desc) > 500 else ""))
    print(f"\nSQL: SELECT job_id, source, source_job_id, raw_ref, title FROM jobs WHERE job_id = '{job_id}';")
    print("RESULT:", "stored row matches the normalized raw record" if not bad else f"{bad} field(s) differ")
    return 0 if not bad else 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--job-id"); ap.add_argument("--manifest", help="trace the first job of every source in this manifest.json")
    a = ap.parse_args()
    ids = []
    if a.job_id:
        ids = [a.job_id]
    elif a.manifest:
        m = json.loads(pathlib.Path(a.manifest).read_text(encoding="utf-8")); seen = set()
        for r in m["records"]:
            f = pathlib.PurePosixPath(r["sample_file"]).parts[1]
            if f not in seen:
                seen.add(f); ids.append(r["job_id"])
    else:
        ap.error("use --job-id or --manifest")
    code = 0
    for j in ids:
        code = max(code, trace(j)); print()
    sys.exit(code)


if __name__ == "__main__":
    main()
