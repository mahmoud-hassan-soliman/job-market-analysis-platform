export function evaluatePredictions(gold, predictionReport, taxonomy = null) {
  if (!gold || gold.schema !== 'SkillsGoldV1' || !Array.isArray(gold.jobs)) {
    throw new Error('Gold input must be a SkillsGoldV1 object with a jobs array.');
  }
  if (!predictionReport || !Array.isArray(predictionReport.results)) {
    throw new Error('Predictions must be a run-offline report with a results array.');
  }
  if (gold.taxonomy_version !== predictionReport.taxonomy_version) {
    throw new Error('Gold and predictions use different taxonomy versions.');
  }
  if (taxonomy && taxonomy.version !== gold.taxonomy_version) {
    throw new Error('The selected taxonomy differs from the gold and prediction version.');
  }
  if (gold.jobs.length === 0) throw new Error('Gold input has no labeled jobs.');
  const goldByJob = new Map();
  const hashesByJob = new Map();
  const knownSkillIds = taxonomy ? new Set(taxonomy.skills.map((skill) => skill.skill_id)) : null;
  for (const row of gold.jobs) {
    if (!row || (typeof row.job_id !== 'string' && typeof row.job_id !== 'number')) {
      throw new Error('Every gold row must have a job_id.');
    }
    const jobId = String(row.job_id);
    if (goldByJob.has(jobId)) throw new Error(`Duplicate gold job_id: ${jobId}.`);
    if (!Array.isArray(row.skill_ids) || row.skill_ids.some((id) => typeof id !== 'string' || id.trim() === '')) {
      throw new Error(`Gold labels for ${jobId} must be a labeled skill_ids array.`);
    }
    if (knownSkillIds && row.skill_ids.some((id) => !knownSkillIds.has(id))) {
      throw new Error(`Gold labels for ${jobId} include an unknown taxonomy skill_id.`);
    }
    if (row.description_hash !== undefined) {
      if (typeof row.description_hash !== 'string' || !/^[a-f0-9]{64}$/u.test(row.description_hash)) {
        throw new Error('Invalid gold description hash for ' + jobId + '.');
      }
      hashesByJob.set(jobId, row.description_hash);
    }
    goldByJob.set(jobId, new Set(row.skill_ids));
  }

  const predictionsByJob = new Map();
  let failedCount = 0;
  let skippedCount = 0;
  for (const result of predictionReport.results) {
    const jobId = String(result.job_id);
    if (predictionsByJob.has(jobId)) throw new Error(`Duplicate prediction job_id: ${jobId}.`);
    if (!['success', 'no_skills', 'failed', 'skipped'].includes(result.status)) {
      throw new Error(`Invalid prediction status for ${jobId}.`);
    }
    if (hashesByJob.has(jobId) && hashesByJob.get(jobId) !== result.description_hash) {
      throw new Error('Gold and predictions have different description hashes for ' + jobId + '.');
    }
    if (result.status === 'failed') failedCount += 1;
    if (result.status === 'skipped') skippedCount += 1;
    const ids = result.status === 'failed' || result.status === 'skipped'
      ? []
      : (Array.isArray(result.items) ? result.items.map((item) => item.skill_id) : []);
    predictionsByJob.set(jobId, new Set(ids));
  }
  if (predictionsByJob.size !== goldByJob.size || [...goldByJob.keys()].some((id) => !predictionsByJob.has(id))) {
    throw new Error('Gold and prediction files must contain the same job IDs.');
  }

  let truePositive = 0;
  let falsePositive = 0;
  let falseNegative = 0;
  const differences = [];
  for (const [jobId, expected] of goldByJob) {
    const predicted = predictionsByJob.get(jobId);
    const unexpected = [...predicted].filter(id => !expected.has(id)).sort();
    const missing = [...expected].filter(id => !predicted.has(id)).sort();
    truePositive += predicted.size - unexpected.length;
    falsePositive += unexpected.length;
    falseNegative += missing.length;
    if (unexpected.length || missing.length) {
      differences.push({ job_id: jobId, false_positive_skill_ids: unexpected, missed_skill_ids: missing });
    }
  }
  const precision = truePositive + falsePositive === 0 ? 0 : truePositive / (truePositive + falsePositive);
  const recall = truePositive + falseNegative === 0 ? 0 : truePositive / (truePositive + falseNegative);
  const f1 = precision + recall === 0 ? 0 : 2 * precision * recall / (precision + recall);
  const sampleSize = goldByJob.size;
  return {
    snapshot_id: gold.snapshot_id ?? null,
    input_sample: predictionReport.input_sample ?? null,
    extractor_version: predictionReport.extractor_version,
    taxonomy_version: predictionReport.taxonomy_version,
    evaluation_rule: 'Micro counts over deduplicated skill IDs per job; failed and skipped jobs have empty prediction sets.',
    metric_formulas: {
      precision: 'TP / (TP + FP)',
      recall: 'TP / (TP + FN)',
      f1: '2 * precision * recall / (precision + recall)',
    },
    zero_denominator_convention: 'Report 0 for precision when TP + FP = 0, recall when TP + FN = 0, and F1 when precision + recall = 0.',
    sample_size: sampleSize,
    failed_count: failedCount,
    skipped_count: skippedCount,
    coverage: sampleSize === 0 ? 0 : (sampleSize - failedCount - skippedCount) / sampleSize,
    tp: truePositive,
    fp: falsePositive,
    fn: falseNegative,
    precision_denominator: truePositive + falsePositive,
    recall_denominator: truePositive + falseNegative,
    micro_precision: precision,
    micro_recall: recall,
    micro_f1: f1,
    differences,
  };
}
