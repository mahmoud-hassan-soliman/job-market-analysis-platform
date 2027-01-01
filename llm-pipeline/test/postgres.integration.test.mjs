import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { applyMigration, createPool, readActiveResultsSql, runDatabaseBatch } from '../src/postgres.mjs';
import { createDeterministicExtractor } from '../src/matcher.mjs';
import { sha256Description } from '../src/pipeline.mjs';
import { loadTaxonomy } from '../src/taxonomy.mjs';

const databaseUrl = process.env.GP2_TEST_DATABASE_URL;

test('PostgreSQL E04–E06: outcomes, active keys, rollback and concurrency', {
  skip: databaseUrl ? false : 'Set GP2_TEST_DATABASE_URL to an isolated PostgreSQL database.',
  timeout: 60_000,
}, async t => {
  const pool = await createPool(databaseUrl);
  const version = await pool.query("SELECT current_setting('server_version') AS version");
  t.diagnostic('PostgreSQL ' + version.rows[0].version);
  const schema = 'gp2_test_' + randomUUID().replaceAll('-', '');
  const taxonomy = await loadTaxonomy(new URL('../taxonomy/skills.v2.json', import.meta.url));
  const baseline = createDeterministicExtractor();
  let extractionCalls = 0;
  const extractor = {
    ...baseline,
    extract(description, catalog, job) {
      extractionCalls += 1;
      return job.job_id === 'invalid' && forceInvalid
        ? [{ skill_id: 'python', alias: 'Python', quote: 'Python', start: 900, end: 906 }]
        : baseline.extract(description, catalog);
    },
  };
  let forceInvalid = true;
  const bind = async () => {
    const client = await pool.connect();
    try {
      await client.query('SET search_path TO ' + schema + ', public');
      return client;
    } catch (error) {
      client.release(error);
      throw error;
    }
  };
  const scoped = {
    connect: bind,
    async query(...args) {
      const client = await bind();
      try { return await client.query(...args); } finally { client.release(); }
    },
  };
  const run = (options = {}) => runDatabaseBatch(scoped, {
    taxonomy, extractor, sourceTable: schema + '.jobs_v1', ...options,
  });
  await pool.query('CREATE SCHEMA ' + schema);
  try {
    await scoped.query('CREATE TABLE jobs (job_id text PRIMARY KEY, title text, description text, is_tech text, is_valid_for_analysis boolean)');
    const view = await readFile(new URL('../sql/0000_jobs_v1.proposed.sql', import.meta.url), 'utf8');
    await scoped.query(view.replaceAll('public.', schema + '.'));
    await applyMigration(scoped);
    await applyMigration(scoped);
    await scoped.query("INSERT INTO jobs VALUES ('success','demo','Python and SQL','tech',true), ('empty','demo',NULL,'tech',true), ('none','demo','General duties','tech',true), ('invalid','demo','Python','tech',true), ('excluded','demo','Python','non_tech',true), ('ineligible','demo','Python','tech',false)");
    const sql = (await readActiveResultsSql()).replace('public.jobs_v1', schema + '.jobs_v1');
    const active = async (extractorVersion = extractor.version, taxonomyVersion = taxonomy.version) =>
      Object.fromEntries((await scoped.query(sql, [extractorVersion, taxonomyVersion])).rows.map(row => [row.job_id, row]));
    assert.equal((await active()).success.status, 'pending');

    const first = await run();
    assert.deepEqual(first.counts, { success: 1, no_skills: 1, skipped: 1, failed: 1, already_complete: 0 });
    let rows = await active();
    assert.deepEqual(rows.success.items.map(item => [item.quote, item.start, item.end]), [['Python', 0, 6], ['SQL', 11, 14]]);
    assert.equal(rows.none.status, 'no_skills');
    assert.equal(rows.empty.error_code, 'EMPTY_DESCRIPTION');
    assert.equal(rows.empty.description_hash, sha256Description(null));
    assert.equal(rows.invalid.error_code, 'INVALID_OUTPUT');
    assert.deepEqual(rows.invalid.items, []);
    assert.equal(Object.keys(rows).length, 4);
    t.diagnostic(JSON.stringify({
      check: 'E04',
      run_id: first.run_id,
      rows: Object.values(rows).map(({ job_id, status, error_code, items }) =>
        ({ job_id, status, error_code, item_count: items.length })),
    }));

    const calls = extractionCalls;
    assert.equal((await run({ jobId: 'success' })).counts.already_complete, 1);
    assert.equal(extractionCalls, calls);
    forceInvalid = false;
    const failedId = rows.invalid.extraction_id;
    assert.equal((await run({ jobId: 'invalid' })).counts.success, 1);
    assert.equal((await active()).invalid.extraction_id, failedId);

    await scoped.query("UPDATE jobs SET description = '🌍 عربي Python and SQL' WHERE job_id = 'success'");
    assert.equal((await active()).success.status, 'pending');
    await scoped.query("ALTER TABLE job_skill_items ADD CONSTRAINT reject_second_item CHECK (skill_id <> 'sql') NOT VALID");
    await assert.rejects(run({ jobId: 'success' }), { code: '23514' });
    assert.equal((await active()).success.status, 'pending');
    const stored = await scoped.query("SELECT count(*)::integer AS rows, sum((SELECT count(*) FROM job_skill_items i WHERE i.extraction_id = e.extraction_id))::integer AS items FROM job_skill_extractions e WHERE job_id = 'success'");
    assert.deepEqual(stored.rows[0], { rows: 1, items: 2 });
    await scoped.query('ALTER TABLE job_skill_items DROP CONSTRAINT reject_second_item');

    const workers = await Promise.all([run({ jobId: 'success' }), run({ jobId: 'success' })]);
    assert.equal(workers.reduce((count, result) => count + result.counts.success, 0), 1);
    assert.equal(workers.reduce((count, result) => count + result.counts.already_complete, 0), 1);
    rows = await active();
    const description = '🌍 عربي Python and SQL';
    assert.equal(rows.success.description_hash, sha256Description(description));
    assert.equal(rows.success.items.length, 2);
    t.diagnostic(JSON.stringify({
      check: 'E06', rollback: stored.rows[0], concurrent_runs: workers.map(worker => ({
        run_id: worker.run_id, written: worker.counts.success, reused: worker.counts.already_complete,
      })),
    }));
    for (const item of rows.success.items) {
      const slice = await scoped.query('SELECT substring($1::text FROM $2::integer FOR $3::integer) AS quote',
        [description, item.start + 1, item.end - item.start]);
      assert.equal(slice.rows[0].quote, item.quote);
    }

    const newExtractor = { ...extractor, version: 'test-extractor-version' };
    const newTaxonomy = { ...taxonomy, version: 'test-taxonomy-version' };
    assert.equal((await active(newExtractor.version)).success.status, 'pending');
    await run({ jobId: 'success', extractor: newExtractor });
    assert.equal((await active(newExtractor.version)).success.status, 'success');
    assert.equal((await active(extractor.version, newTaxonomy.version)).success.status, 'pending');
    await run({ jobId: 'success', taxonomy: newTaxonomy });
    assert.equal((await active(extractor.version, newTaxonomy.version)).success.status, 'success');
    assert.equal(Object.keys(await active()).length, 4);
    await scoped.query("UPDATE jobs SET description = 'Python and SQL' WHERE job_id = 'success'");
    assert.equal((await run({ jobId: 'success' })).counts.already_complete, 1);
    assert.notEqual((await active()).success.extraction_id, rows.success.extraction_id);
    t.diagnostic(JSON.stringify({
      check: 'E05', eligible_jobs: Object.keys(await active()).length,
      pending_on_changes: ['description', 'extractor_version', 'taxonomy_version'],
      restored_description_reuses_key: true,
    }));
  } finally {
    try { await pool.query('DROP SCHEMA ' + schema + ' CASCADE'); } finally { await pool.end(); }
  }
});
