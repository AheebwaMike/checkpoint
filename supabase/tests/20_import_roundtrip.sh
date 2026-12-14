#!/usr/bin/env bash
# Generates the roster import SQL from the sample CSV and proves it against the real schema:
# correct data, leader-only contacts, and re-running it updates rather than duplicates.
# Usage: PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/20_import_roundtrip.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB=${TEST_DB:-cp_import}
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB" 2>/dev/null
export PGDATABASE=$DB
for f in supabase/tests/00_supabase_shim.sql supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -f "$f" 2>&1 | grep -v "wal_level\|HINT" || true; done

node scripts/import-roster.mjs scripts/fixtures/roster-sample.csv --out "$WORK/import.sql" >/dev/null
fail=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (got '$2', want '$3')"; fail=1; fi; }
q() { psql -Atq -v ON_ERROR_STOP=1 -c "$1"; }

psql -q -v ON_ERROR_STOP=1 -f "$WORK/import.sql" >/dev/null
check "9 ministers imported"                "$(q 'select count(*) from ministers')" 9
check "9 contact rows"                      "$(q 'select count(*) from minister_contacts')" 9
check "phone normalised"                    "$(q "select phone from minister_contacts mc join ministers m on m.id=mc.minister_id where full_name='Test Person Two'")" "+256700000002"
check "second number kept"                  "$(q "select phone_alt from minister_contacts mc join ministers m on m.id=mc.minister_id where full_name='Test Person Four'")" "+256700000014"
check "village tidied"                      "$(q "select village from minister_contacts mc join ministers m on m.id=mc.minister_id where full_name='Test Person Two'")" "Nakawa"
check "name with a comma survives"          "$(q "select count(*) from ministers where full_name='Test Person, Eight'")" 1

psql -q -v ON_ERROR_STOP=1 -f "$WORK/import.sql" >/dev/null
check "re-run does not duplicate ministers" "$(q 'select count(*) from ministers')" 9
check "re-run does not duplicate contacts"  "$(q 'select count(*) from minister_contacts')" 9

# A corrected list (phone fixed for one person) updates in place.
sed 's/0700 000 001,Luzira/0700 000 001,Kisaasi/' scripts/fixtures/roster-sample.csv > "$WORK/v2.csv"
node scripts/import-roster.mjs "$WORK/v2.csv" --out "$WORK/v2.sql" >/dev/null
psql -q -v ON_ERROR_STOP=1 -f "$WORK/v2.sql" >/dev/null
check "corrected village updates in place"  "$(q "select village from minister_contacts mc join ministers m on m.id=mc.minister_id where full_name='Test Person One'")" "Kisaasi"
check "still 9 ministers"                   "$(q 'select count(*) from ministers')" 9

# A minister deactivated in the app stays deactivated after a re-import.
psql -q -c "update ministers set status='inactive' where full_name='Test Person Five'"
psql -q -v ON_ERROR_STOP=1 -f "$WORK/import.sql" >/dev/null
check "deactivated minister stays inactive" "$(q "select status from ministers where full_name='Test Person Five'")" inactive

# The sensitive columns never reached the database.
check "no DOB in audit log"                 "$(q "select count(*) from audit_log where new_data::text like '%1990%' or new_data::text like '%Hostel%'")" 0

exit $fail
