"""Compare the stored labels with a saved baseline and list every changed decision.
  python -m processing.label_diff data/release/labels_before_2026-12-22.1.csv
Writes data/release/label_changes.csv (private: has titles)."""
import collections, csv, sys
from pathlib import Path
from processing.load import connect


def main(baseline):
    before = {r["job_id"]: r for r in csv.DictReader(open(baseline, encoding="utf-8"))}
    conn = connect(); cur = conn.cursor()
    cur.execute("SELECT job_id, title, country, role, is_tech, class_basis, class_rule_version, is_valid_for_analysis FROM jobs ORDER BY job_id")
    rows = cur.fetchall(); conn.close()
    changes, moves, basis_moves = [], collections.Counter(), collections.Counter()
    for job_id, title, country, role, is_tech, basis, ver, valid in rows:
        b = before.get(job_id)
        if b is None:
            changes.append({"job_id": job_id, "title": title, "country": country, "change": "added", "after_class": is_tech, "after_basis": basis})
            continue
        if (b["is_tech"], b["class_basis"], b["role"]) != (is_tech, basis, role):
            changes.append({"job_id": job_id, "title": title, "country": country, "valid": valid, "change": "relabeled",
                            "before_class": b["is_tech"], "before_basis": b["class_basis"], "before_role": b["role"],
                            "after_class": is_tech, "after_basis": basis, "after_role": role, "rule_version": ver})
            moves[(b["is_tech"], is_tech)] += 1
            basis_moves[(b["class_basis"], basis)] += 1
    removed = set(before) - {r[0] for r in rows}
    cols = ["job_id", "title", "country", "valid", "change", "before_class", "before_basis", "before_role", "after_class", "after_basis", "after_role", "rule_version"]
    Path("data/release").mkdir(parents=True, exist_ok=True)
    with open("data/release/label_changes.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=cols, extrasaction="ignore"); w.writeheader(); w.writerows(changes)
    print(f"rows now {len(rows)}, in baseline {len(before)}, removed {len(removed)}, relabeled or added {len(changes)}")
    print("class changes (before -> after):")
    for (a, b), n in moves.most_common():
        print(f"  {a:9} -> {b:9} {n}")
    print("basis changes (before -> after):")
    for (a, b), n in basis_moves.most_common():
        print(f"  {a:26} -> {b:26} {n}")
    print("written to data/release/label_changes.csv")


if __name__ == "__main__":
    main(sys.argv[1])
