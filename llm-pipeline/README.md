# llm-pipeline

Deterministic, provider independent skill extraction baseline for JobsV1. The local extractor performs literal alias matching against a versioned taxonomy and saves the first boundary valid occurrence per skill. It does not call an LLM or any network service.

## Requirements

- Node.js 20.11 or newer (validated with Node 22.12.0)
- npm 10 or newer
- No API key or secret for taxonomy checks, offline runs, or tests

The offline path uses Node built-ins only. The PostgreSQL adapter is an optional command path and uses the pinned `pg` dependency.

## Checkout to run

From the repository root:

```powershell
cd llm-pipeline
npm ci
npm run taxonomy:check
npm test
npm run run:offline
```

Run one job or a bounded batch (the direct Node command keeps option forwarding consistent across shells):

```powershell
node src/cli.mjs run-offline --job-id=demo-01
node src/cli.mjs run-offline --limit=2 --run-id=local-demo-1
node src/cli.mjs run-offline --input=fixtures/jobs_v1.json --output=results.json
```

The command prints a JSON report containing candidate, selected, processed, skipped, failed, and per-status counts, plus a run ID and elapsed time. The results array includes each exact description hash, versions, status, error code, and validated evidence. `--run-id` is optional; a generated UUID is used otherwise. Results are deterministic for the same input and versions; run IDs and timing are run metadata.

## JobsV1 input

The default fixture is synthetic. The internal 30-row input and exact hash manifest are kept in private/. See [review and verification](REVIEW_FIXES.md) for export and provenance. The minimum input shape is:

```json
{
  "schema": "JobsV1",
  "jobs": [
    {
      "job_id": "GP2-1001",
      "title": "Backend engineer",
      "description": "Build internal services in Python and .NET."
    }
  ]
}
```

Jobs are ordered by `job_id` before applying `--limit`. A missing, null, non-string, or blank description is `skipped`; a usable description without a literal taxonomy match is `no_skills`. The title is reported for review and is never used as extraction evidence. Evidence offsets count Unicode code points, and the quoted text must equal the exact slice of `description`.

## Taxonomy

The default candidate taxonomy is taxonomy/skills.v2.json (gp2-skills-v2). Pass --taxonomy taxonomy/skills.v1.json to reproduce the six-entry baseline. Both use the same lexical extractor. Each load validates the version, IDs, names and alias collisions.

## Modules

See [MODULES.md](MODULES.md) for the module inventory. All offline extraction code is local and provider independent. The database adapter imports `pg` only when a database command runs.

## Optional PostgreSQL path

Set `DATABASE_URL` in the current shell only when using the database commands. No value is needed for offline commands.

```powershell
$env:DATABASE_URL = 'postgresql://user:password@localhost:5432/database'
npm run db:migrate
node src/cli.mjs run-db --source-table=public.jobs_v1 --limit=25
node src/cli.mjs run-db --source-table=public.jobs_v1 --job-id=$jobId
```

The source must expose `job_id`, `title`, and `description`. Database migrations and the active result query are under `sql/`.

The active-result hash and API reconciliation contract is documented in [docs/active-result-contract.md](docs/active-result-contract.md).

Use `node src/cli.mjs verify-db --manifest=private/snapshot-manifest.json` to check stored description hashes and evidence against a frozen export. Use `read-enrichment` to export or compare the SQL-backed API response for one job.

## Evaluation labeling

The evaluation command keeps gold labels separate from extractor predictions. See [evaluation/labeling-guide.md](evaluation/labeling-guide.md) for the commands to prepare the frozen review, finalize adjudicated gold labels and score the holdout.

The optional D08 experiment status is recorded in [experiments/d08-comparison.md](experiments/d08-comparison.md). The required demo command remains the offline baseline.
