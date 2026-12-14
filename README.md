# Checkpoint

Check-in / check-out and accountability reports for the **Security NextGen** ministers.
Design: [`overview.md`](overview.md) (what and why) and [`ARCHITECTURE.md`](ARCHITECTURE.md) (how).

**Status:** the database layer is built and tested (schema, access rules, check-in/out, close-service
follow-ups, tag counts, audit trail, reports) along with the roster import. The Next.js PWA is next.

## What is in here

```
supabase/migrations/0001_init.sql   schema, RLS, RPCs, reports
supabase/migrations/0002_seed.sql   department, sub-departments, placeholder roles, settings
supabase/bootstrap_admin.sql        create the first admin (run once)
supabase/tests/                     93 access/behaviour tests, import round-trip, test-only Supabase shim
scripts/import-roster.mjs           master list (CSV) -> SQL import file
scripts/roster-lib.mjs              parsing + phone clean-up (unit tested)
```

## Set up Supabase (once)

1. Create a Supabase project, in the region closest to Kampala if one is offered.
2. **Authentication > Sign In / Providers:** turn **off** "Allow new users to sign up". Only invited emails can then log in.
3. **SQL editor:** run `0001_init.sql`, then `0002_seed.sql`.
4. **Authentication > Users > Invite user:** invite yourself and the team leader; accept the emails.
5. Run `supabase/bootstrap_admin.sql` (with your email) to make yourself the first admin.
   The team leader is then added with `select public.admin_assign_profile(...)` (see that file).
6. Confirm the real **roles** with the team leader. The seed only has placeholders
   (Registration, Welfare, Teacher under each of Lieutenants / Captains / Sergeants).
   Add or rename them in the `roles` table.

## Import the master list

1. In Excel: **File > Save As > CSV UTF-8** (keep the headers NAME, DOB, SEX, RESIDENCE, CONTACT, ADDRESS).
2. Check it first (changes nothing):
   `node scripts/import-roster.mjs master-list.csv`
   It reports blank names, duplicates and phone numbers it could not read. Fix those in Excel and repeat.
3. Produce the import file:
   `node scripts/import-roster.mjs master-list.csv --out roster-import.sql`
4. Paste `roster-import.sql` into the Supabase SQL editor and run it. Re-running is safe.

Only NAME, CONTACT and ADDRESS (the village) are imported. **DOB, SEX and RESIDENCE are deliberately not**:
the app does not need them and holding less personal data is safer. Both the CSV and the generated SQL contain
personal data; they are git-ignored, so keep them off shared drives and chats and delete them after use.

## Who can do what

| Role | Can |
|---|---|
| desk | check in / out, count tags, see the **open** service only. No phone numbers, no history, no reports |
| sub_leader | see and work follow-ups, reports and contacts for **their own** sub-department |
| team_leader | everything in the department: open/close/reopen services, roster, all reports and follow-ups |
| admin | all of the above, plus accounts and the audit log |

Signing in alone grants nothing: no profile row means no access.

## Run the tests

```
npm install
npm run test:scripts                                   # import unit tests
PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/run.sh                  # needs any Postgres 15+
PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/20_import_roundtrip.sh
```

## Things to know

- **Closing a service is a leader action.** Desk operators cannot close it, so a service is never closed by accident
  mid-service. If the team leader is not at the desk, an admin can do it. `reopen_service()` undoes an accidental close
  as long as no follow-up has been worked on.
- **Late additions after close** (a leader adds a forgotten check-in to a closed service) do not create follow-ups.
  Record the sign-out at the same time.
- **Tags stay "outstanding"** in the report until they are recorded as returned (via the follow-up). A lost tag
  therefore keeps showing; tag counts at the desk are the separate safety net.
- **Tag count warning** triggers when the physical count differs from the expected by more than the larger of
  5 tags or 5% of the initial count (`settings` table: `tag_deviation_abs`, `tag_deviation_pct`). Count while
  check-ins are paused, otherwise someone mid-check-in will look like a discrepancy.
- **A minister's usual roles** start empty (the master list has none) and fill in automatically as they serve,
  so the check-in form pre-fills after their first visit. Leaders can edit them in `minister_roles`.
- The audit log keeps old and new values of contact rows, including phone numbers. It is readable by admins only.
