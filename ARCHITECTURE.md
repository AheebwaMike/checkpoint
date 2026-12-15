# Checkpoint — Architecture

Companion to `overview.md`. This document describes how the system is built and why.

## 1. Guiding principles

1. **Desk speed first.** Every desk action is one or two taps.
2. **Never lose a check-in.** Local queue plus idempotent sync.
3. **Security in the database.** Access rules live in Postgres Row Level Security (RLS), not only in the UI.
4. **Least data.** Collect only what accountability and follow-up need.
5. **History is the stats.** Reports are queries over check-in records; no separate tracking.
6. **Multi-department ready, single-department shipped.** Departments, sub-departments and roles are data, not code.

## 2. Stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js (App Router) + Tailwind | Familiar stack, fast to build |
| PWA | Service worker + web manifest | Installable on phones, caches the app shell |
| Local storage | IndexedDB (via `idb` or Dexie) | Roster cache and offline write queue |
| Backend | Supabase (Postgres, Auth, RLS, Realtime) | Auth and RLS built in; no custom API for the pilot |
| Hosting | Vercel (frontend) + Supabase (region closest to Kampala) | Simple deploys, free/low tiers suffice |
| Reports | SQL views / RPC functions | Computed in the database |

## 3. System overview

```
 Desk phones / laptops (PWA)                 Leaders' phones / laptops (PWA)
 ┌─────────────────────────┐                 ┌─────────────────────────┐
 │ UI (Next.js)            │                 │ UI (Next.js)            │
 │ IndexedDB:              │                 │ Reports, follow-ups,    │
 │  - roster cache         │                 │ roster admin            │
 │  - pending-writes queue │                 └───────────┬─────────────┘
 └───────────┬─────────────┘                             │
             │  HTTPS (supabase-js)                      │
             ▼                                           ▼
        ┌────────────────────────────────────────────────────┐
        │ Supabase                                           │
        │  Auth (email magic link)                           │
        │  Postgres + RLS  ←── roles from `profiles`         │
        │  Realtime (live "who's in" across 3 devices)       │
        │  RPC functions (close_service, reports)            │
        └────────────────────────────────────────────────────┘
```

## 4. Data model

All primary keys are UUIDs. Check-in IDs are generated **on the client** so offline writes are idempotent.

### 4.1 Organisation structure

- `departments` (id, name) — v1 has one row: Security NextGen.
- `sub_departments` (id, department_id, name) — Lieutenants, Captains, Sergeants.
- `roles` (id, sub_department_id, name) — Registration, Welfare, Teacher, etc.

### 4.2 People

- `ministers` (id, full_name, status [active|inactive], import_key, created_at). `import_key` (normalised name + last 9 digits of phone) makes roster re-imports update rows instead of duplicating them.
- `minister_contacts` (minister_id PK/FK, phone, phone_alt, village) — **separate table so RLS can hide contact details from desk operators.** `village` comes from the master list's ADDRESS column. Phones are stored as `+256…`.
- `minister_roles` (minister_id, role_id) — a minister's *usual* roles; may span several sub-departments. Used to pre-fill the check-in form. The master list has no role information, so this starts empty and **fills itself** (trigger) as each role is served; leaders can prune it.

### 4.3 Staff accounts

- `profiles` (user_id → auth.users, display_name, app_role [desk|sub_leader|team_leader|admin], sub_department_id nullable)
  - `sub_department_id` is set for sub-department leaders and defines their scope.

### 4.4 Services and attendance

- `services` (id, department_id, service_date, type [thursday|sunday|event], title, status [open|closed], initial_tag_count, opened_by, closed_by, closed_at)
- `checkins` (id, service_id, minister_id, checked_in_at, checked_out_at nullable, tags_taken int default 0, tags_returned int default 0, recorded_in_by, recorded_out_by, source_device)
  - `UNIQUE (service_id, minister_id)` — one visit per minister per service. A second device attempting the same check-in is a no-op.
- `checkin_roles` (checkin_id, role_id) — the roles served that day; supports several roles and sub-departments in one visit.

### 4.5 Tag reconciliation

- `tag_counts` (id, service_id, counted_at, counted_by, tags_at_desk int, expected_at_desk int, deviation int, threshold int, flagged bool) — written only by `record_tag_count()` / `close_service()`, so the client cannot supply its own "expected" figure.
  - **Expected tags at desk** = `initial_tag_count − Σ(tags_taken − tags_returned)` over the service's check-ins at that moment.
  - **Deviation** = `expected_at_desk − tags_at_desk` (positive = tags missing).
  - **Flagged** when `|deviation| > greatest(tag_deviation_abs, ceil(tag_deviation_pct × initial_tag_count))`. Defaults: 5 tags or 5%, whichever is larger (lenient on purpose; tune after 2-3 services). A flagged count opens one `tag_count_mismatch` follow-up per service.

