import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { validateExtractorOutput } from './matcher.mjs';

export const sha256Description = (description) => createHash('sha256')
  .update(typeof description === 'string' ? description : '', 'utf8')
  .digest('hex');

export function processJob(job, { taxonomy, extractor }) {
  const started = performance.now();
  const jobId = job && (typeof job.job_id === 'string' || typeof job.job_id === 'number') ? String(job.job_id) : null;
  const description = typeof job?.description === 'string' ? job.description : null;
  const base = {
    job_id: jobId,
    title: typeof job?.title === 'string' ? job.title : null,
    description_hash: sha256Description(description),
    extractor_version: extractor.version,
    taxonomy_version: taxonomy.version,
  };
  const finish = (status, items = [], errorCode = null) => ({
    ...base,
    status,
    error_code: errorCode,
    items,
    duration_ms: Math.max(0, Math.round(performance.now() - started)),
  });

  if (!jobId || jobId.trim() === '') return finish('skipped', [], 'MISSING_JOB_ID');
  if (description === null || description.trim() === '') return finish('skipped', [], 'EMPTY_DESCRIPTION');

  try {
    const raw = extractor.extract(description, taxonomy, job);
    let items;
    try {
      items = validateExtractorOutput(raw, description, taxonomy);
    } catch {
      return finish('failed', [], 'INVALID_OUTPUT');
    }
    return items.length ? finish('success', items) : finish('no_skills');
  } catch {
    return finish('failed', [], 'EXTRACTOR_EXCEPTION');
  }
}

export function summarizeRun(results, { candidateCount = results.length, runId = randomUUID(), durationMs = null } = {}) {
  const counts = { success: 0, no_skills: 0, skipped: 0, failed: 0 };
  for (const result of results) counts[result.status] += 1;
  return {
    run_id: runId,
    candidate_count: candidateCount,
    selected_count: results.length,
    processed_count: results.filter((r) => r.status !== 'skipped').length,
    skipped_count: counts.skipped,
    counts,
    duration_ms: durationMs,
  };
}
