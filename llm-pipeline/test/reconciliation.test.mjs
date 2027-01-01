import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileEnrichment, toEnrichment, verifyStoredSnapshot } from '../src/reconciliation.mjs';
import { validateTaxonomy } from '../src/taxonomy.mjs';

const taxonomy = validateTaxonomy({ version: 'reconcile-v1', skills: [{ skill_id: 'python', name: 'Python' }] });
const hash = 'a'.repeat(64);
const row = {
  job_id: 'job-1', description_hash: hash, status: 'success', error_code: null,
  taxonomy_version: taxonomy.version, extractor_version: 'e1',
  items: [{ skill_id: 'python', alias: 'Python', quote: 'PYTHON', start: 2, end: 8 }],
};

test('maps SQL evidence and flags changed API offsets and stale versions', () => {
  const expected = toEnrichment(row, taxonomy);
  assert.deepEqual(expected.items, [{ skill_id: 'python', skill_name: 'Python', evidence_text: 'PYTHON', start: 2, end: 8 }]);
  assert.deepEqual(reconcileEnrichment(expected, expected), { match: true, differing_fields: [] });
  assert.deepEqual(reconcileEnrichment(expected, {
    ...expected, extractor_version: 'stale', items: [{ ...expected.items[0], start: 3 }],
  }), { match: false, differing_fields: ['extractor_version', 'items'] });
});

test('verifies all frozen IDs and reports changed, pending, missing and corrupted DB results', async () => {
  const manifest = {
    schema: 'JobsSnapshotManifestV1', hash: 'sha256-utf8-null-as-empty',
    jobs: ['job-1', 'job-2', 'job-3'].map(job_id => ({ job_id, description_hash: hash })),
  };
  const pool = {
    async query(_sql, params) {
      assert.deepEqual(params, ['e1', taxonomy.version, ['job-1', 'job-2', 'job-3']]);
      return { rows: [{ ...row, invalid_evidence: 1 }, {
        ...row, job_id: 'job-2', status: 'pending', items: [], description_hash: 'b'.repeat(64),
      }] };
    },
  };
  const report = await verifyStoredSnapshot(pool, manifest, taxonomy, 'e1');
  assert.equal(report.evidence_checked, 1);
  assert.equal(report.manifest_jobs, 3);
  assert.equal(report.jobs_found, 2);
  assert.equal(report.verified, false);
  assert.deepEqual(report.failures.map(failure => failure.reason), [
    'invalid_evidence', 'description_hash_mismatch', 'pending', 'missing_eligible_job',
  ]);
});
