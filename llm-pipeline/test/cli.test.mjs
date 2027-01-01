import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const projectDir = dirname(dirname(fileURLToPath(import.meta.url)));

test('one holdout command writes predictions separately and prints reproducible metrics', async () => {
  const tempDir = await mkdtemp(join(tmpdir(), 'llm-pipeline-eval-'));
  try {
    const fixturePath = join(projectDir, 'fixtures', 'jobs_v1.json');
    const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
    const goldPath = join(tempDir, 'gold.labels.json');
    const predictionsPath = join(tempDir, 'predictions.json');
    await writeFile(goldPath, JSON.stringify({
      schema: 'SkillsGoldV1',
      taxonomy_version: 'gp2-skills-v2',
      jobs: fixture.jobs.map((job) => ({ job_id: job.job_id, skill_ids: [] })),
    }));
    const cliPath = join(projectDir, 'src', 'cli.mjs');
    const run = spawnSync(process.execPath, [
      cliPath,
      'evaluate-holdout',
      `--input=${fixturePath}`,
      `--gold=${goldPath}`,
      `--predictions-out=${predictionsPath}`,
      '--run-id=cli-e2e',
    ], { cwd: projectDir, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const report = JSON.parse(run.stdout);
    const predictions = JSON.parse(await readFile(predictionsPath, 'utf8'));
    assert.equal(report.sample_size, fixture.jobs.length);
    assert.equal(report.extractor_version, 'baseline-lexical-1.0.0');
    assert.equal(report.taxonomy_version, 'gp2-skills-v2');
    assert.equal(predictions.results.length, fixture.jobs.length);
    assert.equal(report.predictions_file, predictionsPath);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
