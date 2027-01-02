import collections
from processing import eval_sample as es


def rows():
    out = []
    spec = [("non_tech", "description_no_tech_terms", 400), ("tech", "title", 400), ("tech", "description", 120),
            ("unknown", "title_conflict", 60), ("unknown", "insufficient_info", 90), ("non_tech", "title", 300)]
    i = 0
    for tech, basis, n in spec:
        for k in range(n):
            i += 1
            out.append({"job_id": f"j_{i:05d}", "title": f"Title {i}", "company": f"Co {i % 37}", "description": f"desc {i} " * 30,
                        "source": ("linkedin", "linkedin", "apify_wuzzuf", "bayt")[k % 4], "country": ("EG", "SA", "AE", None)[k % 4 if k % 3 else 0],
                        "is_tech": tech, "class_basis": basis, "role": "x", "class_rule_version": "v"})
    return out


def test_quotas_overlap_and_weights():
    chosen, _ = es.select_sample(rows())
    assert len(chosen) == 150 and len({r["job_id"] for r in chosen}) == 150
    assert sum(r["overlap"] for r in chosen) == 40
    by = collections.defaultdict(list)
    for r in chosen:
        by[r["group"]].append(r)
    for name, _k, quota, _o in es.GROUPS:
        g = by[name]
        assert len(g) == quota
        assert abs(sum(r["weight"] for r in g) - g[0]["group_size"]) < 1e-6   # weights add up to the group population


def test_deterministic_and_opaque_ids():
    a, _ = es.select_sample(rows()); b, _ = es.select_sample(rows())
    assert [r["job_id"] for r in a] == [r["job_id"] for r in b]
    assert [r["review_id"] for r in a] == [f"R{i:03d}" for i in range(1, 151)]


def test_tuning_examples_and_close_copies_excluded():
    rs = rows()
    bad = "j_48ef300fec4b6ee4"
    rs[0].update(job_id=bad, title="Infrastructure & Plumbing Construction Manager", company="Acme")
    rs[1].update(title="Infrastructure & Plumbing Construction Manager", company="ACME")       # same title and company
    rs[2].update(description=rs[0]["description"])                                              # same description
    rs[3].update(title="Software QA Engineer")                                                  # positive control
    chosen, skip = es.select_sample(rs)
    assert {rs[0]["job_id"], rs[1]["job_id"], rs[2]["job_id"], rs[3]["job_id"]} <= set(skip)
    assert not {r["job_id"] for r in chosen} & set(skip)
