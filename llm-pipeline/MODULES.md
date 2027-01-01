# Module inventory

| Module | Responsibility | External services |
| --- | --- | --- |
| `src/taxonomy.mjs` | Load and validate the versioned JSON taxonomy; reject duplicate IDs and cross-skill alias collisions. | None |
| `src/matcher.mjs` | Deterministic literal alias matching, Unicode-aware boundaries, and evidence offsets. | None |
| `src/pipeline.mjs` | Hash the exact description, validate extractor output, and assign `success`, `no_skills`, `skipped`, or `failed`. | None |
| `src/jobs-v1.mjs` | Validate, filter, and stably order the JobsV1 manifest. | None |
| `src/evaluate.mjs` | Reproduce micro TP, FP, FN, precision, recall, F1, failure counts, and coverage against separate gold labels. | None |
| `src/postgres.mjs` | Read JobsV1 rows and atomically persist extraction outcomes and items. | PostgreSQL via pinned `pg` driver |
| `src/cli.mjs` | Expose taxonomy check, offline run, migration, and bounded database run commands. | PostgreSQL only for DB commands |
| `sql/0001_skill_extractions.sql` | Create run, extraction, and item tables with constraints and indexes. | PostgreSQL with `pgcrypto` |
| `sql/active_results.sql` | Return active results for the current description hash and requested versions. | PostgreSQL with `pgcrypto` |
| `docs/active-result-contract.md` | Define exact hash semantics, configured-version filtering, audit retention, and API reconciliation fields. | None |
| `fixtures/jobs_v1.json` | Small JobsV1 input mapped from the attached snapshot for secret-free baseline runs. | None |
| `test/` | Unit tests for taxonomy, matching, evidence, status transitions, and batch selection. | Node built-in test runner |
| `evaluation/` | Labeling guide, 30-job reviewer sheet, and gold-label template. | None |
| `experiments/d08-comparison.md` | Record the additional-method comparison status and reproducible baseline command. | None |

The baseline extractor is local and deterministic. The only runtime package is the PostgreSQL driver, imported only by DB commands. The snapshot-derived fixture is local working data; retain its internal-only handling described in its source manifest.
