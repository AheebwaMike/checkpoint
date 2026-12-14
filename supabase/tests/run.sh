#!/usr/bin/env bash
# Runs the migrations + tests against a throwaway Postgres database.
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=${TEST_DB:-cp_test}
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB" 2>/dev/null
export PGDATABASE=$DB
# The shim defines roles cluster-wide; tolerate them already existing from a previous run.
psql -q -c "drop owned by anon, authenticated, service_role" 2>/dev/null || true
for f in supabase/tests/00_supabase_shim.sql supabase/migrations/*.sql supabase/tests/10_rls_and_flow.sql; do
  echo "== $f"
  psql -q -v ON_ERROR_STOP=1 -f "$f"
done
