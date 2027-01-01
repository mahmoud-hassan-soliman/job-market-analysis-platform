import { normalizeTaxonomyAlias } from './taxonomy.mjs';

const boundary = String.raw`[\p{L}\p{N}\p{M}_]`;
const regexEscape = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const codePointOffset = (text, utf16Offset) => [...text.slice(0, utf16Offset)].length;

function findAliasOccurrences(description, skill) {
  const found = [];
  skill.aliases.forEach((alias, aliasOrder) => {
    const pattern = new RegExp(`(?<!${boundary})${regexEscape(alias)}(?!${boundary})`, 'giu');
    for (const match of description.matchAll(pattern)) {
      const start = codePointOffset(description, match.index);
      const end = codePointOffset(description, match.index + match[0].length);
      found.push({
        skill_id: skill.skill_id,
        alias,
        start,
        end,
        quote: match[0],
        aliasOrder,
      });
    }
  });
  return found.sort((a, b) => a.start - b.start || a.aliasOrder - b.aliasOrder || a.end - b.end);
}

export function findSkillOccurrences(description, skill) {
  if (typeof description !== 'string') return [];
  return findAliasOccurrences(description, skill).map(({ aliasOrder: _aliasOrder, ...match }) => match);
}

export function createDeterministicExtractor(version = 'baseline-lexical-1.0.0') {
  return Object.freeze({
    version,
    extract(description, taxonomy) {
      const results = [];
      for (const skill of taxonomy.skills) {
        const first = findAliasOccurrences(description, skill)[0];
        if (first) {
          const { aliasOrder: _aliasOrder, ...evidence } = first;
          results.push(evidence);
        }
      }
      return results;
    },
  });
}

export function validateExtractorOutput(output, description, taxonomy) {
  if (!Array.isArray(output)) throw new Error('Extractor output must be an array.');
  const byId = new Map(taxonomy.skills.map((skill) => [skill.skill_id, skill]));
  const candidates = [];
  for (const [index, candidate] of output.entries()) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      throw new Error(`Extractor item ${index} must be an object.`);
    }
    const skill = byId.get(candidate.skill_id);
    if (!skill) throw new Error(`Extractor item ${index} has an unknown skill_id.`);
    if (typeof candidate.alias !== 'string' || !skill.aliases.some((a) => normalizeTaxonomyAlias(a) === normalizeTaxonomyAlias(candidate.alias))) {
      throw new Error(`Extractor item ${index} has an alias not present in the taxonomy.`);
    }
    if (!Number.isInteger(candidate.start) || !Number.isInteger(candidate.end) || candidate.start < 0 || candidate.end <= candidate.start) {
      throw new Error(`Extractor item ${index} has invalid evidence offsets.`);
    }
    const codepoints = [...description];
    if (candidate.end > codepoints.length || typeof candidate.quote !== 'string') {
      throw new Error(`Extractor item ${index} has evidence outside the description.`);
    }
    const literal = codepoints.slice(candidate.start, candidate.end).join('');
    if (literal !== candidate.quote) throw new Error(`Extractor item ${index} quote does not match its description offsets.`);
    const eligible = findSkillOccurrences(description, skill).some((match) =>
      match.start === candidate.start && match.end === candidate.end && match.quote === candidate.quote &&
      normalizeTaxonomyAlias(match.alias) === normalizeTaxonomyAlias(candidate.alias));
    if (!eligible) throw new Error(`Extractor item ${index} is not a boundary-valid literal match.`);
    candidates.push({
      skill_id: skill.skill_id,
      alias: candidate.alias,
      start: candidate.start,
      end: candidate.end,
      quote: candidate.quote,
      aliasOrder: skill.aliases.findIndex((alias) => normalizeTaxonomyAlias(alias) === normalizeTaxonomyAlias(candidate.alias)),
      taxonomyOrder: taxonomy.skills.indexOf(skill),
    });
  }

  const selected = new Map();
  for (const candidate of candidates) {
    const current = selected.get(candidate.skill_id);
    const comesFirst = !current || candidate.start < current.start ||
      (candidate.start === current.start && candidate.aliasOrder < current.aliasOrder) ||
      (candidate.start === current.start && candidate.aliasOrder === current.aliasOrder && candidate.end < current.end);
    if (comesFirst) {
      selected.set(candidate.skill_id, candidate);
    }
  }
  return [...selected.values()]
    .sort((a, b) => a.taxonomyOrder - b.taxonomyOrder)
    .map(({ aliasOrder: _aliasOrder, taxonomyOrder: _taxonomyOrder, ...item }) => item);
}
