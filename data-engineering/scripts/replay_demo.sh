#!/usr/bin/env bash
# Token-free replay of a versioned snapshot into a fresh, isolated demo database. Stops at the first failure.
#   bash scripts/replay_demo.sh [snapshot_dir]        default: data/snapshot/2026-12-22
set -euo pipefail
SNAPSHOT="${1:-data/snapshot/2026-12-22}"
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

fresh_demo_db
python -m processing.make_snapshot --verify --out "$SNAPSHOT"
python -m processing.migrate
python run_pipeline.py --skip-collect --raw-dir "$SNAPSHOT/raw"
python run_pipeline.py --skip-collect --raw-dir "$SNAPSHOT/raw"
python -m pytest -q -rs
echo "REPLAY OK: database $DEMO_DB (drop it with: $PSQL -d postgres -c 'DROP DATABASE $DEMO_DB')"
