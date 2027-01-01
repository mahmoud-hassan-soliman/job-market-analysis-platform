import { isDeepStrictEqual } from 'node:util';
import { readActiveResultsSql } from './postgres.mjs';
import { taxonomySkillMap } from './taxonomy.mjs';

export function toEnrichment(row, taxonomy) {
  if (row.taxonomy_version !== taxonomy.version) throw new Error('SQL and API taxonomy versions differ.');
  const names = taxonomySkillMap(taxonomy);
  return {
    job_id: row.job_id,
    description_hash: row.description_hash,
    extractor_version: row.extractor_version,
    taxonomy_version: row.taxonomy_version,
    status: row.status,
    error_code: row.error_code,
    items: row.items.map(item => {
      const skill = names.get(item.skill_id);
      if (!skill) throw new Error('Unknown active skill ID: ' + item.skill_id);
      return {
        skill_id: item.skill_id,
        skill_name: skill.name,
        evidence_text: item.quote,
        start: item.start,
        end: item.end,
      };
    }),
  };
}

export function reconcileEnrichment(expected, actual) {
  if (!Array.isArray(actual?.items)) throw new Error('API response must include an items array.');
  const fields = Object.keys(expected).filter(field => field !== 'items');
  const differences = fields.filter(field => !isDeepStrictEqual(expected[field], actual[field]));
  const fieldsForItem = ['skill_id', 'skill_name', 'evidence_text', 'start', 'end'];
  const itemValues = items => items
    .map(item => fieldsForItem.map(field => item?.[field]))
    .sort(([left], [right]) => String(left).localeCompare(String(right)));
  if (!isDeepStrictEqual(itemValues(actual.items), itemValues(expected.items))) differences.push('items');
  return { match: differences.length === 0, differing_fields: differences };
}

async function activeSubquery() {
  return (await readActiveResultsSql()).trimEnd().replace(/;$/u, '');
}

export async function readEnrichment(pool, jobId, taxonomy, extractorVersion) {
  const sql = await activeSubquery();
  const result = await pool.query(
    `SELECT * FROM (${sql}) AS active WHERE job_id = $3`,
    [extractorVersion, taxonomy.version, jobId],
  );
  if (result.rows.length !== 1) throw new Error('Expected one eligible job for ID: ' + jobId);
  return toEnrichment(result.rows[0], taxonomy);
}

export async function verifyStoredSnapshot(pool, manifest, taxonomy, extractorVersion) {
  if (manifest?.schema !== 'JobsSnapshotManifestV1' || manifest.hash !== 'sha256-utf8-null-as-empty'
      || !Array.isArray(manifest.jobs) || manifest.jobs.length === 0) {
    throw new Error('Expected a nonempty JobsSnapshotManifestV1 using exact UTF-8 SHA-256.');
  }
  const hashes = new Map();
  for (const job of manifest.jobs) {
    if (typeof job?.job_id !== 'string' || !job.job_id.trim() || hashes.has(job.job_id)
        || typeof job.description_hash !== 'string' || !/^[a-f0-9]{64}$/u.test(job.description_hash)) {
      throw new Error('Manifest entries require a unique nonblank job ID and a valid hash.');
    }
    hashes.set(job.job_id, job.description_hash);
  }
  const sql = await activeSubquery();
  const { rows } = await pool.query(
    `SELECT active.*, (
       SELECT count(*)::integer
       FROM jsonb_to_recordset(active.items) AS item(quote text, start integer, "end" integer)
       WHERE item."end" > char_length(job.description)
          OR substring(job.description FROM item.start + 1 FOR item."end" - item.start)
             IS DISTINCT FROM item.quote
     ) AS invalid_evidence
     FROM (${sql}) AS active
     JOIN public.jobs_v1 AS job ON job.job_id::text = active.job_id
     WHERE active.job_id = ANY($3::text[])`,
    [extractorVersion, taxonomy.version, [...hashes.keys()]],
  );
  const rowsById = new Map(rows.map(row => [row.job_id, row]));
  if (rowsById.size !== rows.length) throw new Error('Eligible view returned duplicate job IDs.');
  const failures = [];
  const counts = { success: 0, no_skills: 0, skipped: 0, failed: 0, pending: 0 };
  let checkedEvidence = 0;
  for (const [jobId, expectedHash] of hashes) {
    const row = rowsById.get(jobId);
    if (!row) {
      failures.push({ job_id: jobId, reason: 'missing_eligible_job' });
      continue;
    }
    counts[row.status] += 1;
    checkedEvidence += row.items.length;
    if (row.description_hash !== expectedHash) failures.push({ job_id: jobId, reason: 'description_hash_mismatch' });
    if (row.status === 'pending' || row.status === 'failed') {
      failures.push({ job_id: jobId, reason: row.status, error_code: row.error_code });
    }
    if ((row.status === 'success') !== (row.items.length > 0)) {
      failures.push({ job_id: jobId, reason: 'status_item_count_mismatch' });
    }
    if (row.invalid_evidence) {
      failures.push({ job_id: jobId, reason: 'invalid_evidence', count: row.invalid_evidence });
    }
    toEnrichment(row, taxonomy);
  }
  return {
    snapshot_id: manifest.snapshot_id ?? null,
    extractor_version: extractorVersion,
    taxonomy_version: taxonomy.version,
    manifest_jobs: hashes.size,
    jobs_found: rows.length,
    evidence_checked: checkedEvidence,
    counts,
    failures,
    verified: failures.length === 0,
  };
}
