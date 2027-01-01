"""Build a fixed raw snapshot (N records per source) with a manifest, and verify it.
  python -m processing.make_snapshot --build  [--per-source 10] [--out data/snapshot/2026-12-22]
  python -m processing.make_snapshot --verify [--out data/snapshot/2026-12-22]
"""
import argparse, datetime, hashlib, json, os, pathlib, sys
from processing.load import connect, SOURCES

SQL = """SELECT job_id, source, source_job_id, raw_ref, country FROM (
  SELECT job_id, source, source_job_id, raw_ref, country,
         row_number() OVER (PARTITION BY split_part(raw_ref, '/', 3) ORDER BY md5(job_id)) rn
  FROM jobs
  WHERE is_valid_for_analysis AND is_tech = 'tech' AND length(description) >= 100
) t WHERE rn <= %s ORDER BY raw_ref, job_id"""


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def build(out, per):
    getters = {folder: getter for folder, getter, _fn in SOURCES}
    conn = connect(); cur = conn.cursor(); cur.execute(SQL, (per,)); rows = cur.fetchall(); conn.close()
    cache, by = {}, {}
    for job_id, source, sid, raw_ref, country in rows:
        path, idx = raw_ref.rsplit("#", 1); idx = int(idx)
        folder = pathlib.PurePosixPath(path).parent.name
        if path not in cache:
            with open(path, encoding="utf-8") as f:
                cache[path] = getters[folder](json.load(f))
        by.setdefault(folder, []).append((cache[path][idx], job_id, source, sid, raw_ref, country))
    out = pathlib.Path(out)
    files, records = [], []
    for folder in sorted(by):
        d = out / "raw" / folder; d.mkdir(parents=True, exist_ok=True)
        fp = d / f"sample_{folder}.json"
        items = by[folder]
        fp.write_text(json.dumps([x[0] for x in items], ensure_ascii=False, indent=1), encoding="utf-8")
        mt = [datetime.datetime.fromtimestamp(os.path.getmtime(x[4].rsplit("#", 1)[0]), datetime.timezone.utc).date().isoformat() for x in items]
        files.append({"folder": folder, "file": str(fp.relative_to(out)), "sha256": sha256(fp),
                      "records": len(items), "bytes": fp.stat().st_size,
                      "source_files_modified_utc": [min(mt), max(mt)],
                      "countries": {c or "unknown": sum(1 for x in items if x[5] == c) for c in {x[5] for x in items}}})
        for i, (_r, job_id, source, sid, raw_ref, country) in enumerate(items):
            records.append({"job_id": job_id, "source": source, "source_job_id": sid, "country": country,
                            "original_raw_ref": raw_ref, "sample_file": str(fp.relative_to(out)), "sample_index": i})
    ids = [r["job_id"] for r in records]
    conn = connect(); cur = conn.cursor()

    def counts(col):
        cur.execute(f"SELECT {col}, count(*) FROM jobs WHERE job_id = ANY(%s) GROUP BY 1 ORDER BY 1", (ids,))
        return {str(k): v for k, v in cur.fetchall()}
    summary = {"class_rule_version": counts("class_rule_version"), "is_tech": counts("is_tech"),
               "class_basis": counts("class_basis"), "is_valid_for_analysis": counts("is_valid_for_analysis"),
               "posted_at_note": counts("posted_at_note"), "country": counts("country")}
    conn.close()
    manifest = {"snapshot_id": out.name, "created_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
                "selection": f"{per} per source folder; valid, tech, description >= 100 chars; order md5(job_id)",
                "date_note": "source_files_modified_utc is the raw file modified date on disk, not the scrape timestamp",
                "sharing_status": "team-internal only; not for GitHub or public sharing",
                "expected_replay": {"ingested": len(ids), "stored": len(ids), "exact_duplicates": 0, "rejected": {}},
                "classification_and_validation": summary, "files": files, "records": records}
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"built {out}: {len(records)} records, {len(files)} files")


