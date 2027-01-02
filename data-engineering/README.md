# Job Market Analysis Platform: Data Pipeline

Collects job postings for Egypt, Saudi Arabia and the UAE through Apify actors (LinkedIn, Wuzzuf, Bayt), cleans and checks them, and stores them in PostgreSQL.

    Apify actors -> raw JSON (data/raw/, never edited) -> load -> dedup flags -> quality -> classify -> PostgreSQL `jobs`

JSearch was evaluated and dropped (small monthly quota, mostly duplicate results, no salary data). Its raw files are archived and not loaded.

## Structure
- `ingestion/`: Apify collectors (`run_scale.py`, `run_country.py` with a budget guard and spend ledger).
- `processing/`: `clean.py` and `extra_sources.py` (normalizers), `load.py` (read raw, dedupe by source id, assign ids, upsert), `dedup.py` (flags similar ads), `quality.py` (missing-data rates, validity), `categorize.py` (search keyword only), `classify.py` (role and tech from title and description).
- `db/schema.sql`, `docker-compose.yml`: PostgreSQL 16 on port 5433.
- `run_pipeline.py`: the whole flow in one command. `tests/`: unit tests. `logs/`: run logs.

## Setup
    cp .env.example .env        # fill in the database values; add APIFY_TOKEN only if you will collect
    python3 -m venv .venv && source .venv/bin/activate
    pip install -r requirements.txt
    docker compose up -d        # wait ~8 seconds

## Run
    python run_pipeline.py                  # dry run: plan and maximum cost. No token, no spend.
    python run_pipeline.py --skip-collect   # rebuild the DB from saved raw files and run every step. No token.
    python run_pipeline.py --go             # collect from Apify (needs APIFY_TOKEN, spends credit), then every step

Order of steps: collect (only with `--go`) -> load -> dedup -> quality -> categorize -> classify -> checks -> report.
Apify responses are cached in `data/raw/` per actor, input and ISO week, so repeating a search in the same week costs nothing.

## What the end-of-run report shows
ingested (raw records read), stored jobs, exact duplicates (same source and source id), review candidates (similar ads, flagged and kept), rejected at load (with reason), invalid for analysis (with reasons), and tech / non_tech / unknown counts.

## Identity and duplicates
- `job_id`: internal and stable, `j_` + first 16 hex of `sha1(source:source_job_id)`. Loading the same data again gives the same ids.
- `source`, `source_job_id`: where the ad came from and its own id there.
- `raw_ref`: `data/raw/<folder>/<file>.json#<index>`: the raw record behind the row.
- Within one source, the same `source_job_id` is one ad (the richer copy is kept).
- Similar ads (same company and country, close titles, same city or unknown city, guard on seniority words and numbers) are only flagged: `review_candidate_of`, `review_reason` (`cross_source` or `same_source_similar`). Nothing is deleted or merged. Different cities are never flagged as the same ad.

To find the row of a raw record:

    SELECT * FROM jobs WHERE raw_ref = 'data/raw/linkedin/<file>.json#12';

## Classification
`role`, `is_tech` (`tech`, `non_tech`, `unknown`) and `class_basis` come from the job title and description. The search keyword is kept separately in `search_role` / `search_category`. Rule-based and not yet validated against a labeled sample. `class_basis = description_no_tech_terms` is the weakest rule.

## Limits
- Cities are compared as written after normalization (Giza and Cairo count as different).
- Country comes from the location text, with the search country as fallback. Wuzzuf uses its own country field; when it is empty the country stays unknown (null), it is not assumed to be EG.
- Review flags are candidates, not confirmed duplicates.
- Data is scraped; check each source's terms and do not publish it. `data/` is not in git.

## Tests
    python -m pytest tests -q

## Export for the team
    python -m processing.export_data    # data/export/<date>/: jobs_clean.csv/json, raw_sample.json, sample_mapping.csv, counts.json
`sample_mapping.csv` links each raw sample record (`sample_index` in `raw_sample.json`) to its row: `job_id`, `source_job_id`, `raw_ref`. `jobs_clean` holds every stored row with its flags; filter `is_valid_for_analysis` for analysis. Undated postings are valid; any date-bounded query excludes them (NULL `posted_at` never matches a bound). Legacy: `ingestion/jsearch_client.py`, `run_plan.py` and `queries.py` are the dropped JSearch collector and are not part of the pipeline.

