import { exportFixture } from './export-fixture.mjs';
import { sha256Description } from './pipeline.mjs';

const minimumSize = 30;
const nonblank = value => typeof value === 'string' && value.trim() !== '';

export function prepareReview(rows, ids, developmentManifest, taxonomy, snapshotId) {
  if (!nonblank(snapshotId)) throw new Error('Give the holdout export a snapshot ID.');
  if (!Array.isArray(ids) || ids.length < minimumSize) throw new Error('Select at least 30 holdout IDs.');
  if (developmentManifest?.schema !== 'JobsSnapshotManifestV1' || !developmentManifest.jobs?.length) {
    throw new Error('Provide the development hash manifest to check for overlap.');
  }
  const { fixture, manifest } = exportFixture(rows, ids);
  const byId = new Map(rows.map(row => [String(row.job_id), row]));
  const developmentIds = new Set(developmentManifest.jobs.map(row => row.job_id));
  const developmentHashes = new Set(developmentManifest.jobs.map(row => row.description_hash));
  const chosenHashes = new Set();
  const jobs = manifest.jobs.map(job => {
    const { source, country, role } = byId.get(job.job_id);
    if (developmentIds.has(job.job_id) || developmentHashes.has(job.description_hash)) {
      throw new Error('Holdout overlaps development data: ' + job.job_id);
    }
    if (chosenHashes.has(job.description_hash)) throw new Error('Duplicate holdout description: ' + job.job_id);
    chosenHashes.add(job.description_hash);
    if (!nonblank(byId.get(job.job_id).description) || ![source, country, role].every(nonblank)) {
      throw new Error('Holdout rows need a description, source, country, and role: ' + job.job_id);
    }
    return {
      ...job, source, country, role,
      reviewer_1_skill_ids: null,
      reviewer_2_skill_ids: null,
      adjudicated_skill_ids: null,
      disagreement_resolution: null,
    };
  });
  for (const field of ['role', 'source', 'country']) {
    if (new Set(jobs.map(job => job[field])).size < 2) throw new Error('Select multiple values for holdout ' + field + '.');
  }
  const review = {
    schema: 'HoldoutReviewV1',
    snapshot_id: snapshotId,
    taxonomy_version: taxonomy.version,
    reviewer_1: null,
    reviewer_2: null,
    second_reviewer_job_ids: [],
    jobs,
  };
  return { fixture, review };
}

export function finalizeReview(review, fixtureJobs, taxonomy) {
  if (review?.schema !== 'HoldoutReviewV1' || !nonblank(review.snapshot_id)
      || review.taxonomy_version !== taxonomy.version || !Array.isArray(review.jobs)
      || review.jobs.length < minimumSize) {
    throw new Error('Expected a frozen HoldoutReviewV1 of at least 30 jobs with the selected taxonomy.');
  }
  if (![review.reviewer_1, review.reviewer_2].every(nonblank)
      || review.reviewer_1.trim().toLowerCase() === review.reviewer_2.trim().toLowerCase()) {
    throw new Error('Record two distinct reviewer names or identifiers.');
  }
  const subset = new Set(review.second_reviewer_job_ids);
  if (!Array.isArray(review.second_reviewer_job_ids) || !subset.size || subset.size !== review.second_reviewer_job_ids.length) {
    throw new Error('Record a nonempty subset of unique second-review job IDs.');
  }
  const byId = new Map(fixtureJobs.map(job => [job.job_id, job]));
  if (byId.size !== fixtureJobs.length || byId.size !== review.jobs.length) {
    throw new Error('The review and input fixture must contain the same unique job IDs.');
  }
  const catalog = new Set(taxonomy.skills.map(skill => skill.skill_id));
  const seen = new Set();
  const skillIds = (ids, label, jobId) => {
    if (!Array.isArray(ids) || ids.some(id => !catalog.has(id))) {
      throw new Error('Expected valid ' + label + ' labels for ' + jobId);
    }
    return [...new Set(ids)].sort();
  };
  const jobs = review.jobs.map(job => {
    const frozen = byId.get(job.job_id);
    if (!frozen || seen.has(job.job_id) || sha256Description(frozen.description) !== job.description_hash) {
      throw new Error('Missing, repeated or changed frozen description for ' + job.job_id);
    }
    seen.add(job.job_id);
    const first = skillIds(job.reviewer_1_skill_ids, 'first reviewer', job.job_id);
    const adjudicated = skillIds(job.adjudicated_skill_ids, 'adjudicated', job.job_id);
    const second = subset.has(job.job_id)
      ? skillIds(job.reviewer_2_skill_ids, 'second reviewer', job.job_id)
      : first;
    if ((first.join(',') !== second.join(',') || first.join(',') !== adjudicated.join(','))
        && !nonblank(job.disagreement_resolution)) {
      throw new Error('Record the adjudication rationale for ' + job.job_id);
    }
    return { job_id: job.job_id, description_hash: job.description_hash, skill_ids: adjudicated };
  });
  if ([...subset].some(id => !seen.has(id))) throw new Error('Second-review IDs must belong to the held-out input.');
  return { schema: 'SkillsGoldV1', snapshot_id: review.snapshot_id, taxonomy_version: taxonomy.version, jobs };
}
