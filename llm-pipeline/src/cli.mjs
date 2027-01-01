import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadJobsV1, selectJobs } from './jobs-v1.mjs';
import { loadTaxonomy } from './taxonomy.mjs';
import { createDeterministicExtractor } from './matcher.mjs';
import { processJob, summarizeRun } from './pipeline.mjs';
import { evaluatePredictions } from './evaluate.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const defaultTaxonomy = join(root, '..', 'taxonomy', 'skills.v2.json');
const defaultInput = join(root, '..', 'fixtures', 'jobs_v1.json');

function parseArgs(args) {
  const [command, ...rest] = args;
  const options = {};
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    const assignment = arg.slice(2).split(/=(.*)/su, 2);
    const key = assignment[0];
    if (key === 'help') options.help = true;
    else if (assignment.length === 2) options[key] = assignment[1];
    else {
      const value = rest[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`Option --${key} requires a value.`);
      options[key] = value;
      i += 1;
    }
  }
  return { command, options };
}

function integerOption(value, name) {
  if (value === undefined) return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw new Error(`--${name} must be a non-negative integer.`);
  return number;
}

function printHelp() {
  process.stdout.write(`llm-pipeline commands:\n  taxonomy-check [--taxonomy PATH]\n  run-offline [--input PATH] [--taxonomy PATH] [--limit N] [--job-id ID] [--run-id ID] [--output PATH]\n  prepare-review --source PATH --ids PATH --development-manifest PATH --snapshot ID --jobs-out PATH --review-out PATH [--taxonomy PATH]\n  finalize-review --input PATH --review PATH --output PATH [--taxonomy PATH]\n  evaluate-holdout --gold PATH --predictions-out PATH [--input PATH] [--taxonomy PATH]\n  db-migrate\n  run-db [--taxonomy PATH] [--source-table TABLE] [--limit N] [--job-id ID] [--run-id ID]\n  verify-db --manifest PATH [--taxonomy PATH] [--extractor-version VERSION]\n  read-enrichment --job-id ID [--api-json PATH] [--taxonomy PATH] [--extractor-version VERSION]\n`);
}

