import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePredictions } from '../src/evaluate.mjs';

test('reports deduplicated micro counts and coverage with failed jobs empty', () => {
  const report = evaluatePredictions({
    schema: 'SkillsGoldV1',
    taxonomy_version: 'v1',
    jobs: [
      { job_id: 'a', skill_ids: ['python', 'sql'] },
      { job_id: 'b', skill_ids: [] },
    ],
  }, {
    input_sample: 'fixture-1',
    extractor_version: 'baseline-1',
    taxonomy_version: 'v1',
    results: [
      { job_id: 'a', status: 'success', items: [{ skill_id: 'python' }, { skill_id: 'python' }, { skill_id: 'javascript' }] },
      { job_id: 'b', status: 'failed', items: [] },
    ],
  });
  assert.equal(report.tp, 1);
  assert.equal(report.fp, 1);
  assert.equal(report.fn, 1);
  assert.equal(report.failed_count, 1);
  assert.equal(report.coverage, 0.5);
  assert.equal(report.micro_f1, 0.5);
  assert.equal(report.precision_denominator, 2);
  assert.equal(report.recall_denominator, 2);
  assert.match(report.zero_denominator_convention, /Report 0/u);
});

test('publishes zero for each metric with a zero denominator', () => {
  const report = evaluatePredictions({ schema: 'SkillsGoldV1', taxonomy_version: 'v1', jobs: [
    { job_id: 'a', skill_ids: [] },
  ] }, {
    extractor_version: 'baseline-1',
    taxonomy_version: 'v1',
    results: [{ job_id: 'a', status: 'no_skills', items: [] }],
  });
  assert.equal(report.tp, 0);
  assert.equal(report.fp, 0);
  assert.equal(report.fn, 0);
  assert.equal(report.precision_denominator, 0);
  assert.equal(report.recall_denominator, 0);
  assert.equal(report.micro_precision, 0);
  assert.equal(report.micro_recall, 0);
  assert.equal(report.micro_f1, 0);
});

test('rejects an unlabeled or version-mismatched holdout', () => {
  const predictions = { taxonomy_version: 'v1', extractor_version: 'baseline-1', results: [] };
  assert.throws(() => evaluatePredictions({ schema: 'SkillsGoldV1', taxonomy_version: 'v1', jobs: [{ job_id: 'a', skill_ids: null }] }, predictions), /labeled skill_ids/u);
  assert.throws(() => evaluatePredictions({ schema: 'SkillsGoldV1', taxonomy_version: 'v2', jobs: [] }, predictions), /different taxonomy versions/u);
});

test('checks frozen description hashes and reports job-level score differences', () => {
  const hash = 'a'.repeat(64);
  const gold = {
    schema: 'SkillsGoldV1',
    taxonomy_version: 'test',
    jobs: [{ job_id: 'a', description_hash: hash, skill_ids: ['python', 'sql'] }],
  };
  const predictions = {
    taxonomy_version: 'test',
    results: [{ job_id: 'a', description_hash: hash, status: 'success', items: [{ skill_id: 'python' }, { skill_id: 'javascript' }] }],
  };
  assert.deepEqual(evaluatePredictions(gold, predictions).differences, [
    { job_id: 'a', false_positive_skill_ids: ['javascript'], missed_skill_ids: ['sql'] },
  ]);
  predictions.results[0].description_hash = 'b'.repeat(64);
  assert.throws(() => evaluatePredictions(gold, predictions), /different description hashes/u);
});
