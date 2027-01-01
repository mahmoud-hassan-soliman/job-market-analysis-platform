-- Verify jobs.job_id is unique and compatible with text.
-- Retain job identities for as long as extraction audit rows reference them.
ALTER TABLE public.job_skill_extractions
  ADD CONSTRAINT job_skill_extractions_job_id_fkey
  FOREIGN KEY (job_id) REFERENCES public.jobs(job_id) NOT VALID;

-- Run after reconciling existing extractions against the authoritative jobs table.
ALTER TABLE public.job_skill_extractions
  VALIDATE CONSTRAINT job_skill_extractions_job_id_fkey;