const readJson = async path => JSON.parse((await readFile(resolve(path), 'utf8')).replace(/^\uFEFF/u, ''));
const printJson = value => process.stdout.write(JSON.stringify(value, null, 2) + '\n');
const writeNewJson = (path, value) =>
  writeFile(resolve(path), JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (options.help || !command || command === '--help' || command === '-h') return printHelp();
  if (command === 'taxonomy-check') {
    const taxonomy = await loadTaxonomy(resolve(options.taxonomy ?? defaultTaxonomy));
    process.stdout.write(`${JSON.stringify({ taxonomy_version: taxonomy.version, skill_count: taxonomy.skills.length, skill_ids: taxonomy.skills.map((skill) => skill.skill_id) }, null, 2)}\n`);
    return;
  }
  if (command === 'run-offline') {
    const taxonomy = await loadTaxonomy(resolve(options.taxonomy ?? defaultTaxonomy));
    const input = await loadJobsV1(resolve(options.input ?? defaultInput));
    const selection = selectJobs(input, { limit: integerOption(options.limit, 'limit'), jobId: options['job-id'] ?? null });
    const extractor = createDeterministicExtractor();
    const started = Date.now();
    const results = selection.jobs.map((job) => processJob(job, { taxonomy, extractor }));
    const report = {
      ...summarizeRun(results, { candidateCount: selection.candidateCount, runId: options['run-id'] ?? randomUUID(), durationMs: Date.now() - started }),
      input_sample: options.input ?? 'fixtures/jobs_v1.json',
      extractor_version: extractor.version,
      taxonomy_version: taxonomy.version,
      results,
    };
    const serialized = `${JSON.stringify(report, null, 2)}\n`;
    if (options.output) await writeFile(resolve(options.output), serialized, 'utf8');
    process.stdout.write(serialized);
    return;
  }
  if (command === 'evaluate') {
    if (!options.gold || !options.predictions) throw new Error('evaluate requires --gold and --predictions.');
    const gold = JSON.parse(await readFile(resolve(options.gold), 'utf8'));
    const predictionReport = JSON.parse(await readFile(resolve(options.predictions), 'utf8'));
    const taxonomy = await loadTaxonomy(resolve(options.taxonomy ?? defaultTaxonomy));
    const report = evaluatePredictions(gold, predictionReport, taxonomy);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  if (command === 'evaluate-holdout') {
    if (!options.gold || !options['predictions-out']) {
      throw new Error('evaluate-holdout requires --gold and --predictions-out.');
    }
    const taxonomy = await loadTaxonomy(resolve(options.taxonomy ?? defaultTaxonomy));
    const inputPath = resolve(options.input ?? defaultInput);
    const goldPath = resolve(options.gold);
    const predictionsPath = resolve(options['predictions-out']);
    if (new Set([inputPath, goldPath, predictionsPath]).size !== 3) {
      throw new Error('Input, gold, and predictions must be separate files.');
    }
    const input = await loadJobsV1(inputPath);
    const selection = selectJobs(input, { limit: integerOption(options.limit, 'limit'), jobId: options['job-id'] ?? null });
    const extractor = createDeterministicExtractor();
    const started = Date.now();
    const results = selection.jobs.map((job) => processJob(job, { taxonomy, extractor }));
    const predictions = {
      ...summarizeRun(results, { candidateCount: selection.candidateCount, runId: options['run-id'] ?? randomUUID(), durationMs: Date.now() - started }),
      input_sample: options.input ?? 'fixtures/jobs_v1.json',
      extractor_version: extractor.version,
      taxonomy_version: taxonomy.version,
      results,
    };
    const gold = JSON.parse(await readFile(goldPath, 'utf8'));
    const report = evaluatePredictions(gold, predictions, taxonomy);
    await writeFile(predictionsPath, JSON.stringify(predictions, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    report.predictions_file = options['predictions-out'];
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  if (command === 'prepare-review' || command === 'finalize-review') {
    const { prepareReview, finalizeReview } = await import('./holdout-review.mjs');
    const taxonomy = await loadTaxonomy(resolve(options.taxonomy ?? defaultTaxonomy));
    if (command === 'prepare-review') {
      const { source, ids, snapshot, 'development-manifest': development, 'jobs-out': jobsOut, 'review-out': reviewOut } = options;
      if (![source, ids, snapshot, development, jobsOut, reviewOut].every(Boolean)) {
        throw new Error('Use --help with prepare-review to see the required options.');
      }
      if (resolve(jobsOut) === resolve(reviewOut)) throw new Error('The fixture and review require separate paths.');
      const [rows, selected, manifest] = await Promise.all([readJson(source), readJson(ids), readJson(development)]);
      const { fixture, review } = prepareReview(rows, selected, manifest, taxonomy, snapshot);
      await writeNewJson(jobsOut, fixture);
      await writeNewJson(reviewOut, review);
      printJson({ snapshot_id: snapshot, taxonomy_version: taxonomy.version, jobs: fixture.jobs.length });
    } else {
      if (!options.input || !options.review || !options.output) {
        throw new Error('finalize-review requires --input, --review and --output.');
      }
      const [review, jobs] = await Promise.all([readJson(options.review), loadJobsV1(resolve(options.input))]);
      const gold = finalizeReview(review, jobs, taxonomy);
      await writeNewJson(options.output, gold);
      printJson({ snapshot_id: gold.snapshot_id, taxonomy_version: taxonomy.version, jobs: gold.jobs.length });
    }
    return;
  }
  if (command === 'verify-db' || command === 'read-enrichment') {
    if (command === 'verify-db' && !options.manifest) throw new Error('verify-db requires --manifest.');
    if (command === 'read-enrichment' && !options['job-id']) throw new Error('read-enrichment requires --job-id.');
    const { createPool } = await import('./postgres.mjs');
    const { readEnrichment, reconcileEnrichment, verifyStoredSnapshot } = await import('./reconciliation.mjs');
    const taxonomy = await loadTaxonomy(resolve(options.taxonomy ?? defaultTaxonomy));
    const { version } = createDeterministicExtractor(options['extractor-version']);
    const pool = await createPool(process.env.DATABASE_URL);
    try {
      if (command === 'verify-db') {
        const result = await verifyStoredSnapshot(pool, await readJson(options.manifest), taxonomy, version);
        printJson(result);
        if (!result.verified) process.exitCode = 1;
      } else {
        const enrichment = await readEnrichment(pool, options['job-id'], taxonomy, version);
        const apiPath = options['api-json'];
        if (!apiPath) printJson(enrichment);
        else {
          const result = reconcileEnrichment(enrichment, await readJson(apiPath));
          printJson({ job_id: enrichment.job_id, ...result });
          if (!result.match) process.exitCode = 1;
        }
      }
    } finally {
      await pool.end();
    }
    return;
  }
  if (command === 'db-migrate' || command === 'run-db') {
    const { createPool, applyMigration, runDatabaseBatch } = await import('./postgres.mjs');
    const pool = await createPool(process.env.DATABASE_URL);
    try {
      if (command === 'db-migrate') {
        await applyMigration(pool);
        process.stdout.write('{"migration":"0001_skill_extractions.sql","status":"applied"}\n');
      } else {
        const taxonomy = await loadTaxonomy(resolve(options.taxonomy ?? defaultTaxonomy));
        const extractor = createDeterministicExtractor();
        const report = await runDatabaseBatch(pool, {
          taxonomy,
          extractor,
          sourceTable: options['source-table'] ?? 'jobs_v1',
          limit: integerOption(options.limit, 'limit'),
          jobId: options['job-id'] ?? null,
          runId: options['run-id'] ?? randomUUID(),
        });
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      }
    } finally {
      await pool.end();
    }
    return;
  }
  throw new Error(`Unknown command ${JSON.stringify(command)}. Use --help.`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
