import pytest
from processing.classify import classify, RULE_VERSION

TECH = ["Data Analyst", "QA Engineer", "Network Engineer", "Senior Software Engineer", "DevOps Engineer", "Cybersecurity Analyst"]
NON_TECH = ["Senior Accountant", "Sales Executive", "Mechanical Engineer", "Technical Recruiter"]


@pytest.mark.parametrize("title", TECH)
def test_technical_roles_by_title(title):
    _role, is_tech, basis = classify(title, None)
    assert (is_tech, basis) == ("tech", "title")


@pytest.mark.parametrize("title", NON_TECH)
def test_non_technical_roles_by_title(title):
    _role, is_tech, basis = classify(title, None)
    assert (is_tech, basis) == ("non_tech", "title")


@pytest.mark.parametrize("title", ["Cloud Sales Manager", "HR Systems Analyst", "Marketing Data Analyst"])
def test_title_conflict_is_unknown(title):
    assert classify(title, None) == ("ambiguous", "unknown", "title_conflict")


def test_neutral_title_with_many_tech_terms_is_tech():
    assert classify("Specialist", "We use Python, SQL, Docker and AWS every day.")[1:] == ("tech", "description")


def test_neutral_title_long_description_without_tech_terms_is_non_tech():
    desc = "Coordinate scheduling and procurement with vendors for our logistics team. " * 3
    assert classify("Team Coordinator", desc)[1:] == ("non_tech", "description_no_tech_terms")


def test_data_in_the_title_is_not_enough():
    assert classify("Data Entry Clerk", None) == ("unknown", "unknown", "insufficient_info")


def test_no_information_is_unknown_not_a_crash():
    assert classify(None, None) == ("unknown", "unknown", "insufficient_info")
    assert classify("Specialist", "Short.")[1:] == ("unknown", "insufficient_info")


def test_rule_version_is_set():
    assert isinstance(RULE_VERSION, str) and RULE_VERSION
