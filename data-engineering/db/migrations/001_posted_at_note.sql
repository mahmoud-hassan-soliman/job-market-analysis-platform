-- why posted_at is null or estimated: iso | relative_estimate | missing | unreadable | no_scrape_date
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS posted_at_note text;
