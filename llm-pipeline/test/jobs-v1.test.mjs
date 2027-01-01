import test from 'node:test';
import assert from 'node:assert/strict';
import { selectJobs, validateJobsV1 } from '../src/jobs-v1.mjs';
import { processJob, summarizeRun } from '../src/pipeline.mjs';
import { createDeterministicExtractor } from '../src/matcher.mjs';
import { validateTaxonomy } from '../src/taxonomy.mjs';

test('validates JobsV1 and selects in stable job_id order before limiting', () => {
  const input = validateJobsV1({ schema: 'JobsV1', jobs: [
    { job_id: 'b', title: 'B', description: 'B' },
    { job_id: 'a', title: 'A', description: 'A' },
  ] });
  const selection = selectJobs(input, { limit: 1 });
  assert.equal(selection.candidateCount, 2);
  assert.deepEqual(selection.jobs.map((job) => job.job_id), ['a']);
});

test('supports one manifest job by ID', () => {
  const jobs = [{ job_id: 'x' }, { job_id: 'y' }];
  assert.deepEqual(selectJobs(jobs, { jobId: 'y' }).jobs.map((job) => job.job_id), ['y']);
});

test('limited offline run reports candidate, processed, and skipped rows', () => {
  const taxonomy = validateTaxonomy({ version: 'test-v1', skills: [{ skill_id: 'python', name: 'Python' }] });
  const extractor = createDeterministicExtractor('test-extractor-v1');
  const jobs = validateJobsV1({ schema: 'JobsV1', jobs: [
    { job_id: 'c', title: 'C', description: 'Python' },
    { job_id: 'a', title: 'A', description: null },
    { job_id: 'b', title: 'B', description: 'No listed skill.' },
  ] });
  const selected = selectJobs(jobs, { limit: 2 });
  const results = selected.jobs.map((job) => processJob(job, { taxonomy, extractor }));
  const report = summarizeRun(results, { candidateCount: selected.candidateCount, runId: 'limited-run', durationMs: 7 });
  assert.equal(report.candidate_count, 3);
  assert.equal(report.selected_count, 2);
  assert.equal(report.processed_count, 1);
  assert.equal(report.skipped_count, 1);
});
