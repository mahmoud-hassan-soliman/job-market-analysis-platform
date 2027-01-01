import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createDeterministicExtractor } from '../src/matcher.mjs';
import { processJob, sha256Description, summarizeRun } from '../src/pipeline.mjs';
import { validateTaxonomy } from '../src/taxonomy.mjs';

const taxonomy = validateTaxonomy({ version: 'test-v1', skills: [{ skill_id: 'python', name: 'Python' }] });
const extractor = createDeterministicExtractor('test-extractor-v1');

test('distinguishes skipped, no_skills, success, and failed outcomes', () => {
  const cases = [
    [{ job_id: '1', description: null }, 'skipped'],
    [{ job_id: '2', description: 'Coordinate project plans.' }, 'no_skills'],
    [{ job_id: '3', description: 'Use Python.' }, 'success'],
    [{ job_id: '4', description: 'Use Python.' }, 'failed'],
  ];
  const actual = cases.map(([job], index) => processJob(job, {
    taxonomy,
    extractor: index === 3 ? { version: 'broken-v1', extract: () => ({ skill_id: 'python' }) } : extractor,
  }).status);
  assert.deepEqual(actual, cases.map(([, expected]) => expected));
});

test('extractor exceptions and invalid evidence fail explicitly', () => {
  const exception = processJob({ job_id: '1', description: 'Python' }, {
    taxonomy,
    extractor: { version: 'throw-v1', extract() { throw new Error('private details stay out'); } },
  });
  assert.equal(exception.status, 'failed');
  assert.equal(exception.error_code, 'EXTRACTOR_EXCEPTION');
  const invalid = processJob({ job_id: '2', description: 'Python' }, {
    taxonomy,
    extractor: { version: 'invalid-v1', extract: () => [{ skill_id: 'python', alias: 'Python', start: 1, end: 6, quote: 'Python' }] },
  });
  assert.equal(invalid.status, 'failed');
  assert.equal(invalid.error_code, 'INVALID_OUTPUT');
  assert.deepEqual(invalid.items, []);
});

test('records run ID, duration, and outcome counts', () => {
  const results = [
    { status: 'success' },
    { status: 'no_skills' },
    { status: 'skipped' },
    { status: 'failed', error_code: 'INVALID_OUTPUT' },
  ];
  const summary = summarizeRun(results, { candidateCount: 4, runId: 'run-d03', durationMs: 12 });
  assert.equal(summary.run_id, 'run-d03');
  assert.equal(summary.duration_ms, 12);
  assert.deepEqual(summary.counts, { success: 1, no_skills: 1, skipped: 1, failed: 1 });
  assert.equal(summary.skipped_count, 1);
  assert.equal(summary.processed_count, 3);
});

test('hashes null and empty descriptions identically', () => {
  assert.equal(sha256Description(null), sha256Description(''));
});

test('hashes the exact description bytes without trimming or normalization', () => {
  const description = '  Python\r\nCafe\u0301  ';
  assert.equal(sha256Description(description), createHash('sha256').update(description, 'utf8').digest('hex'));
});

test('does not use a matching title as evidence', () => {
  const result = processJob({ job_id: '1', title: 'Python Engineer', description: 'Coordinate delivery.' }, { taxonomy, extractor });
  assert.equal(result.status, 'no_skills');
  assert.deepEqual(result.items, []);
});
