# D08 additional-method comparison

## Status

The comparison is **not run**. This environment has no detected local inference runtime (`ollama`, `llama-cli`, or `llama-server`) and no configured local model. No approved provider budget was supplied, so no hosted provider was called. The D07 human gold labels and second-review subset are also pending, so an independent F1 comparison cannot be reported yet.

The demo remains on the provider-independent baseline.

## Baseline recorded

- Extractor: `baseline-lexical-1.0.0`
- Taxonomy: `gp2-skills-v1`
- Node: `22.12.0`
- Input: `fixtures/jobs_v1.json`, snapshot `2026-12-22`, 30 descriptions
- Observed run: 11 `success`, 19 `no_skills`, 0 `skipped`, 0 `failed`; one local run reported 56 ms. This is a single run duration, not a benchmark.
- F1 and coverage: not reported because the holdout does not yet have adjudicated human labels.

Reproduce the required demo baseline from the project directory:

```powershell
npm ci
npm test
npm run run:offline
```

## Comparison protocol when a local model and gold labels are available

Record the runtime version and exact model tag or checksum. Keep the same input file, `gp2-skills-v1` taxonomy, held-out IDs, and `validateExtractorOutput()` evidence gate. Give the alternative extractor its own version string, then save its predictions to a separate file and use `evaluate-holdout` against the same adjudicated gold file. Report micro F1, coverage, failed/skipped counts, wall time, and any provider cost. Do not tune against the holdout.

No alternative version, command, score, or cost is claimed until such a model is available and the experiment is run.
