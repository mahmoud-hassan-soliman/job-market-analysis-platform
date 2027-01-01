import test from 'node:test';
import assert from 'node:assert/strict';
import { exportFixture } from '../src/export-fixture.mjs';
import { sha256Description } from '../src/pipeline.mjs';
import { createPool, persistOrReuse } from '../src/postgres.mjs';
import { validateTaxonomy } from '../src/taxonomy.mjs';
import { createDeterministicExtractor } from '../src/matcher.mjs';
test('export preserves exact text and hashes and filters eligibility', () => {
  const description = '👩 العربية\nPython  ';
  const rows = [{job_id:'b', title:'x', description, is_tech:'tech', is_valid_for_analysis:true}, {job_id:'a', description:null, is_tech:'tech', is_valid_for_analysis:true}, {job_id:'c', description:'x', is_tech:'other', is_valid_for_analysis:true}];
  const {fixture,manifest} = exportFixture(rows);
  assert.deepEqual(fixture.jobs.map(j=>j.job_id), ['a','b']);
  assert.equal(fixture.jobs[1].description, description);
  assert.equal(manifest.jobs[1].description_hash, sha256Description(description));
  assert.equal(manifest.jobs[0].description_hash, sha256Description(null));
  assert.throws(()=>exportFixture(rows,['c']));
});
test('pg pool constructor loads without opening a connection', async () => {
  const pool = await createPool('postgresql://localhost/test');
  await pool.end();
});
test('completed keys do not invoke extractor', async () => {
  const taxonomy = validateTaxonomy({version:'v',skills:[{skill_id:'python',name:'Python'}]});
  const extractor = {version:'v',extract(){throw Error('must not run');}};
  const client = {async query(sql){return {rows:sql.includes('FROM job_skill_extractions')?[{extraction_id:'x',status:'success',error_code:null}]:[]};}};
  const r = await persistOrReuse(client,{job_id:'a',description:'Python'}, {taxonomy,extractor,runId:'r'});
  assert.equal(r.already_complete,true);
});
