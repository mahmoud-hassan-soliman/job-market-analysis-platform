CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS skill_extraction_runs (
  run_id text PRIMARY KEY,
  source_table text NOT NULL,
  extractor_version text NOT NULL,
  taxonomy_version text NOT NULL,
  candidate_count integer NOT NULL CHECK (candidate_count >= 0),
  selected_count integer NOT NULL CHECK (selected_count >= 0),
  processed_count integer NOT NULL DEFAULT 0 CHECK (processed_count >= 0),
  skipped_count integer NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  success_count integer NOT NULL DEFAULT 0 CHECK (success_count >= 0),
  no_skills_count integer NOT NULL DEFAULT 0 CHECK (no_skills_count >= 0),
  failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  already_complete_count integer NOT NULL DEFAULT 0 CHECK (already_complete_count >= 0),
  duration_ms bigint,
  error_code text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE TABLE IF NOT EXISTS job_skill_extractions (
  extraction_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id text NOT NULL,
  description_hash char(64) NOT NULL CHECK (description_hash ~ '^[0-9a-f]{64}$'),
  extractor_version text NOT NULL,
  taxonomy_version text NOT NULL,
  title_snapshot text,
  status text NOT NULL CHECK (status IN ('success', 'no_skills', 'skipped', 'failed')),
  error_code text,
  run_id text NOT NULL REFERENCES skill_extraction_runs(run_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, description_hash, extractor_version, taxonomy_version)
);

CREATE INDEX IF NOT EXISTS job_skill_extractions_active_lookup
  ON job_skill_extractions (job_id, extractor_version, taxonomy_version, description_hash);

CREATE TABLE IF NOT EXISTS job_skill_items (
  item_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  extraction_id uuid NOT NULL REFERENCES job_skill_extractions(extraction_id) ON DELETE CASCADE,
  skill_id text NOT NULL,
  alias text NOT NULL,
  evidence_quote text NOT NULL,
  evidence_start integer NOT NULL CHECK (evidence_start >= 0),
  evidence_end integer NOT NULL CHECK (evidence_end > evidence_start),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (extraction_id, skill_id)
);

CREATE INDEX IF NOT EXISTS job_skill_items_by_skill
  ON job_skill_items (skill_id, extraction_id);