## Readable key
`job_key` = `Country_Company_City_PostDate_SourceCode_SourceJobID`, for example `EG_valeo_cairo_20261009_In_4449647695`. Source codes: In (LinkedIn), WZ (Wuzzuf), BY (Bayt). Company and city are lowercase without spaces; missing parts are `unknown` / `nodate` / `XX`. It is a readable label: it can change if the company, city or post date is cleaned differently, so join other tables on `job_id`, not on `job_key`.

The source id is kept exactly as the source gives it, so Wuzzuf keys also contain hyphens (UUID ids). Every other part is lowercase letters and digits.

## Replay a saved snapshot (no token, no spend)

How the snapshot was obtained: the 30 records in `data/snapshot/2026-12-22/` are original records
from the Apify raw files we collected earlier (LinkedIn, Wuzzuf, Bayt). `processing/make_snapshot.py`
picked 10 per source from valid, tech jobs with a description of at least 100 characters, ordered by
md5(job_id), so the same 30 come out every time. `manifest.json` lists each file with its SHA-256
and record count, and each job with its job_id and original position. The dates in the manifest are
raw file dates on disk, not scrape dates.

    bash scripts/replay_demo.sh          # fresh isolated database jobmarket_demo, snapshot data/snapshot/2026-12-22
    bash scripts/acceptance_replay.sh    # same, then tampered copies (changed, missing, extra file) that must be rejected with the database unchanged

The replay script needs only `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB` in `.env` (no API token). It starts PostgreSQL, waits until it is ready, creates the demo database from `db/schema.sql`,
verifies the snapshot manifest, applies the migrations, loads the snapshot twice (same IDs and count both times) and runs the tests, stopping at the first failure.

Expected: 30 ingested, 30 stored, 0 exact duplicates, 0 rejected, exit code 0. Before any database write the run verifies the manifest and stops with a nonzero exit on a missing, unlisted or modified file,
a wrong record count or duplicate IDs. The loader upserts, so replay only into an isolated database: an existing database keeps rows from other snapshots.
The 14-day freshness check is a warning in replay mode because a saved snapshot is old by design.

## Live collection (separate, spends credit)

Collection is never part of the replay. It needs `APIFY_TOKEN` in `.env` (never committed) and every command below is a dry run until `--go` is added.

Budgeted collection (LinkedIn by country):

    python -m ingestion.run_country --countries eg,sa,ae --cap 100 --window month --budget 5.33         # dry run: plan and estimated cost
    python -m ingestion.run_country --countries eg,sa,ae --cap 100 --window month --budget 5.33 --go    # collects

`--budget` is the total USD cap for all runs recorded in the spend ledger (`data/spend_ledger.jsonl`), not for one run; the default is 0.70. Defaults: `--countries sa,ae`, `--cap 100`, `--window pastMonth` (the December runs used `month`), `--roles` = the full role list.
The ledger and the raw responses live in `data/` (not in git).

`run_pipeline.py --go` (default sources linkedin and wuzzuf) prints the plan and the maximum cost at listed prices before it spends (default plan about $2.31; `--cap`, `--roles` and `--window` lower it),
but it has no `--budget` guard and does not read the ledger. Use it only for small runs. Each run appends its time, cap, counts and estimated cost to `data/pipeline_runs.jsonl`; Apify's own run IDs are in the Apify Console run history.

After a collection the data changes, so rebuild and export again (`python run_pipeline.py --skip-collect`, then `python -m processing.export_data`) and record the new counts.

## Migrations and recovery
`python -m processing.migrate` applies `db/migrations/*.sql` once each, in order, and records the version, the git commit and the database in `schema_migrations`.
Each file runs in one transaction: if it fails it is rolled back and the run stops. Fresh database: apply `db/schema.sql`, then run the command. Existing database: run the command.
Loading is one transaction (an upsert on `job_id`): a failed load changes nothing, so recovery is rerunning `python run_pipeline.py --skip-collect`; a second run keeps the same IDs and count.
Backup: `docker compose exec -T db pg_dump -U jobs jobmarket > backup.sql`. Restore into an empty database: `docker compose exec -T db psql -U jobs -d <empty_db> < backup.sql`.
