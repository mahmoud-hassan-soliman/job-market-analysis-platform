import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sha256Description } from './pipeline.mjs';

// Input must be an authoritative export with explicit eligibility fields.
// No source-field reconstruction or text normalization is performed.
export function exportFixture(rows, ids = null) {
  if (ids !== null && (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length)) {
    throw new Error('Requested IDs must be an array of unique nonblank strings.');
  }
  if (!Array.isArray(rows)) throw new Error('Expected a JSON array of authoritative job rows.');
  const wanted = ids === null ? null : new Set(ids);
  const seen = new Set();
  const jobs = [];
  for (const row of rows) {
    if (!(typeof row?.job_id === 'string' && row.job_id.trim()) && !Number.isSafeInteger(row?.job_id)) {
      throw new Error('Missing or invalid job_id.');
    }
    const id = String(row.job_id);
    if (seen.has(id)) throw new Error(`Duplicate job_id: ${id}`);
    seen.add(id);
    if (wanted && !wanted.has(id)) continue;
    if (!('is_tech' in row) || !('is_valid_for_analysis' in row)) throw new Error(`Missing eligibility fields: ${id}`);
    if (row.is_tech !== 'tech' || row.is_valid_for_analysis !== true) continue;
    if (row.description !== null && typeof row.description !== 'string') throw new Error(`Invalid description: ${id}`);
    if (row.title != null && typeof row.title !== 'string') throw new Error('Invalid title for ' + id);
    jobs.push({ job_id: id, title: row.title ?? null, description: row.description });
  }
  jobs.sort((a, b) => a.job_id < b.job_id ? -1 : a.job_id > b.job_id ? 1 : 0);
  if (wanted && jobs.length !== wanted.size) throw new Error('Some requested IDs are missing or ineligible.');
  return {
    fixture: { schema: 'JobsV1', jobs },
    manifest: {
      schema: 'JobsSnapshotManifestV1',
      hash: 'sha256-utf8-null-as-empty',
      jobs: jobs.map(job => ({ job_id: job.job_id, description_hash: sha256Description(job.description) })),
    },
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output, manifest, idsFile, snapshot] = process.argv.slice(2);
  if (!input || !output || !manifest) throw new Error('Usage: node src/export-fixture.mjs authoritative.json jobs.json manifest.json [ids.json] [snapshot-id]');
  const paths = [input, output, manifest, ...(idsFile ? [idsFile] : [])].map(path => resolve(path));
  if (new Set(paths).size !== paths.length) throw new Error('Input, ID list, and outputs must use separate paths.');
  const rows = JSON.parse(await readFile(input, 'utf8'));
  const ids = idsFile ? JSON.parse(await readFile(idsFile, 'utf8')) : null;
  const result = exportFixture(rows, ids);
  await writeFile(output, JSON.stringify(result.fixture, null, 2) + '\n');
  await writeFile(manifest, JSON.stringify({ ...result.manifest, snapshot_id: snapshot ?? null }, null, 2) + '\n');
}
