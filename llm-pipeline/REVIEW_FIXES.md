# GP2 review follow-up

Changes and evidence for the December engineering review. PostgreSQL 16.16 and Node.js 22.12.0 were used in an isolated local database. The database uses the shared jobs schema and migrations 001–003 from data-engineering commit `6109c2c`. The source archive contains synthetic demo input. The local private directory contains the supplied team snapshot data and generated evidence.

Verification ran all 43 automated tests with zero failures or skips. The E04–E06 diagnostics record all four stored outcomes, preserved rows after rollback, concurrent reuse and active-key changes.

| Review item | Implemented and verified locally | Shared acceptance |
| --- | --- | --- |
| D01 | Restored runnable source and lockfile. Candidate taxonomy v2 has 59 canonical entries. The original six-entry v1 can be selected explicitly. | Publish to the team branch, approve the catalog, and have a second member reproduce the install. |
| D02 | Regenerated the exact 30 IDs from the normalized December 22 snapshot. The previous fixture differed in 13 descriptions. All 30 SHA-256 hashes per catalog and every returned evidence slice matched PostgreSQL loaded with the snapshot. | Reconcile against Youssef's authoritative December 29 export and explain any later changes. |
| D03 | Real PostgreSQL tests verified success, no_skills, skipped and failed. Injected invalid evidence saved INVALID_OUTPUT with zero items and retried in place. | Attach the isolated database evidence to the PR. |
| D04 | Fixed the pg constructor. Applied the proposed eligible-jobs view, ran the extraction migration twice, and ran one job and two batches through the CLI. Exercised the proposed jobs foreign key in the isolated database. | Confirm the view and foreign key against the shared jobs schema. |
| D05 | Reused completed keys before invoking the extractor. Real PostgreSQL tests verified rollback when the second item was rejected, preservation of earlier success, and concurrent reuse with one extraction. | Reproduce full eligible data counts on the approved source. The review's 4,304-job corpus was unavailable. |
| D06 | The active query keeps pending jobs in the eligible total and suppresses stale results. Tests varied description, extractor version and taxonomy version separately. The CLI prints the expected EnrichmentV1 object and compares a saved API response by field. | The shared backend workstream has no implemented endpoint at the inspected revision. Mahmoud reconciles the deployed endpoint and version settings when available. |
| D07 | The CLI freezes a diverse holdout against development IDs and hashes, requires the recorded second review and adjudication to build gold, and lists job-level false positives and misses. | Freeze a separate approved holdout of 30 or more, obtain independent labels and run the evaluator. |
| D08 | Optional comparison remains open. | Run after the baseline and holdout are approved if needed. |

## Snapshot evidence

| Candidate on the same 30 descriptions | Jobs with matches | No skills | Matched evidence items | Evidence mismatches |
| --- | ---: | ---: | ---: | ---: |
| gp2-skills-v1 | 15 | 15 | 23 | 0 |
| gp2-skills-v2 | 25 | 5 | 101 | 0 |

The v2 single-job smoke run wrote one success. The first v2 batch reused it and wrote 29 results, including 24 successes and five no_skills. The repeat reused all 30 keys. The comparison measures lexical coverage. Validated holdout precision, recall and F1 require adjudicated labels.

The ASP.NET regression job j_2b23fe936a7de1ff has 1,177 code points in the normalized snapshot. The v1 evidence matched the review at .NET [599, 603), Javascript [678, 688) and SQL [778, 781).

The review named AWS, Java, React, Docker, Kubernetes and Azure as priorities. Spot checks of the 30-row snapshot verified each appeared in context, including React.js in a web implementation description and Azure in cloud-platform experience. The catalog also covers databases and data tools, CI/CD and cloud infrastructure, networking, QA, and defensive security terminology. Related products have separate canonical IDs. PostgreSQL and Postgres map to postgresql. JavaScript v2 recognizes JavaScript and ECMAScript and drops the ambiguous JS alias, including standalone JS. The matcher uses literal lexical boundaries. A standalone SQL token within SQL Server can also match SQL. There is no analytics rollup. The matcher counts literal mentions in negated and background text. The labeling policy excludes those when they fail to describe a required or preferred qualification or a concrete responsibility.

## Reproduce

Run from llm-pipeline. Use a separate PostgreSQL database for integration tests and smoke testing.

```powershell
npm ci
npm test
npm run taxonomy:check
node src/export-fixture.mjs ../2026-12-22/normalized_sample.json private/jobs_v1.2026-12-22.json private/snapshot-manifest.json private/snapshot-ids.json 2026-12-22
node src/cli.mjs run-offline --input=private/jobs_v1.2026-12-22.json --taxonomy=taxonomy/skills.v1.json --output=private/baseline.json
node src/cli.mjs run-offline --input=private/jobs_v1.2026-12-22.json --output=private/expanded.json
```

The ID list is a JSON array of job IDs from the supplied snapshot manifest's records. On an isolated database with the shared view installed, configure DATABASE_URL and GP2_TEST_DATABASE_URL locally. Run:

```powershell
npm test
npm run db:migrate
npm run db:migrate
node src/cli.mjs run-db --source-table=public.jobs_v1 --job-id=j_2b23fe936a7de1ff
node src/cli.mjs run-db --source-table=public.jobs_v1 --taxonomy=taxonomy/skills.v1.json
node src/cli.mjs run-db --source-table=public.jobs_v1
node src/cli.mjs run-db --source-table=public.jobs_v1
node src/cli.mjs verify-db --manifest=private/snapshot-manifest.json --taxonomy=taxonomy/skills.v1.json
node src/cli.mjs verify-db --manifest=private/snapshot-manifest.json
node src/cli.mjs read-enrichment --job-id=j_2b23fe936a7de1ff
```

The PostgreSQL integration test creates and cleans up its own schema. The database must support pgcrypto and permit schema creation. The source view and foreign key are shared-schema proposals. See [the SQL-to-API contract](docs/active-result-contract.md) and [the labeling guide](evaluation/labeling-guide.md).

Local evidence is in private/postgres-test.log, private/db-project-schema.json, private/db-smoke.json, private/db-v1.json, private/db-v2.json, private/db-v2-repeat.json and private/db-audit-v1.json / private/db-audit-v2.json. The expected SQL-backed API payload and comparison against a saved fixture stay with the private input. The documented comparison command accepts the real response once the endpoint is available.
