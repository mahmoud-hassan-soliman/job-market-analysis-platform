-- Shared read interface for David's skill extraction (agreed shape: job_id, title, description).
-- Eligibility rule: tech postings that are valid for analysis. Undated jobs are included; date filters are applied by the caller.
CREATE OR REPLACE VIEW public.jobs_v1 AS
SELECT job_id, title, description
FROM public.jobs
WHERE is_tech = 'tech' AND is_valid_for_analysis IS TRUE;
