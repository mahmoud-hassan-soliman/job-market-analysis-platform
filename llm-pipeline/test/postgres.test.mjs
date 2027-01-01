import test from 'node:test';
import assert from 'node:assert/strict';
import { listEligibleJobs, persistOrReuse } from '../src/postgres.mjs';
import { createDeterministicExtractor } from '../src/matcher.mjs';
import { validateTaxonomy } from '../src/taxonomy.mjs';

const taxonomy = validateTaxonomy({ version: 'test-v1', skills: [{ skill_id: 'python', name: 'Python' }] });
const extractor = createDeterministicExtractor('test-v1');
const job = { job_id: 'job-1', title: 'Python engineer', description: 'Use Python.' };

test('database batch selection orders by job_id and applies a bound limit', async () => {
  const calls = [];
  const pool = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT count(*)')) return { rows: [{ count: 3 }] };
      return { rows: [{ job_id: 'a', title: 'A', description: 'Python' }] };
    },
  };
  const selection = await listEligibleJobs(pool, { sourceTable: 'public.jobs_v1', limit: 1 });
  assert.equal(selection.candidateCount, 3);
  assert.equal(selection.jobs.length, 1);
  assert.match(calls[1].sql, /ORDER BY job_id LIMIT \$1/u);
  assert.deepEqual(calls[1].values, [1]);
});

test('database single-job input binds the requested job ID', async () => {
  const calls = [];
  const pool = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT count(*)')) return { rows: [{ count: 1 }] };
      return { rows: [{ job_id: 'job-7', title: 'Python', description: 'Python' }] };
    },
  };
  const selection = await listEligibleJobs(pool, { sourceTable: 'public.jobs_v1', jobId: 'job-7' });
  assert.equal(selection.jobs[0].job_id, 'job-7');
  assert.deepEqual(calls[0].values, ['job-7']);
  assert.deepEqual(calls[1].values, ['job-7']);
});

test('reuses terminal results for an identical key', async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql.trim().split(/\s+/u).slice(0, 3).join(' '));
      if (sql.includes('FROM job_skill_extractions')) return { rows: [{ extraction_id: 'existing', status: 'success', error_code: null }] };
      return { rows: [] };
    },
  };
  const result = await persistOrReuse(client, job, { taxonomy, extractor, runId: 'run-1' });
  assert.equal(result.already_complete, true);
  assert.equal(calls.at(-1), 'COMMIT');
  assert.equal(calls.some((call) => call.startsWith('INSERT INTO job_skill_items')), false);
});

test('treats success, no_skills, and an empty-input skipped result as terminal', async () => {
  for (const terminal of [
    { status: 'success', job: { ...job, description: 'Use Python.' } },
    { status: 'no_skills', job: { ...job, description: 'Coordinate delivery.' } },
    { status: 'skipped', job: { ...job, description: null } },
  ]) {
    const calls = [];
    const client = {
      async query(sql) {
        calls.push(sql);
        if (sql.includes('FROM job_skill_extractions')) return { rows: [{ extraction_id: 'existing', status: terminal.status, error_code: null }] };
        return { rows: [] };
      },
    };
    const result = await persistOrReuse(client, terminal.job, { taxonomy, extractor, runId: 'run-terminal' });
    assert.equal(result.already_complete, true);
    assert.equal(result.status, terminal.status);
    assert.equal(calls.some((sql) => sql.startsWith('INSERT INTO job_skill_items')), false);
  }
});

test('retries a failed key in place and writes the validated items atomically', async () => {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('FROM job_skill_extractions')) return { rows: [{ extraction_id: 'failed-extraction', status: 'failed', error_code: 'INVALID_OUTPUT' }] };
      return { rows: [] };
    },
  };
  const result = await persistOrReuse(client, job, { taxonomy, extractor, runId: 'retry-run' });
  assert.equal(result.already_complete, false);
  assert.equal(result.status, 'success');
  assert.ok(calls.some(({ sql }) => sql.startsWith('DELETE FROM job_skill_items')));
  const update = calls.find(({ sql }) => sql.startsWith('UPDATE job_skill_extractions'));
  assert.equal(update.values[2], 'success');
  assert.ok(calls.some(({ sql }) => sql.startsWith('INSERT INTO job_skill_items')));
  assert.equal(calls.at(-1).sql, 'COMMIT');
  assert.equal(calls.some(({ sql }) => sql.startsWith('INSERT INTO job_skill_extractions')), false);
});

test('a changed description creates an independent hash key and preserves its original evidence', async () => {
  const extractionInserts = [];
  let nextId = 0;
  const client = {
    async query(sql, values) {
      if (sql.includes('FROM job_skill_extractions')) return { rows: [] };
      if (sql.startsWith('INSERT INTO job_skill_extractions')) {
        extractionInserts.push(values);
        nextId += 1;
        return { rows: [{ extraction_id: `extraction-${nextId}` }] };
      }
      return { rows: [] };
    },
  };
  const first = await persistOrReuse(client, { ...job, description: 'Use Python.' }, { taxonomy, extractor, runId: 'run-old' });
  const updated = await persistOrReuse(client, { ...job, description: 'Use Python and Python.' }, { taxonomy, extractor, runId: 'run-new' });
  assert.equal(first.already_complete, false);
  assert.equal(updated.already_complete, false);
  assert.equal(extractionInserts.length, 2);
  assert.notEqual(extractionInserts[0][1], extractionInserts[1][1]);
  assert.equal(first.items[0].quote, 'Python');
  assert.equal(updated.items[0].quote, 'Python');
});

test('takes a transaction advisory lock before checking the unique result key', async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes('FROM job_skill_extractions')) return { rows: [{ extraction_id: 'existing', status: 'no_skills', error_code: null }] };
      return { rows: [] };
    },
  };
  await persistOrReuse(client, { ...job, description: 'Nothing listed.' }, { taxonomy, extractor, runId: 'lock-run' });
  const lockIndex = calls.findIndex((sql) => sql.includes('pg_advisory_xact_lock'));
  const lookupIndex = calls.findIndex((sql) => sql.includes('FROM job_skill_extractions'));
  assert.ok(lockIndex >= 0 && lockIndex < lookupIndex);
});

test('rolls back the extraction when an item write fails', async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql.trim().split(/\s+/u).slice(0, 3).join(' '));
      if (sql.includes('FROM job_skill_extractions')) return { rows: [] };
      if (sql.startsWith('INSERT INTO job_skill_extractions')) return { rows: [{ extraction_id: 'new-extraction' }] };
      if (sql.startsWith('INSERT INTO job_skill_items')) throw new Error('simulated item write failure');
      return { rows: [] };
    },
  };
  await assert.rejects(persistOrReuse(client, job, { taxonomy, extractor, runId: 'run-2' }), /simulated item write failure/u);
  assert.ok(calls.includes('ROLLBACK'));
  assert.equal(calls.includes('COMMIT'), false);
});
