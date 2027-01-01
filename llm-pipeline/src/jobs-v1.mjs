import { readFile } from 'node:fs/promises';

const compareJobId = (a, b) => {
  const left = String(a.job_id ?? '');
  const right = String(b.job_id ?? '');
  return left < right ? -1 : left > right ? 1 : 0;
};

export function validateJobsV1(input) {
  if (!input || input.schema !== 'JobsV1' || !Array.isArray(input.jobs)) {
    throw new Error('Input must be a JobsV1 object with a jobs array.');
  }
  return [...input.jobs].sort(compareJobId);
}

export async function loadJobsV1(path) {
  return validateJobsV1(JSON.parse(await readFile(path, 'utf8')));
}

export function selectJobs(jobs, { limit = null, jobId = null } = {}) {
  let selected = [...jobs].sort(compareJobId);
  if (jobId !== null) selected = selected.filter((job) => String(job.job_id) === String(jobId));
  const candidateCount = selected.length;
  if (limit !== null) selected = selected.slice(0, limit);
  return { candidateCount, jobs: selected };
}
