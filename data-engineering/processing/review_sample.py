"""Blind, stratified sample for checking tech / non_tech labels. Run once: the sample is then frozen.
  python -m processing.review_sample
Writes data/review/label_sheet.csv (no predictions), data/review/key.csv (predictions, do not open
before labeling) and logs/review_sample_ids.csv (the frozen job IDs)."""
import collections, csv, hashlib, sys
from pathlib import Path
from processing.load import connect

PER_STRATUM = 4   # strata: class_basis x predicted class x source x country


def safe(text):
    """Stop spreadsheet programs from reading scraped text as a formula; respect the cell size limit."""
    text = (text or "")[:30000]
    return "'" + text if text[:1] in ("=", "+", "-", "@") else text


def order(job_id):
    return hashlib.sha1(("review-v1:" + job_id).encode()).hexdigest()


def pick(rows, per):
    strata = collections.defaultdict(list)
    for r in rows:
        strata[(r["class_basis"], r["is_tech"], r["source"], r["country"] or "unknown")].append(r)
    chosen = []
    for key in sorted(strata, key=str):
        pool = sorted(strata[key], key=lambda r: order(r["job_id"]))
        take = pool[:per]
        chosen += [dict(r, stratum_size=len(pool), stratum_sampled=len(take)) for r in take]
    return sorted(chosen, key=lambda r: order(r["job_id"])), len(strata)


def write(path, cols, rows):
    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore"); w.writeheader(); w.writerows(rows)


def main():
    ids_file = Path("logs/review_sample_ids.csv")
    if ids_file.exists():
        sys.exit(f"{ids_file} exists: the sample is frozen. Delete it only if nobody has started labeling.")
    cols = ["job_id", "title", "description", "source", "country", "is_tech", "class_basis", "class_rule_version"]
    conn = connect(); cur = conn.cursor()
    cur.execute(f"SELECT {', '.join(cols)} FROM jobs WHERE is_valid_for_analysis ORDER BY job_id")
    rows = [dict(zip(cols, r)) for r in cur.fetchall()]
    conn.close()
    chosen, n_strata = pick(rows, PER_STRATUM)
    out = Path("data/review"); out.mkdir(parents=True, exist_ok=True); ids_file.parent.mkdir(exist_ok=True)
    write(out / "label_sheet.csv", ["job_id", "title", "description", "label", "note"],
          [{"job_id": r["job_id"], "title": safe(r["title"]), "description": safe(r["description"]),
            "label": "", "note": ""} for r in chosen])
    write(out / "key.csv", ["job_id", "is_tech", "class_basis", "class_rule_version", "source", "country",
                            "stratum_size", "stratum_sampled"], chosen)
    write(ids_file, ["job_id"], chosen)
    print(f"population {len(rows)}, strata {n_strata}, sampled {len(chosen)}")


if __name__ == "__main__":
    main()
