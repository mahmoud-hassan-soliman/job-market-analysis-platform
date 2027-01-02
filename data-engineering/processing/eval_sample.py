"""Frozen, blind evaluation sample for the tech / non_tech / unknown classifier.
  python -m processing.eval_sample
Private output (data/review/, never in git): label_sheet_A.csv (reviewer A, all 150), label_sheet_B.csv (reviewer B, overlap),
frozen_sample.csv (key: predictions, weights, description hashes), excluded_ids.csv.
Committed: only logs/eval_sample_frozen.sha256 (hash of the private key). Refuses to run twice: the sample is frozen."""
import collections, csv, hashlib, sys
from pathlib import Path

SEED = "eval-2027-01-02"
# (group, (is_tech, class_basis), quota, overlap for reviewer B)
GROUPS = [
    ("nontech_by_description", ("non_tech", "description_no_tech_terms"), 30, 8),
    ("tech_by_title", ("tech", "title"), 30, 8),
    ("tech_by_description", ("tech", "description"), 30, 8),
    ("unknown_conflicting_title", ("unknown", "title_conflict"), 15, 4),
    ("unknown_insufficient_info", ("unknown", "insufficient_info"), 15, 4),
    ("nontech_by_title", ("non_tech", "title"), 30, 8),
]
# the six records named in the review (tuning examples) and the positive-control titles: kept out of the evaluation set
TUNING_IDS = {"j_48ef300fec4b6ee4", "j_0241368c54c322b6", "j_34e16e238af67217",
              "j_e5ce70d55eadde19", "j_f72b68eca25f89f0", "j_ea6883cb3ab323be"}
CONTROL_TITLES = {"it support specialist (construction experience)", "software qa engineer"}


def h(*parts):
    return hashlib.sha1(":".join((SEED,) + tuple(str(p) for p in parts)).encode()).hexdigest()


def norm(s):
    return " ".join((s or "").lower().split())


def desc_hash(d):
    return hashlib.sha256((d or "").encode("utf-8")).hexdigest()


def excluded(rows):
    tuning = [r for r in rows if r["job_id"] in TUNING_IDS]
    keys = {(norm(r["title"]), norm(r["company"])) for r in tuning}
    hashes = {desc_hash(r["description"]) for r in tuning}
    out = {}
    for r in rows:
        if r["job_id"] in TUNING_IDS:
            out[r["job_id"]] = "tuning example"
        elif (norm(r["title"]), norm(r["company"])) in keys:
            out[r["job_id"]] = "same title and company as a tuning example"
        elif desc_hash(r["description"]) in hashes:
            out[r["job_id"]] = "same description as a tuning example"
        elif norm(r["title"]) in CONTROL_TITLES:
            out[r["job_id"]] = "positive-control title"
    return out


def select_sample(rows):
    """Deterministic. Per group: round-robin over source x country cells, so each cell is sampled evenly.
    weight = cell size / cell sampled, so the weights of a group add up to its population."""
    skip = excluded(rows)
    pool = [r for r in rows if r["job_id"] not in skip]
    chosen = []
    for name, (tech, basis), quota, n_overlap in GROUPS:
        members = [r for r in pool if r["is_tech"] == tech and r["class_basis"] == basis]
        cells = collections.defaultdict(list)
        for r in members:
            cells[(r["source"], r["country"] or "unknown")].append(r)
        order = sorted(cells, key=lambda c: h("cell", name, *c))
        for c in order:
            cells[c].sort(key=lambda r: h("job", r["job_id"]))
        taken = {c: 0 for c in order}
        picked, target = [], min(quota, len(members))
        while len(picked) < target:
            for c in order:
                if taken[c] < len(cells[c]) and len(picked) < target:
                    picked.append((c, cells[c][taken[c]]))
                    taken[c] += 1
        overlap = {r["job_id"] for _c, r in sorted(picked, key=lambda x: h("overlap", x[1]["job_id"]))[:n_overlap]}
        for c, r in picked:
            chosen.append(dict(r, group=name, cell=f"{c[0]}/{c[1]}", cell_size=len(cells[c]), cell_sampled=taken[c],
                               weight=len(cells[c]) / taken[c], group_size=len(members), overlap=r["job_id"] in overlap))
    chosen.sort(key=lambda r: h("order", r["job_id"]))
    for i, r in enumerate(chosen, 1):
        r["review_id"] = f"R{i:03d}"
    return chosen, skip


def safe(text):
    """Stop spreadsheet programs from reading scraped text as a formula; respect the cell size limit."""
    text = (text or "")[:30000]
    return "'" + text if text[:1] in ("=", "+", "-", "@") else text


def write_csv(path, cols, rows):
    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


def main():
    from processing.load import connect
    out = Path("data/review"); frozen = out / "frozen_sample.csv"
    if frozen.exists():
        sys.exit(f"{frozen} exists: the sample is frozen. Delete it only if nobody has started labeling.")
    cols = ["job_id", "title", "company", "description", "source", "country", "is_tech", "class_basis", "role", "class_rule_version"]
    conn = connect(); cur = conn.cursor()
    cur.execute(f"SELECT {', '.join(cols)} FROM jobs WHERE is_valid_for_analysis ORDER BY job_id")
    rows = [dict(zip(cols, r)) for r in cur.fetchall()]
    conn.close()
    chosen, skip = select_sample(rows)
    out.mkdir(parents=True, exist_ok=True); Path("logs").mkdir(exist_ok=True)
    sheet = lambda rs: [{"review_id": r["review_id"], "title": safe(r["title"]), "description": safe(r["description"]),
                         "label": "", "note": ""} for r in rs]
    sheet_cols = ["review_id", "title", "description", "label", "note"]
    write_csv(out / "label_sheet_A.csv", sheet_cols, sheet(chosen))
    write_csv(out / "label_sheet_B.csv", sheet_cols, sheet([r for r in chosen if r["overlap"]]))
    for r in chosen:
        r["description_sha256"] = desc_hash(r["description"])
    write_csv(frozen, ["review_id", "job_id", "group", "source", "country", "cell", "cell_size", "cell_sampled", "weight", "group_size",
                       "overlap", "is_tech", "class_basis", "role", "class_rule_version", "description_sha256"], chosen)
    write_csv(out / "excluded_ids.csv", ["job_id", "reason"], [{"job_id": k, "reason": v} for k, v in sorted(skip.items())])
    digest = hashlib.sha256(frozen.read_bytes()).hexdigest()
    Path("logs/eval_sample_frozen.sha256").write_text(f"{digest}  frozen_sample.csv (private)\nseed {SEED}\n", encoding="utf-8")
    print(f"population {len(rows)}, excluded {len(skip)}, sampled {len(chosen)}, overlap for reviewer B {sum(r['overlap'] for r in chosen)}")
    for name, *_ in GROUPS:
        g = [r for r in chosen if r["group"] == name]
        print(f"  {name:28s} population {g[0]['group_size'] if g else 0:5d}  sampled {len(g):3d}  weights sum {sum(r['weight'] for r in g):8.1f}")
    print("frozen sha256", digest[:16])


if __name__ == "__main__":
    main()
