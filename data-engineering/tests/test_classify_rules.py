import pytest
from processing.classify import classify, RULE_VERSION

LONG = " Responsibilities include planning, reporting to management, coordinating teams and delivering on time. " * 2

# (title, description, (role, class, basis)). Descriptions are written for this test from the review evidence; no IDs are used.
CASES = [
    ("Infrastructure & Plumbing Construction Manager",
     "Manage water supply, sewage, drainage and plumbing works. Supervise contractors, review the BOQ and deliver civil works." + LONG,
     ("other_nontech", "non_tech", "title_description")),
    ("Lead QA/QC Engineer - (Luxury 5-Star Hotel FITOUT)",
     "Lead quality control for the fit-out of a hotel. Inspect contractors, review submittals and check construction finishing." + LONG,
     ("other_nontech", "non_tech", "title_description")),
    ("Operations Manager - Construction & Infrastructure",
     "Run operations for civil infrastructure projects: roads, drainage and utilities. Manage contractors, site supervision and procurement." + LONG,
     ("other_nontech", "non_tech", "title_description")),
    ("Senior Data Engineering Manager", "Reports to the CTO and leads data strategy and governance." + LONG, ("data_ai", "tech", "title")),
    ("Network Security Team Lead/Consultant", "Administer Cisco Firepower, Palo Alto and FortiGate firewalls." + LONG, ("security", "tech", "title")),
    ("Information Security Manager", "Protect digital information assets and own data security policies." + LONG, ("security", "tech", "title")),
    # positive controls
    ("IT Support Specialist (Construction Experience)", "Provide help desk support to staff." + LONG, ("it_infra", "tech", "title")),
    ("Software QA Engineer", "Write test plans and automate tests." + LONG, ("qa", "tech", "title")),
    ("Infrastructure Manager", "Run servers, network, cloud and firewall operations with AWS and Linux and Docker." + LONG, ("it_infra", "tech", "title")),
    ("Infrastructure & Construction Manager",
     "Manage civil construction works and contractors, and also the servers, network, cloud and firewall for the sites with AWS and Linux." + LONG,
     ("ambiguous", "unknown", "title_conflict")),
    ("QA Engineer", "Inspect construction works, concrete and plumbing against the BOQ with contractors." + LONG,
     ("other_nontech", "non_tech", "title_description")),
    ("Senior Infrastructure & Plumbing Technical Office Engineer",
     "Prepare shop drawings for water supply, sewage, drainage and plumbing, civil works and site engineers coordination. Use engineering software and review water networks." + LONG,
     ("other_nontech", "non_tech", "title_description")),
    ("IT Infrastructure Manager (Construction Group)", "Run servers, cloud and firewall operations with AWS and Linux and Docker." + LONG,
     ("it_infra", "tech", "title_description")),
    # unchanged behavior
    ("Software Developer", "Build web apps." + LONG, ("software", "tech", "title")),
    ("Finance Manager", "Run the budget." + LONG, ("finance_accounting", "non_tech", "title")),
    ("Security Guard", "Guard the building." + LONG, ("other_nontech", "non_tech", "title")),
    ("Construction Manager", "Run the site." + LONG, ("other_nontech", "non_tech", "title")),
]


@pytest.mark.parametrize("title,desc,expected", CASES, ids=[c[0][:40] for c in CASES])
def test_rules(title, desc, expected):
    assert classify(title, desc) == expected


def test_rule_version_was_bumped():
    assert RULE_VERSION != "2026-12-22.1"
