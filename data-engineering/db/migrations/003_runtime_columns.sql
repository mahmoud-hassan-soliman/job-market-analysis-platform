-- columns that dedup.py, quality.py, categorize.py and classify.py used to add at run time
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS review_candidate_of text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS review_reason text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS is_valid_for_analysis boolean;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS search_role text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS search_category text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS role text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS is_tech text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS class_basis text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS job_key text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS class_rule_version text;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS posted_at_note text;
