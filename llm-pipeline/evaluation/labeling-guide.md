# Holdout labeling guide

Freeze at least 30 private holdout descriptions across roles, countries and sources. Keep the development and comparison sample outside the holdout. Keep the finalized gold labels in a file separate from predictions. Label only literal skills supported by the description field; the title may help identify the posting but is not evidence. Use canonical `skill_id` values from `taxonomy/skills.v2.json` and deduplicate each job's IDs.

## What counts as a gold skill

- Include a skill when the description states it as a required or preferred qualification, or as a concrete responsibility the hire is expected to perform.
- Exclude negated requirements such as “Python experience is not required” and prohibitions such as “do not use Java.” A literal mention alone does not make a positive gold skill.
- Exclude boilerplate that names no concrete skill, such as generic equal-opportunity, benefits, application-process, or company-culture text.
- Exclude skill mentions that do not describe a requirement or responsibility for this job, including unrelated company background, products, customer examples, or copied footer text.
- When a description says a skill is a plus/preferred, include it as a skill. The evaluation measures skill presence, not whether it is mandatory or preferred.
- If the wording is ambiguous, record the disagreement in the review sheet and resolve it before writing adjudicated labels.

Have the first reviewer label the full set and the second reviewer independently label the selected subset. Keep predictions unavailable to both reviewers until the labels are frozen. Record the adjudicated IDs in `gold.labels.json` using this shape:

```json
{
  "schema": "SkillsGoldV1",
  "taxonomy_version": "gp2-skills-v2",
  "jobs": [
    { "job_id": "j_example", "skill_ids": ["javascript", "sql"] }
  ]
}
```

Prepare the review with an approved normalized export and a JSON array of selected job IDs. Use the development manifest to detect reused IDs or exact descriptions. The command writes the immutable JobsV1 input and an editable review sheet with source, country, role and exact hash.

```powershell
node src/cli.mjs prepare-review --source=private/jobs_clean.json --ids=private/holdout.ids.json --development-manifest=private/snapshot-manifest.json --snapshot=approved-export --jobs-out=private/holdout.jobs.json --review-out=private/holdout.review.json
```

Set the reviewer identifiers and `second_reviewer_job_ids` in the review sheet. Record both reviewers' observations in their respective fields, plus the adjudicated IDs for every job and a rationale when a decision differs. A reviewed job with no applicable skill uses an empty array. An unreviewed job keeps `null`.

```powershell
node src/cli.mjs finalize-review --input=private/holdout.jobs.json --review=private/holdout.review.json --output=private/gold.labels.json
```

Run predictions and evaluation together from `llm-pipeline/`. The command writes a separate predictions file and prints TP, FP, FN, micro metrics, coverage, and failure counts:

```powershell
node src/cli.mjs evaluate-holdout --input=private/holdout.jobs.json --gold=private/gold.labels.json --predictions-out=private/holdout.predictions.json --run-id=holdout-baseline-1
```

The evaluator deduplicates predictions per job, counts a failed or skipped job as an empty prediction set, and reports raw TP, FP, FN counts, denominator counts, micro precision, recall, F1, failed count, skipped count, sample size, and coverage. The formulas are `precision = TP / (TP + FP)`, `recall = TP / (TP + FN)`, and `F1 = 2 × precision × recall / (precision + recall)`. If `TP + FP = 0`, precision is `0`; if `TP + FN = 0`, recall is `0`; if `precision + recall = 0`, F1 is `0`. Coverage is `(sample size - failed - skipped) / sample size`. Every report includes the prediction extractor and taxonomy versions.

Include each frozen description_hash in its gold row so the evaluator rejects changed text. The report includes false-positive and missed skill IDs per job. Use a new predictions output path each time to preserve earlier runs.
