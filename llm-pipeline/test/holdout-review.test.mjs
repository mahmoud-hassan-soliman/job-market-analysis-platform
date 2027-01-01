import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareReview, finalizeReview } from '../src/holdout-review.mjs';
import { exportFixture } from '../src/export-fixture.mjs';
import { validateTaxonomy } from '../src/taxonomy.mjs';

const taxonomy = validateTaxonomy({ version: 'review-v1', skills: [{ skill_id: 'python', name: 'Python' }] });
const rows = Array.from({ length: 31 }, (_, i) => ({
  job_id: 'review-' + i,
  title: 'Example role',
  description: 'Synthetic description ' + i,
  is_tech: 'tech',
  is_valid_for_analysis: true,
  role: i % 2 ? 'software' : 'data',
  country: i % 2 ? 'EG' : 'SA',
  source: i % 2 ? 'bayt' : 'linkedin',
}));
const developmentManifest = exportFixture(rows.slice(0, 1)).manifest;
const ids = rows.slice(1).map(row => row.job_id);

test('freezes a diverse holdout and rejects overlap by both ID and description hash', () => {
  const { fixture, review } = prepareReview(rows, ids, developmentManifest, taxonomy, 'demo');
  assert.equal(review.jobs.length, 30);
  assert.equal(fixture.jobs.length, 30);
  assert.equal(review.jobs[0].reviewer_1_skill_ids, null);
  assert.throws(() => prepareReview(rows, ['review-0', ...ids.slice(1)], developmentManifest, taxonomy, 'demo'), /overlaps development/u);
  const duplicateText = rows.map(row => row.job_id === 'review-1' ? { ...row, description: rows[0].description } : row);
  assert.throws(() => prepareReview(duplicateText, ids, developmentManifest, taxonomy, 'demo'), /overlaps development/u);
});

test('finalizes gold only after a recorded independent subset review and adjudication', () => {
  const { fixture, review } = prepareReview(rows, ids, developmentManifest, taxonomy, 'demo');
  assert.throws(() => finalizeReview(review, fixture.jobs, taxonomy), /two distinct/u);
  review.reviewer_1 = 'reviewer A';
  review.reviewer_2 = 'reviewer B';
  assert.throws(() => finalizeReview(review, fixture.jobs, taxonomy), /nonempty subset/u);
  review.second_reviewer_job_ids = [review.jobs[0].job_id];
  for (const job of review.jobs) {
    job.reviewer_1_skill_ids = [];
    job.adjudicated_skill_ids = [];
  }
  review.jobs[0].reviewer_2_skill_ids = ['python'];
  assert.throws(() => finalizeReview(review, fixture.jobs, taxonomy), /adjudication rationale/u);
  review.jobs[0].disagreement_resolution = 'Python is absent from the synthetic description.';
  const gold = finalizeReview(review, fixture.jobs, taxonomy);
  assert.equal(gold.jobs.length, 30);
  assert.equal(gold.jobs[0].description_hash, review.jobs[0].description_hash);
  fixture.jobs[0].description += ' revised';
  assert.throws(() => finalizeReview(review, fixture.jobs, taxonomy), /changed frozen description/u);
});
