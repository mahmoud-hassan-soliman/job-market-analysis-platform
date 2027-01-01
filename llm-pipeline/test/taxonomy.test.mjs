import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeterministicExtractor } from '../src/matcher.mjs';
import { loadTaxonomy, validateTaxonomy } from '../src/taxonomy.mjs';

test('loads the checked in versioned taxonomy', async () => {
  const taxonomy = await loadTaxonomy(new URL('../taxonomy/skills.v1.json', import.meta.url));
  assert.equal(taxonomy.version, 'gp2-skills-v1');
  assert.ok(taxonomy.skills.length > 0);
});

test('rejects duplicate skill IDs case insensitively', () => {
  assert.throws(() => validateTaxonomy({ version: 'v1', skills: [
    { skill_id: 'python', name: 'Python' },
    { skill_id: 'Python', name: 'Python language' },
  ] }), /Duplicate skill_id/u);
});

test('rejects an alias that is ambiguous across skills', () => {
  assert.throws(() => validateTaxonomy({ version: 'v1', skills: [
    { skill_id: 'one', name: 'One', aliases: ['common'] },
    { skill_id: 'two', name: 'Two', aliases: ['COMMON'] },
  ] }), /Ambiguous alias/u);
});

test('ignores repeated aliases within one skill without creating ambiguity', () => {
  const taxonomy = validateTaxonomy({ version: 'v1', skills: [
    { skill_id: 'python', name: 'Python', aliases: ['python', ' PYTHON '] },
  ] });
  assert.deepEqual(taxonomy.skills[0].aliases, ['Python']);
});

test('v2 separates database products and rejects compound and longer-word collisions', async () => {
  const taxonomy = await loadTaxonomy(new URL('../taxonomy/skills.v2.json', import.meta.url));
  const extractor = createDeterministicExtractor();
  const selected = extractor.extract('Node.js, Postgres, JavaScript, Java, MySQL, dockerized, SQL.', taxonomy);
  assert.deepEqual(selected.map(item => item.skill_id), ['javascript', 'sql', 'postgresql', 'java', 'nodejs', 'mysql']);
  assert.equal(selected.find(item => item.skill_id === 'javascript').quote, 'JavaScript');
  assert.equal(selected.find(item => item.skill_id === 'sql').quote, 'SQL');
  assert.deepEqual(extractor.extract('Node.js; NoSQL; JavaScripted; Reactivate.', taxonomy).map(item => item.skill_id), ['nodejs']);
});