### 4.6 Follow-up

- `followups` (id, service_id, checkin_id nullable, reason [no_signout|tag_outstanding|tag_count_mismatch], status [open|contacted|resolved], note, handled_by, created_at, resolved_at)
  - `close_service()` creates **one follow-up per visit**: `no_signout` if the minister never signed out (the note records any tags taken), otherwise `tag_outstanding` if they signed out with tags unreturned. Unique per (visit, reason), so closing is idempotent.
  - `tag_count_mismatch` is service-level (no check-in).
  - Notes are appended with timestamp and author, so the history is kept.

### 4.7 Governance

- `audit_log` (id, actor, table_name, record_id, action, old_data jsonb, new_data jsonb, at) — populated by triggers on `checkins`, `ministers`, `minister_contacts`, `followups`, `profiles`.
- `settings` (key, value) — e.g. tag deviation threshold.

## 5. Access control (RLS)

Helper functions in a private `app` schema (`my_role()`, `my_sub_department()`, `is_leader()`, …) read from `profiles` as `SECURITY DEFINER`, so policies never recurse. A user with no active profile can read and do nothing. Policy summary:

| Table | Desk | Sub-leader | Team leader | Admin |
|---|---|---|---|---|
| `ministers` | read (name, status) | read | read/write | read/write |
| `minister_contacts` | **none** | read (own sub-dept's ministers) | read/write | read/write |
| `minister_roles`, roles, sub_departments, settings | read | read | read/write | read/write |
| `services` | read **open** service only | read | read/write | read/write |
| `checkins`, `checkin_roles` | read/insert/update **open service only** (identity fields locked, no delete); role rows limited likewise | read own sub-dept (visits with one of its roles; only that sub-dept's role rows) | full | full |
| `tag_counts` | none (uses `record_tag_count()`) | read | read | read |
| `followups` | none | read own sub-dept; work via `update_followup()` | full | full |
| `profiles` | own row | own row | read all | full |
| `audit_log` | none | none | none | read (append-only; nobody can edit or delete) |

Notes:

- Desk operators cannot read history of closed services, so even a compromised desk account exposes little.
- "Own sub-dept" for a minister who belongs to several sub-departments means any overlap with the leader's sub-department.
- Reports are exposed through SQL views/functions with `security_invoker` so RLS still applies.
- Editing a check-in after the service is closed is allowed only to team leader/admin and is always audited.
- Signing in grants nothing: accounts are invited (public sign-up off) and then given a role by an admin via `admin_assign_profile()`.

### 5.1 RPC functions (the app's write path)

| Function | Who | Purpose |
|---|---|---|
| `check_in(id, service, minister, role_ids[], tags, at, device)` | desk, leaders | Idempotent; first check-in wins; clamps future device clocks; needs ≥1 role; trigger learns usual roles |
| `check_out(checkin, tags_returned, at)` | desk, leaders | Idempotent; first sign-out wins; default = all tags returned |
| `record_tag_count(service, counted)` | desk, leaders | Computes expected/deviation server-side; flags and opens a follow-up if off |
| `open_service(type, initial_tags, title, date, dept)` | leaders | One open service per department; date defaults to today in Africa/Kampala |
| `close_service(service, final_tag_count?)` | leaders | Atomic; creates follow-ups; returns a summary |
| `reopen_service(service)` | leaders | Undo an accidental close, only while no follow-up has been worked on |
| `update_followup(id, status, note, tags_returned?)` | leaders; sub-leaders in scope | Appends a stamped note; records late-returned tags |
| `admin_assign_profile(email, name, role, sub_dept, active)` | admin | Grant, change or deactivate access |

Errors begin with a stable code (`service_not_open`, `no_role`, `not_allowed`, …) so the client can react without parsing prose.

## 6. Key flows

### 6.1 Check-in
1. Desk searches the cached roster (client-side, instant) and taps a name.
2. Form pre-fills usual roles from `minister_roles`; operator adjusts and enters tags taken.
3. Client generates the `checkin.id`, writes to IndexedDB queue, updates the UI optimistically, and syncs.
4. Server insert uses `ON CONFLICT (service_id, minister_id) DO NOTHING`.

### 6.2 Check-out
1. "Currently in" list is `checkins` where `checked_out_at IS NULL`, kept live via Realtime plus local state.
2. Operator taps a name, sets `tags_returned` (all / partial / none), and sets `checked_out_at`.
3. If `tags_returned < tags_taken`, the row is shown with a "tag outstanding" marker immediately.

### 6.3 Tag count check (any time T)
Operator or leader enters the physical tag count; the server computes expected vs. actual and flags deviations. A flagged count surfaces a banner for the team leader.

### 6.4 Close service (RPC `close_service(service_id)`)
Atomic function that:
1. Sets service status to closed.
2. Creates `followups` for every check-in with no check-out (`no_signout`) and every check-in with `tags_returned < tags_taken` (`tag_outstanding`).
3. Records a final reconciliation comparing `initial_tag_count` to the tags accounted for.

### 6.5 Follow-up
Leaders open the queue, see the minister, reason, and phone (leaders only), contact them, and record the outcome. Resolving a tag-outstanding item updates `tags_returned` on the original check-in (audited).

## 7. Offline and sync

How the desk app stays correct with a bad connection (all in `src/lib/offline/`, unit tested in `sync.test.ts`):

- **Two stores on the phone (IndexedDB):** the *snapshot* (roster, roles, usual roles, open service, and the server's check-ins as last fetched) and the *queue* (changes made on this phone that the server has not confirmed). **The screen always shows snapshot + queue** (`applyQueue`), so a check-in appears instantly, survives a reload, a closed tab or a flat battery, and is marked "Sending" until confirmed.
- **Write path:** a tap creates a queue item with a client-generated visit id and returns immediately. A single sync loop sends queue items oldest-first. A lost connection or expired login **stops the run and keeps everything**; a refusal by the server (for example `service_not_open`) is marked on that item, shown on the desk as "Not recorded: write these on paper", and does not block the items behind it.
- **Confirmed changes are written into the local snapshot immediately**, so the screen never falls back to an older picture while waiting for the next refresh. (Found by the browser test; covered by a regression test.)
- **Idempotency:** the database functions return the existing row on a replay, so a retry after a dropped reply is harmless, and only one sync loop runs at a time.
- **Two devices, same minister:** the first check-in wins. If our visit id lost, the local record follows the server's, and any later sign-out from this phone is re-pointed at the real visit (or looked up by person if the id is unknown).
- **Refresh:** the snapshot is re-fetched on start-up, on reconnect, when the app comes back to the foreground, at most every 15 s while open, and when Realtime reports a change from another desk device.
- **What needs a connection:** tag counts (the server does the arithmetic) and the leader actions (open/close service, follow-ups). Everything on the check-in/out path works offline.
- **Installable and offline-capable (`public/sw.js` + `RegisterSW`):** after the first online visit the app stores its own pages and scripts. Supabase calls are never cached; data goes only through the queue above.
- **Signing out clears the phone** (roster and queue), after a warning if unsent changes would be lost, so a shared phone never shows the previous person's roster.
- **Limits, stated honestly:** a phone that has never loaded the roster cannot look anyone up while offline, so open the app online once (and wait a few seconds) before service. Changes that reach the server after a leader has closed the service are refused (`service_not_open`) and must be added by a leader, so desk phones should show "all saved" before the close.

## 8. Reports (v1)

All are SQL views/functions scoped by RLS:

Built as `v_…` views and one function (all `security_invoker`, so a sub-leader automatically sees only their own people):

1. **Follow-up queue** (`v_followup_queue`) — every open item with minister, phone, village, tags and days since the service.
2. **Outstanding tags** (`v_outstanding_tags`) — per minister, tags taken minus returned across closed services; stays until the tags are recorded as returned.
3. **No sign-outs** (`v_no_signouts`) — per minister, with attendance count for context.
4. **Attendance consistency** (`report_attendance(from, to, type)`) — attended ÷ closed services held in the period, per minister, last attended, no-sign-outs. Use the date range so newer ministers are not penalised for services before they joined.
5. **Attendance by sub-department** (`v_attendance_by_subdept`) — ministers per sub-department per service.
6. **Repeat issues** (`v_repeat_issues`) — two or more follow-ups in the last 90 days, for care rather than blame.
7. **Tag reconciliation log** (`v_tag_reconciliation`) — counts and deviations per service.

Exports (CSV) available to team leader/admin only.

## 9. Security and privacy

- Individual staff accounts (no shared logins), invited by an admin with public sign-up off. Sign-in is email + password (works with no email service) or an emailed code. Sign-out wipes the phone's local copy.
- Phone numbers stored only in `minister_contacts`, readable by leaders only.
- HTTPS everywhere; Supabase service-role key never shipped to the client.
- Audit log for edits to attendance and contacts.
- Data minimisation: no photos, no street addresses. The master list also holds DOB, SEX and RESIDENCE; **these are deliberately not imported** (the app does not need them, and birth dates may belong to minors). Only the village (ADDRESS) is kept, for follow-up, and only leaders can see it. The audit log stores old/new values of contact rows, so it is admin-only and append-only.
- To be defined with church leadership: retention period, and a short notice to ministers explaining what is stored and why.
- Regular backups (Supabase daily backups) and a documented restore procedure.

## 10. Repository structure

```
checkpoint/
├─ overview.md
├─ ARCHITECTURE.md
├─ supabase/
│  ├─ migrations/        # 0001_init (schema, RLS, RPCs, reports), 0002_seed
│  ├─ bootstrap_admin.sql
│  └─ tests/             # 93 access/behaviour tests, import round-trip, test-only shim
├─ src/
│  ├─ app/               # /  (redirect by role), /desk, /lead
│  ├─ components/        # AuthProvider, AppShell, LoginForm, FollowUps, ui
│  └─ lib/
│     ├─ supabase/       # client + typed calls to the database functions
│     ├─ offline/        # IndexedDB store, sync queue (tested), useDesk hook
│     └─ errors.ts       # network / auth / business error classes (tested)
├─ e2e/                  # phone-sized browser tests against a Supabase stand-in
├─ scripts/
│  ├─ import-roster.mjs  # master-list CSV → dry-run report + import SQL
│  └─ roster-lib.mjs     # parsing, phone clean-up (unit tested)
└─ public/               # manifest, icons, sw.js
```

## 11. Roster import

The master list (exported from Excel as CSV UTF-8) has the headers `NAME, DOB, SEX, RESIDENCE, CONTACT, ADDRESS`. `scripts/import-roster.mjs` reads only NAME, CONTACT and ADDRESS (village) and writes a single SQL file that is pasted into the Supabase SQL editor; no API keys are needed.

- **Dry run by default:** reports blank names, duplicates (same name and phone), unreadable phone numbers, ministers without a phone, and numbers shared by several people, so the team leader can fix the Excel file first.
- **Phones** are normalised to `+256…`; a cell with two numbers fills `phone` and `phone_alt`.
- **Idempotent:** re-running updates existing rows (matched on `import_key`), never duplicates, and never reactivates someone deactivated in the app. Ministers removed from a newer list are left alone.
- The list has no sub-department or role column, so usual roles are learned from check-ins (see 4.2).

## 12. Delivery plan (pilot week)

| Days | Work | Status |
|---|---|---|
| 1-2 | Supabase project, migrations, RLS, auth and profiles, roster import | Code done and tested; **needs your Supabase project** |
| 3-4 | Desk UI: check-in, check-out, tag count, offline queue, realtime | Done (browser-tested against a stand-in) |
| 5 | Leader screens: open/close service, follow-ups | Done; **attendance reports screen still to build** (data is in the `v_…` views) |
| 6 | Mock service on real phones with 3 devices; fix issues | Not started: needs the real project and real phones |
| 7 | Deploy, install on desk phones, brief the desk team; paper forms run in parallel | Not started |

## 13. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Connectivity drops on Sunday | Offline queue, roster cache, paper forms in parallel |
| Desk slowed by too many taps | Pre-filled roles, client-side search, test with real operators on day 6 |
| Duplicate check-ins from 3 devices | Unique constraint + idempotent client IDs |
| Wrong data access by leaders | RLS tested with one account per role before launch |
| Master list quality (duplicates, spelling) | Dry-run import and team leader review |
| Tag count deviation threshold set badly | Configurable setting; start with a lenient value and tune after 2-3 services |
| Privacy concerns about phone numbers | Leader-only access, audit log, notice and retention policy agreed with leadership |

## 14. Decisions to confirm

Decided:

- Backend is Supabase (Postgres + RLS).
- Tag warning threshold: the larger of an absolute number (5) and a percentage (5%) of the initial count; both live in `settings`.
- Only leaders and admins close a service (so it is never closed by accident mid-service); a close can be undone while no follow-up has been worked.

Still open:

- Real list of roles per sub-department (the seed holds placeholders).
- Retention period for attendance history and contacts, and who approves deletion.
- Whether ministers are told, in a short notice, what is stored and why.
- Whether the desk needs a PIN-based quick login for shared devices.
