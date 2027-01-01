-- Proposed shared interface: obtain Mahmoud/Youssef approval before applying.
-- Run after the authoritative jobs migration; do not replace an existing view blindly.
CREATE VIEW public.jobs_v1 AS
SELECT job_id, title, description
FROM public.jobs
WHERE is_tech = 'tech' AND is_valid_for_analysis IS TRUE;
