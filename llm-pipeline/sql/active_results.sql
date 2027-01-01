-- $1 is the configured extractor version; $2 is the configured taxonomy version.
-- Hashing uses UTF-8 SHA-256 and COALESCE(description, '') to match Node's behavior.
WITH current_jobs AS (
  SELECT
    job_id::text AS job_id,
    title::text AS current_title,
    encode(digest(convert_to(COALESCE(description::text, ''), 'UTF8'), 'sha256'), 'hex') AS current_description_hash
  FROM public.jobs_v1
)
SELECT
  j.job_id,
  j.current_title,
  e.extraction_id,
  j.current_description_hash AS description_hash,
  $1::text AS extractor_version,
  $2::text AS taxonomy_version,
  COALESCE(e.status, 'pending') AS status,
  e.error_code,
  COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'skill_id', i.skill_id,
        'alias', i.alias,
        'quote', i.evidence_quote,
        'start', i.evidence_start,
        'end', i.evidence_end
      ) ORDER BY i.skill_id
    ) FILTER (WHERE i.item_id IS NOT NULL),
    '[]'::jsonb
  ) AS items
FROM current_jobs j
LEFT JOIN job_skill_extractions e
  ON e.job_id = j.job_id
 AND e.description_hash = j.current_description_hash
 AND e.extractor_version = $1
 AND e.taxonomy_version = $2
LEFT JOIN job_skill_items i ON i.extraction_id = e.extraction_id
GROUP BY j.job_id, j.current_title, j.current_description_hash, e.extraction_id, e.status, e.error_code
ORDER BY j.job_id;
