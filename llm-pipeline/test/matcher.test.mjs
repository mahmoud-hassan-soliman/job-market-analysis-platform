import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeterministicExtractor, findSkillOccurrences, validateExtractorOutput } from '../src/matcher.mjs';
import { validateTaxonomy } from '../src/taxonomy.mjs';

const taxonomy = validateTaxonomy({ version: 'test-v1', skills: [
  { skill_id: 'cplusplus', name: 'C++', aliases: ['C Plus Plus'] },
  { skill_id: 'dotnet', name: '.NET', aliases: ['DotNet'] },
  { skill_id: 'python', name: 'Python', aliases: ['Py'] },
  { skill_id: 'arabic', name: 'العربية', aliases: ['اللغة العربية'] },
] });

test('matches punctuation-bearing skills with boundaries and rejects substrings', () => {
  const cpp = taxonomy.skills[0];
  const dotnet = taxonomy.skills[1];
  assert.equal(findSkillOccurrences('C++ developers', cpp).length, 1);
  assert.equal(findSkillOccurrences('XC++ developers', cpp).length, 0);
  assert.equal(findSkillOccurrences('ASP.NET developer', dotnet).length, 0);
  assert.equal(findSkillOccurrences('Experience with .NET and DotNet', dotnet).length, 2);
});

test('matches casing without losing the exact quote', () => {
  const python = taxonomy.skills[2];
  assert.equal(findSkillOccurrences('PYTHON services', python)[0].quote, 'PYTHON');
});

test('does not match skill names inside longer words', () => {
  const python = taxonomy.skills[2];
  assert.equal(findSkillOccurrences('Pythonista and JavaScripted', python).length, 0);
});

test('matches Arabic text and returns code point offsets after emoji', () => {
  const arabic = taxonomy.skills[3];
  const text = '👩🏽‍💻 العربية مطلوبة';
  const match = findSkillOccurrences(text, arabic)[0];
  assert.equal(match.quote, 'العربية');
  assert.equal([...text].slice(match.start, match.end).join(''), match.quote);
  assert.equal(match.start, [...text.slice(0, text.indexOf('العربية'))].length);
});

test('selects the earliest eligible occurrence and one result per skill', () => {
  const extractor = createDeterministicExtractor();
  const description = 'Python then PYTHON and .NET then DotNet';
  const result = validateExtractorOutput(extractor.extract(description, taxonomy), description, taxonomy);
  assert.equal(result.length, 2);
  assert.deepEqual(result.map((row) => row.quote), ['.NET', 'Python']);
  assert.deepEqual(result.map((row) => row.skill_id), ['dotnet', 'python']);
});

test('deduplicates repeated outputs and breaks same-offset alias ties by taxonomy order', () => {
  const overlapTaxonomy = validateTaxonomy({ version: 'overlap-v1', skills: [
    { skill_id: 'cplusplus', name: 'C++', aliases: ['C+'] },
  ] });
  const description = 'C++';
  const result = validateExtractorOutput([
    { skill_id: 'cplusplus', alias: 'C+', start: 0, end: 2, quote: 'C+' },
    { skill_id: 'cplusplus', alias: 'C++', start: 0, end: 3, quote: 'C++' },
    { skill_id: 'cplusplus', alias: 'C+', start: 0, end: 2, quote: 'C+' },
  ], description, overlapTaxonomy);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0], { skill_id: 'cplusplus', alias: 'C++', start: 0, end: 3, quote: 'C++' });
});

test('same input and versions produce the same skill output', () => {
  const extractorA = createDeterministicExtractor('fixed-v1');
  const extractorB = createDeterministicExtractor('fixed-v1');
  const description = 'DotNet, then .NET; Python, then Py.';
  assert.deepEqual(extractorA.extract(description, taxonomy), extractorB.extract(description, taxonomy));
});

test('rejects evidence quotes and offsets that do not match the input', () => {
  assert.throws(() => validateExtractorOutput([
    { skill_id: 'python', alias: 'Python', start: 0, end: 6, quote: 'Python' },
  ], 'use Python', taxonomy), /quote does not match/u);
});
