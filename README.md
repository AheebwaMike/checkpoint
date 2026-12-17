# Checkpoint

Check-in / check-out and accountability reports for the **Security NextGen** ministers.
Design: [`overview.md`](overview.md) (what and why) and [`ARCHITECTURE.md`](ARCHITECTURE.md) (how).

**Status:** the database, roster import and the PWA (login, desk screens, leader service controls, follow-ups) are
built and tested. Still to build: the attendance-reports screen (the data is already in the `v_…` views and
`report_attendance()`). Not yet run against a real Supabase project or real phones: that is the next step.

## What is in here

```
src/app/                  /  (redirects by role)   /desk   /lead
src/components/           AuthProvider, AppShell, LoginForm, FollowUps, ui
src/lib/offline/          on-device store + sync queue (unit tested), useDesk hook
src/lib/supabase/         client + typed calls
public/                   manifest, icons, sw.js (offline)
supabase/migrations/      0001_init.sql (schema, RLS, RPCs, reports), 0002_seed.sql
supabase/bootstrap_admin.sql   create the first admin (run once)
supabase/tests/           93 access/behaviour tests + import round-trip
scripts/                  roster import (CSV -> SQL), unit tested
e2e/                      phone-sized browser tests (desk, offline, leader) against a Supabase stand-in
```

## 1. Set up Supabase (once)

1. Create a Supabase project, in the region closest to Kampala if one is offered.
2. **Authentication > Sign In / Providers:** turn **off** "Allow new users to sign up".
3. **SQL editor:** run `supabase/migrations/0001_init.sql`, then `0002_seed.sql`.
4. **Authentication > Users > Add user > Create new user** for yourself and the team leader.
   Set a password and tick **Auto Confirm User**.
   *Why not email invites?* Supabase's built-in email sender only delivers to your own organisation's addresses
   and is limited to a couple of messages an hour, so password accounts are the dependable choice for the pilot.
   (Emailed codes work only after you configure your own SMTP service.)
5. Run `supabase/bootstrap_admin.sql` (put your email in it) to make yourself the first admin.
   After that, add accounts from the SQL editor while signed in as an admin, or ask me to add an admin screen:
   create the user in the dashboard (step 4), then `select public.admin_assign_profile('email', 'Name', 'desk');`
   Roles: `desk`, `sub_leader` (also pass the sub-department), `team_leader`, `admin`.
6. Confirm the real **roles** with the team leader. The seed only has placeholders
   (Registration, Welfare, Teacher under each of Lieutenants / Captains / Sergeants). Edit the `roles` table.
7. Import the master list (next section).

## 2. Import the master list

1. In Excel: **File > Save As > CSV UTF-8** (keep the headers NAME, DOB, SEX, RESIDENCE, CONTACT, ADDRESS).
2. Check it first (changes nothing): `node scripts/import-roster.mjs master-list.csv`
   It reports blank names, duplicates and phone numbers it could not read. Fix those in Excel and repeat.
3. Produce the import file: `node scripts/import-roster.mjs master-list.csv --out roster-import.sql`
4. Paste `roster-import.sql` into the Supabase SQL editor and run it. Re-running is safe.

Only NAME, CONTACT and ADDRESS (the village) are imported. **DOB, SEX and RESIDENCE are deliberately not**:
the app does not need them and holding less personal data is safer. Both the CSV and the generated SQL contain
personal data; they are git-ignored, so keep them off shared drives and chats and delete them after use.

## 3. Run the app

```
npm install
cp .env.example .env.local     # then fill in the two values from Supabase > Project Settings > API
npm run dev                    # http://localhost:3000
```

Use the **anon / publishable** key, never the `service_role` key. Access is enforced by the database rules, not the app.

**Deploy (for the phones):** the app must be served over **HTTPS** for installing and offline use. The simplest route
is Vercel: import the repository, add the same two environment variables in the project settings, deploy.
(`NEXT_PUBLIC_…` values are baked in at build time, so redeploy after changing them.)

## 4. Put it on the desk phones

1. Open the site in Chrome (Android) or Safari (iPhone), sign in, and open the **Desk** page **once with a connection**.
   Wait about ten seconds: that is when the phone stores the app and the roster for offline use.
2. **Android:** menu > *Install app* (or *Add to Home screen*). **iPhone:** Share > *Add to Home Screen*.
3. Before service, check the phone shows "Online · all saved" and the roster appears under *Check in*.

## Sunday checklist

- Team leader opens the service on `/lead` and enters the **tags in the box** (this is the starting count for tag counting).
- Keep the **paper forms running in parallel** for the pilot.
- Desk phones: sign in, open Desk, confirm the status bar is green.
- At the end: sign everyone out, make sure every desk phone says **"all saved"**, then the team leader closes the service.
  The summary shows who did not sign out and who kept a tag; the follow-ups appear below it with Call / WhatsApp buttons.
- If a phone shows a red **"Not recorded"** box, write those on paper and tell the team leader.

## Who can do what

| Role | Can |
|---|---|
| desk | check in / out, count tags, see the **open** service only. No phone numbers, no history, no reports |
| sub_leader | see and work follow-ups, reports and contacts for **their own** sub-department |
| team_leader | everything in the department: open/close/reopen services, roster, all reports and follow-ups |
| admin | all of the above, plus accounts and the audit log |

Signing in alone grants nothing: no profile row means no access.

## Tests

```
npm run typecheck
npm test                       # offline queue + error handling (26 tests)
npm run test:scripts           # roster import (9 tests)
PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/run.sh                  # needs any Postgres 15+
PGHOST=... PGPORT=... PGUSER=postgres supabase/tests/20_import_roundtrip.sh
```

Browser tests (optional): `npm i -D playwright && npx playwright install chromium`, build with
`NEXT_PUBLIC_SUPABASE_URL=https://mock.supabase.test NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=x npm run build`, `npm start -- -p 3100`,
then `node e2e/smoke.cjs http://localhost:3100 .`, `node e2e/desktop.cjs http://localhost:3100 .`, and `node e2e/lead.cjs http://localhost:3100 .`.
These use an in-memory stand-in for Supabase (`e2e/mock-supabase.cjs`); the real database rules are tested by the SQL suite.

## Things to know

- **Closing a service is a leader action.** Desk operators cannot close it, so a service is never closed by accident
  mid-service. `reopen_service()` undoes an accidental close while no follow-up has been worked on.
- **Late additions after close** (a leader adds a forgotten check-in to a closed service) do not create follow-ups.
- **Tags stay "outstanding"** until they are recorded as returned (via the follow-up). A lost tag keeps showing.
- **Tag count warning** triggers when the physical count differs from the expected by more than the larger of
  5 tags or 5% of the initial count (`settings`: `tag_deviation_abs`, `tag_deviation_pct`).
  Count while check-ins are paused, otherwise someone mid-check-in will look like a discrepancy.
- **A minister's usual roles** start empty (the master list has none) and fill in automatically as they serve,
  so the form pre-fills after their first visit.
- **Updating the app:** the phones pick up a new version the next time they open it with a connection.
  If you change `public/sw.js`, bump its `CACHE` name (and the matching one in `RegisterSW.tsx`).
- The audit log keeps old and new values of contact rows, including phone numbers. It is readable by admins only.
