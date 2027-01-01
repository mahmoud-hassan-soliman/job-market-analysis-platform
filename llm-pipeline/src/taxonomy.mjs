import { readFile } from 'node:fs/promises';

const normalizeAlias = (value) => value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
const normalizeId = (value) => value.trim().toLocaleLowerCase('en-US');

export function validateTaxonomy(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Taxonomy must be a JSON object.');
  }
  if (typeof input.version !== 'string' || input.version.trim() === '') {
    throw new Error('Taxonomy version must be a non-empty string.');
  }
  if (!Array.isArray(input.skills) || input.skills.length === 0) {
    throw new Error('Taxonomy skills must be a non-empty array.');
  }

  const ids = new Set();
  const aliases = new Map();
  const skills = input.skills.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`Skill at index ${index} must be an object.`);
    }
    const { skill_id: skillId, name } = raw;
    if (typeof skillId !== 'string' || skillId.trim() === '') {
      throw new Error(`Skill at index ${index} has no valid skill_id.`);
    }
    if (!/^[a-zA-Z0-9]+(?:[._-][a-zA-Z0-9]+)*$/u.test(skillId)) {
      throw new Error(`Invalid skill_id ${JSON.stringify(skillId)}.`);
    }
    const normalizedId = normalizeId(skillId);
    if (ids.has(normalizedId)) throw new Error(`Duplicate skill_id: ${skillId}.`);
    ids.add(normalizedId);
    if (typeof name !== 'string' || name.trim() === '') {
      throw new Error(`Skill ${skillId} must have a non-empty name.`);
    }
    if (raw.aliases !== undefined && (!Array.isArray(raw.aliases) || raw.aliases.some((a) => typeof a !== 'string' || a.trim() === ''))) {
      throw new Error(`Aliases for ${skillId} must be non-empty strings.`);
    }

    const skillAliases = [];
    const aliasesForSkill = new Set();
    for (const alias of [name, ...(raw.aliases ?? [])]) {
      const normalized = normalizeAlias(alias);
      if (!normalized || aliasesForSkill.has(normalized)) continue;
      aliasesForSkill.add(normalized);
      const previous = aliases.get(normalized);
      if (previous && previous.skillId !== skillId) {
        throw new Error(`Ambiguous alias ${JSON.stringify(alias)} maps to both ${previous.skillId} and ${skillId}.`);
      }
      aliases.set(normalized, { skillId, alias });
      skillAliases.push(alias.normalize('NFC').trim().replace(/\s+/gu, ' '));
    }
    return Object.freeze({ skill_id: skillId, name: name.trim(), aliases: Object.freeze(skillAliases) });
  });

  return Object.freeze({ version: input.version.trim(), skills: Object.freeze(skills) });
}

export async function loadTaxonomy(path) {
  const raw = JSON.parse(await readFile(path, 'utf8'));
  return validateTaxonomy(raw);
}

export function taxonomySkillMap(taxonomy) {
  return new Map(taxonomy.skills.map((skill) => [skill.skill_id, skill]));
}

export function normalizeTaxonomyAlias(value) {
  return normalizeAlias(value);
}
