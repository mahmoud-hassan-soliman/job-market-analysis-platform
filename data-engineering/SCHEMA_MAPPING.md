# Source-to-contract mapping (JobsV1 fields), state of 2026-12-22

One row in `jobs` = one posting from one source. Identity: `job_id` = "j_" + first 16 hex of sha1("source:source_job_id"),
unique on (source, source_job_id). Source slugs: `apify_wuzzuf`, `linkedin`, `bayt`. `job_key` is a readable label and can change.

| Output field | Wuzzuf (raw path) | LinkedIn | Bayt | If missing |
|---|---|---|---|---|
| source_job_id | `jobId` | `id` (as text) | `jobId` | row rejected: "missing source_job_id" |
| title | `title` | `title` | `title` | row rejected: "missing title" |
| company | `company` | `companyName` | `company` | null |
| description | `description` + blank line + `requirements` | `descriptionText` | `listingSummary` (a short summary only) | null; row kept, marked not valid for analysis when under 100 characters |
| location_raw | `location` | `location` | `location` | null |
| location_city | from `location`, else `city` | from `location` | from `location` | null |
| country | `country` field | see rule below | see rule below | null |
| posted_at (UTC) | `postedAt` (ISO only) | `postedAt` (ISO, else relative text + `scrapedAt`) | `postedAtRelative` + `scrapedAt` | null, with a reason in `posted_at_note` |
| apply_link | `url` | `applyUrl`, else `link` | `listingUrl`, else `url` | null |
| raw_ref | `data/raw/apify/<file>.json#<index>` | `data/raw/linkedin/...` | `data/raw/bayt/...` | internal, never public |

**Country rule.** Values are only EG, SA, AE or null. Wuzzuf: the `country` field ("Egypt" gives EG); an empty or missing field gives null (unknown), not EG, because the source gives no evidence (agreed 2027-01-02); any other country gives null. Unknown country counts in overall totals and is excluded when a country is selected.
LinkedIn and Bayt: a country or major city named in `location`; else the `_search_country` field written by our collector; else null (unknown).
Raw-data check on 2026-12-22: all 16,162 raw records had evidence (Wuzzuf 1,875 country field; Bayt 200 and LinkedIn 14,053 from location text; LinkedIn 34 from `_search_country`), so no row relied on a default.

**Date rule.** `posted_at_note` says how `posted_at` was obtained: `iso` (exact), `relative_estimate` ("3 days ago" computed from the scrape time, about 1 day precision, "1 month" = 30 days),
`missing` (no value), `unreadable` (value present but not understood), `no_scrape_date` (relative text but no scrape time). On 2026-12-22: iso 8,216; relative_estimate 200 (all Bayt).

**Eligibility and dates (agreed 2027-01-02).** `is_valid_for_analysis` needs title, company, a description of at least 100 characters and a location. A missing `posted_at` does not make a job invalid: an otherwise valid undated job counts in general totals and is excluded by any date bound (from only, to only, or a range). Date completeness is reported separately (`no_posted_date`, `posted_at_note`). Any dashboard or API query with a date bound must compare `posted_at` directly, so undated rows never match.

**Text cleanup before a description becomes extraction input.** Only surrounding whitespace is stripped and an empty string becomes null. HTML, line breaks, case, Arabic text and emoji are kept as received.
The stored text is the exact text that is hashed and read for skill extraction. Changing these rules changes the hash and forces a new extraction.

**City.** `location_city` is a governorate-level name from a keyword list (Cairo, Giza, Alexandria, Riyadh, Jeddah, Dammam, Dubai, Abu Dhabi, Sharjah and others). Giza is kept separate from Cairo. A bare country name gives null.

| Other field | Wuzzuf | LinkedIn | Bayt |
|---|---|---|---|
| employment_type | `jobTypes[0]` | `employmentType` | `jobType` |
| career_level | `careerLevel` | `seniorityLevel` | `careerLevel` |
| experience_years_min | `experienceYears.min` | null | first number in `experience` |
| salary_min, salary_max, salary_period | `salary.min/max/period` | null | null |
| is_remote | `workplace` equals "Remote" | null | null |
| publisher | Wuzzuf | LinkedIn | Bayt |

Set by our own rules, not by the source: `is_tech` and `class_basis` (`processing/classify.py`, from the title, then the description; rule-based and not yet validated against labeled data),
`is_valid_for_analysis` (`processing/quality.py`), `review_candidate_of` and `review_reason` (`processing/dedup.py`, look-alike flags only, nothing is merged), `job_key` (`processing/load.py`).

Known limits: Bayt descriptions are short summaries, so many are not enough for skill extraction; 200 dates are estimates; salary exists for Wuzzuf only; classification is unvalidated.
Tests: `tests/test_normalize_contract.py` covers all three sources, an unknown country, invalid and missing dates, a missing description and a missing source ID or title.

## Rejection codes (rows not stored)
- `BAD_IDENTITY`: the row has no source ID (see the source ID row above). Check the raw ID field for that source.
- `MISSING_TITLE`: the row has no title.
Every rejected row is counted by code in the run report; nothing is dropped silently.

## Classification (`is_tech`: tech, non_tech, unknown) and its rationale
Rules live in `processing/classify.py`; the version is `RULE_VERSION`, stored per row in `class_rule_version`. `class_basis` says why:
`title` (title matches only tech patterns, or only non-tech patterns), `title_conflict` (both match, result unknown), `title_description` (the only tech words in the title are broad ones such as QA or infrastructure, so the duties decide: construction or utility duties give non_tech, IT duties give tech, both give title_conflict), `description` (title neutral, 4 or more distinct tech terms),
`description_no_tech_terms` (title neutral, long description with at most 1 tech term, result non_tech), `insufficient_info` (unknown).
The search keyword is never used. These are rules, not a trained model, and they have not been checked against a labeled sample.
