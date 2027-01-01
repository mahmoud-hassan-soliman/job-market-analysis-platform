# Active result and EnrichmentV1 contract

Use public.jobs_v1 for extraction and dashboard eligibility. The proposed view selects tech jobs that are valid for analysis. Apply it after the jobs migration. The shared schema owner should check job ID type, uniqueness and retention before validating the proposed foreign key.

SQL takes the extractor and taxonomy versions as parameters. Its left join keeps one row per eligible job. Only a stored extraction with the current hash and configured versions supplies items. Without a matching key the query returns pending and an empty item list. Historical rows remain available for audit. Count pending independently of no_skills.

Hash the exact UTF-8 description. SQL null hashes as an empty string. Preserve whitespace and line endings. Offsets are zero-based Unicode code points with an exclusive end. PostgreSQL can check the quote with `substring(description FROM evidence_start + 1 FOR evidence_end - evidence_start)`.

| SQL | EnrichmentV1 |
| --- | --- |
| job_id, description_hash, extractor_version, taxonomy_version, status, error_code | Same names |
| items[].skill_id | skill_id |
| Versioned taxonomy name for the returned skill ID | skill_name |
| items[].quote | evidence_text |
| items[].start, items[].end | start, end |

For the synthetic job with description “Python and SQL”, the expected API items are:

```json
[
  {"skill_id":"python","skill_name":"Python","evidence_text":"Python","start":0,"end":6},
  {"skill_id":"sql","skill_name":"SQL","evidence_text":"SQL","start":11,"end":14}
]
```

Compare an endpoint response against SQL on success and after changing the description. The changed description should return pending until extraction finishes. The eligible total should stay stable. Use the API deployment's actual configured versions.

Export a snapshot hash manifest and verify it against a populated PostgreSQL database. The command exits unsuccessfully on missing jobs, stale hashes, pending or failed results, or invalid evidence slices.

```powershell
node src/cli.mjs verify-db --manifest=private/snapshot-manifest.json
```

Print the expected response for one eligible job or compare a saved endpoint response against the current SQL row. Save the individual EnrichmentV1 object if the endpoint wraps it in an envelope. The command compares job ID, versions, hash, status, error, skill ID, name, evidence text and offsets, independent of item order.

```powershell
node src/cli.mjs read-enrichment --job-id=$jobId
node src/cli.mjs read-enrichment --job-id=$jobId --api-json=private/api-response.json
```

If the deployment uses a different configuration, pass its `--taxonomy` catalog and `--extractor-version` explicitly.
