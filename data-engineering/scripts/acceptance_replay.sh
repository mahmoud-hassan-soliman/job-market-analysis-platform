#!/usr/bin/env bash
# Acceptance test for replay: two good runs, then tampered copies that must be rejected with the database unchanged.
# Uses the isolated demo database only. Writes logs/review_replay_check.txt.
set -euo pipefail
SNAP="${1:-data/snapshot/2026-12-22}"
cd "$(dirname "$0")/.."
[ -f .venv/bin/activate ] && source .venv/bin/activate
set -a; source .env; set +a                      # POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB (no API token needed)
REAL_DB="$POSTGRES_DB"
DEMO_DB=jobmarket_demo
PSQL="docker compose exec -T db psql -U $POSTGRES_USER -v ON_ERROR_STOP=1"

fresh_demo_db() {
  docker compose up -d >/dev/null
  until docker compose exec -T db pg_isready -U "$POSTGRES_USER" >/dev/null 2>&1; do sleep 1; done
  $PSQL -d postgres -c "DROP DATABASE IF EXISTS $DEMO_DB" >/dev/null
  $PSQL -d postgres -c "CREATE DATABASE $DEMO_DB" >/dev/null
  $PSQL -d $DEMO_DB < db/schema.sql >/dev/null
  export POSTGRES_DB=$DEMO_DB
}

LOG=logs/review_replay_check.txt
: > "$LOG"
say() { echo "$*" | tee -a "$LOG"; }
fresh_demo_db
python -m processing.migrate >/dev/null
say "commit: $(git rev-parse --short HEAD), snapshot: $SNAP, $(date -Is)"

ids()   { $PSQL -d $DEMO_DB -tAc "SELECT count(*), md5(string_agg(job_id, ',' ORDER BY job_id)) FROM jobs"; }
# xmin changes on every write, so an identical value means nothing was written
state() { $PSQL -d $DEMO_DB -tAc "SELECT count(*), md5(string_agg(job_id||':'||xmin::text, ',' ORDER BY job_id)) FROM jobs"; }

for run in 1 2; do
  python run_pipeline.py --skip-collect --raw-dir "$SNAP/raw" >/dev/null
  say "good run $run: exit 0, rows|ids = $(ids)"
done

BEFORE=$(state)
for case in modified missing unlisted; do
  T=$(mktemp -d); cp -r "$SNAP/." "$T/"
  case $case in
    modified) echo " " >> "$T/raw/apify/sample_apify.json" ;;
    missing)  rm "$T/raw/bayt/sample_bayt.json" ;;
    unlisted) cp "$T/raw/bayt/sample_bayt.json" "$T/raw/bayt/extra.json" ;;
  esac
  code=0; out=$(python run_pipeline.py --skip-collect --raw-dir "$T/raw" 2>&1) || code=$?
  say "$case: exit $code"
  say "  $(echo "$out" | grep ERROR || echo 'no ERROR line')"
  if [ "$code" -ne 0 ] && [ "$(state)" = "$BEFORE" ]; then say "  PASS database unchanged"; else say "  FAIL"; exit 1; fi
  rm -rf "$T"
done
python -m processing.make_snapshot --verify --out "$SNAP" | tee -a "$LOG"
POSTGRES_DB="$REAL_DB" python -m pytest -q -rs | tail -5 | tee -a "$LOG"
