import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { processJob, summarizeRun, sha256Description } from './pipeline.mjs';

const moduleDir = dirname(fileURLToPath(import.meta.url));
const safeIdentifier = (value) => {
  const parts = value.split('.');
  if (parts.some((part) => !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(part))) {
    throw new Error('Source table must be a plain or schema-qualified SQL identifier.');
  }
  return parts.map((part) => `"${part}"`).join('.');
};

export async function createPool(connectionString) {
  if (!connectionString) throw new Error('DATABASE_URL is required for PostgreSQL commands.');
  const { Pool } = (await import('pg')).default;
  return new Pool({ connectionString, max: 4, application_name: 'llm-pipeline-baseline' });
}

export async function applyMigration(pool) {
  const sql = await readFile(join(moduleDir, '..', 'sql', '0001_skill_extractions.sql'), 'utf8');
  await pool.query(sql);
}

export async function listEligibleJobs(pool, { sourceTable = 'jobs_v1', limit = null, jobId = null } = {}) {
  const table = safeIdentifier(sourceTable);
  const where = jobId === null ? '' : ' WHERE job_id::text = $1';
  const countParams = jobId === null ? [] : [String(jobId)];
  const countResult = await pool.query(`SELECT count(*)::integer AS count FROM ${table}${where}`, countParams);
  const values = [...countParams];
  let limitSql = '';
  if (limit !== null) {
    values.push(limit);
    limitSql = ` LIMIT $${values.length}`;
  }
  const result = await pool.query(
    `SELECT job_id::text AS job_id, title::text AS title, description::text AS description FROM ${table}${where} ORDER BY job_id${limitSql}`,
    values,
  );
  return { candidateCount: countResult.rows[0].count, jobs: result.rows };
}

const keyLock = async (client, jobId, descriptionHash, extractorVersion, taxonomyVersion) => {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [jobId, `${descriptionHash}:${extractorVersion}:${taxonomyVersion}`]);
};

export async function persistOrReuse(client, job, { taxonomy, extractor, runId }) {
  await client.query('BEGIN');
  try {
    const jobId = String(job.job_id);
    const descriptionHash = sha256Description(job.description);
    await keyLock(client, jobId, descriptionHash, extractor.version, taxonomy.version);
    const existing = await client.query(
      `SELECT extraction_id, status, error_code FROM job_skill_extractions
       WHERE job_id = $1 AND description_hash = $2 AND extractor_version = $3 AND taxonomy_version = $4
       FOR UPDATE`,
      [jobId, descriptionHash, extractor.version, taxonomy.version],
    );
    const row = existing.rows[0];
    if (row && row.status !== 'failed') {
      await client.query('COMMIT');
      return { already_complete: true, status: row.status, error_code: row.error_code, items: [] };
    }

    const computed = processJob(job, { taxonomy, extractor });
    let extractionId;
    if (row) {
      extractionId = row.extraction_id;
      await client.query('DELETE FROM job_skill_items WHERE extraction_id = $1', [extractionId]);
      await client.query(
        `UPDATE job_skill_extractions
         SET title_snapshot = $2, status = $3, error_code = $4, run_id = $5, updated_at = now()
         WHERE extraction_id = $1`,
        [extractionId, computed.title, computed.status, computed.error_code, runId],
      );
    } else {
      const inserted = await client.query(
        `INSERT INTO job_skill_extractions
           (job_id, description_hash, extractor_version, taxonomy_version, title_snapshot, status, error_code, run_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING extraction_id`,
        [jobId, descriptionHash, extractor.version, taxonomy.version, computed.title, computed.status, computed.error_code, runId],
      );
      extractionId = inserted.rows[0].extraction_id;
    }
    for (const item of computed.items) {
      await client.query(
        `INSERT INTO job_skill_items (extraction_id, skill_id, alias, evidence_quote, evidence_start, evidence_end)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [extractionId, item.skill_id, item.alias, item.quote, item.start, item.end],
      );
    }
    await client.query('COMMIT');
    return { already_complete: false, ...computed };
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* Preserve the original write failure. */ }
    throw error;
  }
}

export async function runDatabaseBatch(pool, {
  taxonomy,
  extractor,
  sourceTable = 'jobs_v1',
  limit = null,
  jobId = null,
  runId = randomUUID(),
} = {}) {
  const startedAt = Date.now();
  const { candidateCount, jobs } = await listEligibleJobs(pool, { sourceTable, limit, jobId });
  await pool.query(
    `INSERT INTO skill_extraction_runs (run_id, source_table, extractor_version, taxonomy_version, candidate_count, selected_count)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [runId, sourceTable, extractor.version, taxonomy.version, candidateCount, jobs.length],
  );
  const counts = { success: 0, no_skills: 0, skipped: 0, failed: 0, already_complete: 0 };
  let processedCount = 0;
  try {
    for (const job of jobs) {
      const client = await pool.connect();
      try {
        const persisted = await persistOrReuse(client, job, { taxonomy, extractor, runId });
        if (persisted.already_complete) counts.already_complete += 1;
        else {
          counts[persisted.status] += 1;
          processedCount += 1;
        }
      } finally {
        client.release();
      }
    }
    const durationMs = Date.now() - startedAt;
    const report = {
      ...summarizeRun(jobs.map(() => ({ status: 'success' })), { runId, candidateCount, durationMs }),
      selected_count: jobs.length,
      processed_count: processedCount,
      skipped_count: counts.skipped + counts.already_complete,
      counts,
      extractor_version: extractor.version,
      taxonomy_version: taxonomy.version,
      source_table: sourceTable,
    };
    await pool.query(
      `UPDATE skill_extraction_runs SET finished_at = now(), duration_ms = $2,
         processed_count = $3, skipped_count = $4, success_count = $5, no_skills_count = $6,
         failed_count = $7, already_complete_count = $8
       WHERE run_id = $1`,
      [runId, durationMs, processedCount, report.skipped_count, counts.success, counts.no_skills, counts.failed, counts.already_complete],
    );
    return report;
  } catch (error) {
    await pool.query(
      `UPDATE skill_extraction_runs SET finished_at = now(), duration_ms = $2, error_code = 'DATABASE_WRITE_ERROR'
       WHERE run_id = $1`,
      [runId, Date.now() - startedAt],
    );
    throw error;
  }
}

export async function readActiveResultsSql() {
  return readFile(join(moduleDir, '..', 'sql', 'active_results.sql'), 'utf8');
}