def normalized(out):
    """Write normalized_sample.json: the stored rows of the manifest's jobs, with description hash and snapshot position."""
    out = pathlib.Path(out); m = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    pos = {r["job_id"]: f'{r["sample_file"]}#{r["sample_index"]}' for r in m["records"]}
    cols = ["job_id", "source", "source_job_id", "job_key", "title", "company", "country", "location_city", "posted_at",
            "posted_at_note", "apply_link", "is_tech", "class_basis", "class_rule_version", "is_valid_for_analysis", "description"]
    conn = connect(); cur = conn.cursor()
    cur.execute(f"SELECT {', '.join(cols)} FROM jobs WHERE job_id = ANY(%s) ORDER BY job_id", (list(pos),))
    rows = []
    for r in cur.fetchall():
        d = dict(zip(cols, r)); d["posted_at"] = d["posted_at"].isoformat() if d["posted_at"] else None
        d["description_sha256"] = hashlib.sha256((d["description"] or "").encode("utf-8")).hexdigest()
        d["snapshot_ref"] = pos[d["job_id"]]
        rows.append(d)
    conn.close()
    fp = out / "normalized_sample.json"
    fp.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"wrote {fp}: {len(rows)} rows, sha256 {sha256(fp)[:12]}...")


def snapshot_errors(root):
    """Problems in a snapshot folder (manifest.json + raw/). An empty list means safe to load."""
    root = pathlib.Path(root); mf = root / "manifest.json"
    if not mf.exists():
        return [f"no manifest.json in {root}"]
    m = json.loads(mf.read_text(encoding="utf-8"))
    getters = {folder: getter for folder, getter, _fn in SOURCES}
    listed = {f["file"] for f in m["files"]}
    found = {p.relative_to(root).as_posix() for p in (root / "raw").rglob("*") if p.is_file()}
    errors = [f"missing file: {x}" for x in sorted(listed - found)]
    errors += [f"unlisted file: {x}" for x in sorted(found - listed)]
    for fe in m["files"]:
        if fe["file"] not in found:
            continue
        fp = root / fe["file"]
        if sha256(fp) != fe["sha256"]:
            errors.append(f"modified file (sha256 differs): {fe['file']}")
            continue
        n = len(getters[fe["folder"]](json.loads(fp.read_text(encoding="utf-8"))))
        if n != fe["records"]:
            errors.append(f"record count in {fe['file']}: {n}, manifest says {fe['records']}")
    ids = [r["job_id"] for r in m["records"]]
    pairs = {(r["source"], r["source_job_id"]) for r in m["records"]}
    if not len(ids) == len(set(ids)) == len(pairs) == sum(f["records"] for f in m["files"]):
        errors.append("duplicate IDs in manifest, or its record total differs from its files")
    return errors


def verify(out):
    errors = snapshot_errors(out)
    for e in errors:
        print("FAIL", e)
    if not errors:
        print(f"OK   {out} matches its manifest")
    sys.exit(1 if errors else 0)


def check_clean(raw_dir):
    """Error text if the snapshot that owns raw_dir fails verification, else None."""
    raw = pathlib.Path(raw_dir)
    if raw.name != "raw":
        return f"a snapshot replay needs its raw/ folder, got {raw_dir}"
    errors = snapshot_errors(raw.parent)
    return "snapshot rejected, nothing loaded. " + "; ".join(errors) if errors else None


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--build", action="store_true"); ap.add_argument("--verify", action="store_true"); ap.add_argument("--normalized", action="store_true")
    ap.add_argument("--per-source", type=int, default=10)
    ap.add_argument("--out", default="data/snapshot/" + datetime.date.today().isoformat())
    a = ap.parse_args()
    if a.build: build(a.out, a.per_source)
    elif a.verify: verify(a.out)
    elif a.normalized: normalized(a.out)
    else: ap.error("use --build or --verify")
