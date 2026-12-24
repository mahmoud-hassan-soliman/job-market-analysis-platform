-- which version of the classification rules produced is_tech
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS class_rule_version text;
