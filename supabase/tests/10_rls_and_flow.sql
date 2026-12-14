-- Behaviour + access tests. Run after the shim and migrations (see supabase/tests/run.sh).
-- Each section logs to t.results; the script fails at the end if anything failed.
\set ON_ERROR_STOP on
\o /dev/null

create schema t;
create table t.results (name text, ok boolean, detail text);
grant usage on schema t to authenticated, anon;
grant all on t.results to authenticated, anon;

create function t.login(p_uid uuid) returns void language sql as
  $$ select set_config('request.jwt.claim.sub', p_uid::text, false); $$;
create function t.check(p_name text, p_ok boolean, p_detail text default null) returns void language sql as
  $$ insert into t.results values (p_name, coalesce(p_ok, false), p_detail); $$;
create function t.n(p_sql text) returns bigint language plpgsql as $$
declare n bigint; begin execute 'select count(*) from (' || p_sql || ') x' into n; return n; end $$;
create function t.rows_affected(p_sql text) returns integer language plpgsql as $$
declare n integer; begin execute p_sql; get diagnostics n = row_count; return n; end $$;
create function t.expect_error(p_name text, p_sql text, p_pattern text) returns void language plpgsql as $$
declare msg text;
begin
  begin
    execute p_sql;
    insert into t.results values (p_name, false, 'expected an error but the statement succeeded');
    return;
  exception when others then msg := sqlerrm;
  end;
  insert into t.results values (p_name, msg ilike '%' || p_pattern || '%', msg);
end $$;
grant execute on all functions in schema t to authenticated, anon;

-- ---------------------------------------------------------------- fixtures
\set admin  '00000000-0000-0000-0000-0000000000a1'
\set tl     '00000000-0000-0000-0000-0000000000a2'
\set sl     '00000000-0000-0000-0000-0000000000a3'
\set d1     '00000000-0000-0000-0000-0000000000a4'
\set d2     '00000000-0000-0000-0000-0000000000a5'
\set nobody '00000000-0000-0000-0000-0000000000a6'
\set retired '00000000-0000-0000-0000-0000000000a7'
\set newdesk '00000000-0000-0000-0000-0000000000a8'

\set m1 '10000000-0000-0000-0000-000000000001'
\set m2 '10000000-0000-0000-0000-000000000002'
\set m3 '10000000-0000-0000-0000-000000000003'
\set m4 '10000000-0000-0000-0000-000000000004'
\set m5 '10000000-0000-0000-0000-000000000005'
\set m6 '10000000-0000-0000-0000-000000000006'
\set m7 '10000000-0000-0000-0000-000000000007'

\set c1 '20000000-0000-0000-0000-000000000001'
\set c2 '20000000-0000-0000-0000-000000000002'
\set c3 '20000000-0000-0000-0000-000000000003'
\set c4 '20000000-0000-0000-0000-000000000004'
\set c5 '20000000-0000-0000-0000-000000000005'
\set c6 '20000000-0000-0000-0000-000000000006'

select r.id as cap_reg from roles r join sub_departments s on s.id = r.sub_department_id where s.name = 'Captains' and r.name = 'Registration' \gset
select r.id as cap_wel from roles r join sub_departments s on s.id = r.sub_department_id where s.name = 'Captains' and r.name = 'Welfare' \gset
select r.id as cap_tea from roles r join sub_departments s on s.id = r.sub_department_id where s.name = 'Captains' and r.name = 'Teacher' \gset
select r.id as lt_wel  from roles r join sub_departments s on s.id = r.sub_department_id where s.name = 'Lieutenants' and r.name = 'Welfare' \gset
select r.id as sg_reg  from roles r join sub_departments s on s.id = r.sub_department_id where s.name = 'Sergeants' and r.name = 'Registration' \gset
select id as cap_sd from sub_departments where name = 'Captains' \gset

insert into auth.users (id, email) values
  (:'admin', 'admin@example.org'), (:'tl', 'tl@example.org'), (:'sl', 'sl@example.org'),
  (:'d1', 'd1@example.org'), (:'d2', 'd2@example.org'), (:'nobody', 'nobody@example.org'),
  (:'retired', 'retired@example.org'), (:'newdesk', 'newdesk@example.org');

insert into profiles (user_id, display_name, app_role, sub_department_id, active) values
  (:'admin', 'Admin One', 'admin', null, true),
  (:'tl', 'Team Leader', 'team_leader', null, true),
  (:'sl', 'Captains Lead', 'sub_leader', :'cap_sd', true),
  (:'d1', 'Desk One', 'desk', null, true),
  (:'d2', 'Desk Two', 'desk', null, true),
  (:'retired', 'Retired Desk', 'desk', null, false);

insert into ministers (id, full_name) values
  (:'m1', 'Test Minister One'), (:'m2', 'Test Minister Two'), (:'m3', 'Test Minister Three'),
  (:'m4', 'Test Minister Four'), (:'m5', 'Test Minister Five'), (:'m6', 'Test Minister Six');
insert into ministers (id, full_name, status) values (:'m7', 'Test Minister Inactive', 'inactive');
insert into minister_contacts (minister_id, phone, village)
select id, '+2567000000' || right(id::text, 2), 'Testville' from ministers;

set role authenticated;

-- ------------------------------------------------- A. access boundaries
select t.login(:'nobody');
select t.check('A1 signed-in user without a profile sees no ministers', t.n('select 1 from ministers') = 0);
select t.check('A2 ... and no services', t.n('select 1 from services') = 0);
select t.expect_error('A3 ... and cannot open a service', $$select public.open_service('sunday', 10)$$, 'not_allowed');

select t.login(:'retired');
select t.check('A4 deactivated staff see nothing', t.n('select 1 from ministers') = 0);

select t.login(:'d1');
select t.check('A5 desk can read the roster', t.n('select 1 from ministers') = 7);
select t.check('A6 desk cannot read contact details', t.n('select 1 from minister_contacts') = 0);
select t.check('A7 desk cannot read the audit log', t.n('select 1 from audit_log') = 0);
select t.check('A8 desk sees only their own profile', t.n('select 1 from profiles') = 1);
select t.expect_error('A9 desk cannot open a service', $$select public.open_service('sunday', 10)$$, 'not_allowed');
select t.expect_error('A10 desk cannot add ministers', $$insert into ministers (full_name) values ('Sneaky')$$, 'row-level security');
select t.check('A11 desk cannot promote themselves',
  t.rows_affected($$update profiles set app_role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a4'$$) = 0);
select t.expect_error('A12 desk cannot create profiles', $$insert into profiles (user_id, display_name, app_role) values ('00000000-0000-0000-0000-0000000000a6', 'x', 'admin')$$, 'row-level security');

select t.login(:'sl');
select t.expect_error('A13 sub-leader cannot open a service', $$select public.open_service('sunday', 10)$$, 'not_allowed');
select t.expect_error('A14 sub-leader cannot change the roster', $$insert into ministers (full_name) values ('Sneaky')$$, 'row-level security');

-- ------------------------------------------------- B. open a service
select t.login(:'tl');
select (public.open_service('sunday', 100, 'Sunday Service')).id as svc \gset
select t.check('B1 team leader opens a service', :'svc' is not null);
select t.expect_error('B2 only one open service at a time', $$select public.open_service('thursday', 50)$$, 'service_already_open');
select t.check('B3 service date is set', (select service_date from services where id = :'svc') is not null);

select t.login(:'d1');
select t.check('B4 desk sees the open service', t.n('select 1 from services') = 1);

-- ------------------------------------------------- C. check-in / check-out
select t.login(:'d1');
select public.check_in(:'c1', :'svc', :'m1', array[:'cap_reg', :'lt_wel']::uuid[], 2, now(), 'phone-1');
select public.check_in(:'c2', :'svc', :'m2', array[:'cap_wel']::uuid[], 1, now(), 'phone-1');
select public.check_in(:'c3', :'svc', :'m3', array[:'sg_reg']::uuid[], 1, now(), 'phone-1');
select public.check_in(:'c4', :'svc', :'m4', array[:'cap_reg']::uuid[], 0, now(), 'phone-1');
select public.check_in(:'c5', :'svc', :'m5', array[:'cap_tea']::uuid[], 1, now() + interval '1 day', 'phone-1');
select t.check('C1 five ministers checked in', t.n('select 1 from checkins') = 5);

-- replay of the same queued operation (offline retry) and a second device
select public.check_in(:'c1', :'svc', :'m1', array[:'cap_reg', :'lt_wel']::uuid[], 2, now(), 'phone-1');
select public.check_in('20000000-0000-0000-0000-0000000000ff', :'svc', :'m1', array[:'cap_wel']::uuid[], 9, now(), 'phone-2');
select t.check('C2 replay / second device does not duplicate the visit', t.n('select 1 from checkins') = 5);
select t.check('C3 first check-in wins (tags unchanged)', (select tags_taken from checkins where id = :'c1') = 2);
select t.check('C4 the roles of a duplicate are not merged in', t.n('select 1 from checkin_roles where checkin_id = ''' || :'c1' || '''') = 2);
select t.check('C5 recorder is stamped from the login', (select recorded_in_by from checkins where id = :'c1') = :'d1'::uuid);
select t.check('C6 a future device clock is clamped', (select checked_in_at from checkins where id = :'c5') <= now());

select t.expect_error('C7 at least one role is required', format($$select public.check_in(gen_random_uuid(), %L, %L, '{}'::uuid[], 0)$$, :'svc', :'m6'), 'no_role');
select t.expect_error('C8 inactive ministers cannot check in', format($$select public.check_in(gen_random_uuid(), %L, %L, array[%L]::uuid[], 0)$$, :'svc', :'m7', :'cap_reg'), 'minister_not_found');

-- check-out: m4 none taken; m1 returns 1 of 2; m2 returns all; m3 and m5 stay in
select public.check_out(:'c4', null, now() - interval '5 hours');
select public.check_out(:'c1', 1);
select public.check_out(:'c2');
select public.check_out(:'c2', 0);
select t.check('C9 sign-out before sign-in is clamped', (select checked_out_at from checkins where id = :'c4') = (select checked_in_at from checkins where id = :'c4'));
select t.check('C10 partial return recorded', (select tags_returned from checkins where id = :'c1') = 1);
select t.check('C11 default return = all tags taken', (select tags_returned from checkins where id = :'c2') = 1);
select t.check('C12 first sign-out wins (replay is a no-op)', (select tags_returned from checkins where id = :'c2') = 1);
select t.expect_error('C13 cannot return more tags than taken', format($$select public.check_out(%L, 5)$$, :'c3'), 'returned_not_more_than_taken');
select t.expect_error('C14 desk cannot move a visit to another minister', format($$update checkins set minister_id = %L where id = %L$$, :'m6', :'c3'), 'only change tags');
select t.check('C15 desk cannot delete visits', t.rows_affected(format($$delete from checkins where id = %L$$, :'c3')) = 0);

reset role;
select t.check('C16 roles served become usual roles',
  (select count(*) from minister_roles where minister_id = :'m1') = 2
  and (select count(*) from minister_roles where minister_id = :'m3') = 1);
set role authenticated;

-- ------------------------------------------------- D. tag count
select t.login(:'d2');
-- initial 100, taken 5, returned 2 -> 3 out -> expected 97
select (public.record_tag_count(:'svc', 97)).deviation as dev_ok \gset
select t.check('D1 matching count has zero deviation', :dev_ok = 0);
select (public.record_tag_count(:'svc', 80)).flagged as flagged_off \gset
select t.check('D3 a count far off is flagged', :'flagged_off'::boolean);
select public.record_tag_count(:'svc', 80);
select t.expect_error('D4 desk cannot write tag counts directly', format($$insert into tag_counts (service_id, tags_at_desk, expected_at_desk, deviation, threshold, flagged) values (%L, 1, 1, 0, 5, false)$$, :'svc'), 'permission denied');

select t.login(:'sl');
select t.expect_error('D5 sub-leader cannot record tag counts', format($$select public.record_tag_count(%L, 90)$$, :'svc'), 'not_allowed');

select t.login(:'tl');
select t.check('D6 repeated bad counts raise only one open mismatch follow-up',
  t.n('select 1 from followups where reason = ''tag_count_mismatch''') = 1);

-- ------------------------------------------------- F. sub-leader scope (before the close)
-- (follow-ups do not exist yet; scope of check-ins and contacts is checked now)
select t.login(:'sl');
select t.check('F1 sub-leader sees only Captains visits', t.n('select 1 from checkins') = 4);
select t.check('F2 ... and only Captains role rows', t.n('select 1 from checkin_roles') = 4);
select t.check('F3 ... and contacts of Captains ministers only', t.n('select 1 from minister_contacts') = 4);
select t.check('F4 ... and no audit log', t.n('select 1 from audit_log') = 0);
select t.check('F5 report_attendance is limited to their own people', t.n('select 1 from public.report_attendance()') = 4);

-- ------------------------------------------------- E. close the service
select t.login(:'d1');
select t.expect_error('E1 desk cannot close a service', format($$select public.close_service(%L)$$, :'svc'), 'not_allowed');

select t.login(:'tl');
select public.close_service(:'svc', 96) as closed \gset
select t.check('E2 close reports 2 no-sign-outs', (:'closed'::jsonb ->> 'no_signout')::int = 2, :'closed');
select t.check('E3 close reports 1 tag-outstanding', (:'closed'::jsonb ->> 'tag_outstanding')::int = 1);
select t.check('E4 close reports 3 tags still out', (:'closed'::jsonb ->> 'tags_outstanding_total')::int = 3);
select t.check('E5 close with a near-correct final count is not flagged', not ((:'closed'::jsonb -> 'final_count' ->> 'flagged')::boolean));
select t.check('E6 three visit follow-ups + one mismatch exist', t.n('select 1 from followups') = 4);
select t.expect_error('E7 closing twice is refused', format($$select public.close_service(%L)$$, :'svc'), 'already_closed');

select t.login(:'d1');
select t.check('E9 desk no longer sees the closed service', t.n('select 1 from services') = 0);
select t.check('E10 desk no longer sees its check-ins', t.n('select 1 from checkins') = 0);
select t.expect_error('E11 desk cannot check in after close', format($$select public.check_in(gen_random_uuid(), %L, %L, array[%L]::uuid[], 0)$$, :'svc', :'m6', :'cap_reg'), 'service_not_open');
select t.expect_error('E12 desk cannot sign out after close', format($$select public.check_out(%L)$$, :'c3'), 'checkin_not_found');
select t.check('E13 desk cannot see follow-ups', t.n('select 1 from followups') = 0);
select t.check('E14 desk cannot see reports', t.n('select 1 from public.v_followup_queue') = 0
  and t.n('select 1 from public.v_outstanding_tags') = 0);

-- ------------------------------------------------- G. sub-leader follow-ups
select t.login(:'sl');
select t.check('G1 sub-leader sees follow-ups for their own people only', t.n('select 1 from followups') = 2);
select f.id as f_m5 from followups f where f.checkin_id = :'c5' \gset
reset role;  -- the sub-leader (rightly) cannot see this row, so look its id up as superuser
select f.id as f_m3 from followups f where f.checkin_id = :'c3' \gset
set role authenticated;
select (public.update_followup(:'f_m5', 'contacted', 'Phoned, will bring tag Thursday')).status as st \gset
select t.check('G2 sub-leader can work a follow-up in scope', :'st' = 'contacted');
select t.check('G3 note is stamped with author', (select note from followups where id = :'f_m5') like '%Captains Lead%Phoned%');
select t.expect_error('G4 sub-leader cannot touch other sub-departments', format($$select public.update_followup(%L, 'resolved', 'x')$$, :'f_m3'), 'not_allowed');
select t.check('G5 sub-leader cannot edit follow-ups directly', t.rows_affected(format($$update followups set status = 'resolved' where id = %L$$, :'f_m5')) = 0);

-- ------------------------------------------------- H. team leader resolves + reports
select t.login(:'tl');
select f.id as f_m1 from followups f where f.checkin_id = :'c1' \gset
select t.check('H1 outstanding tags before resolution = 3', (select sum(tags_outstanding) from v_outstanding_tags) = 3);
select public.update_followup(:'f_m1', 'resolved', 'Returned the second tag', 2);
select t.check('H2 resolving records the returned tag', (select tags_returned from checkins where id = :'c1') = 2);
select t.check('H3 resolution stamps time and handler', (select resolved_at is not null and handled_by = :'tl'::uuid from followups where id = :'f_m1'));
select t.check('H4 outstanding tags now 2 (m3 + m5)', (select sum(tags_outstanding) from v_outstanding_tags) = 2);
select t.check('H5 leaders see phone numbers in the queue', t.n('select 1 from v_followup_queue where phone is not null') >= 3);
select t.check('H6 no-sign-out report lists m3 and m5', t.n('select 1 from v_no_signouts') = 2);
select t.check('H7 attendance report covers all active ministers', t.n('select 1 from public.report_attendance()') = 6);
select t.check('H8 attendance pct is 100 for attendees, 0 for absentees',
  (select attendance_pct from public.report_attendance() where full_name = 'Test Minister One') = 100
  and (select attendance_pct from public.report_attendance() where full_name = 'Test Minister Six') = 0);
select t.check('H9 per-sub-department attendance',
  (select ministers_checked_in from v_attendance_by_subdept where sub_department = 'Captains') = 4
  and (select ministers_checked_in from v_attendance_by_subdept where sub_department = 'Sergeants') = 1
  and (select ministers_checked_in from v_attendance_by_subdept where sub_department = 'Lieutenants') = 1);
select t.check('H10 tag reconciliation log has 4 counts, 2 flagged',
  t.n('select 1 from v_tag_reconciliation') = 4 and t.n('select 1 from v_tag_reconciliation where flagged') = 2);
select t.check('H11 no repeat offenders after a single service', t.n('select 1 from v_repeat_issues') = 0);

-- ------------------------------------------------- I. reopen
select t.expect_error('I1 cannot reopen once follow-ups were worked', format($$select public.reopen_service(%L)$$, :'svc'), 'followups_in_progress');

select (public.open_service('thursday', 50, 'Thursday', current_date + 3)).id as svc2 \gset
select t.login(:'d1');
select public.check_in('20000000-0000-0000-0000-000000000006', :'svc2', :'m1', array[:'cap_reg']::uuid[], 1);
select t.login(:'tl');
select public.close_service(:'svc2');
select t.check('I2 accidental close made a follow-up', t.n(format('select 1 from followups where service_id = %L', :'svc2')) = 1);
select public.reopen_service(:'svc2');
select t.expect_error('I3 an open service cannot be reopened again', format($$select public.reopen_service(%L)$$, :'svc2'), 'not_closed');
select t.check('I4 reopen removes the untouched follow-ups', t.n(format('select 1 from followups where service_id = %L', :'svc2')) = 0);
select t.login(:'d1');
select t.check('I5 desk can work again after reopen', t.n('select 1 from checkins') = 1);
select public.check_out('20000000-0000-0000-0000-000000000006', 1);
select t.login(:'tl');
select public.close_service(:'svc2');
select t.check('I6 clean close creates no follow-ups', t.n(format('select 1 from followups where service_id = %L', :'svc2')) = 0);

-- ------------------------------------------------- J. audit trail
select t.login(:'admin');
select t.check('J1 admin can read the audit log', t.n('select 1 from audit_log') > 20);
select t.check('J2 the follow-up resolution is attributed to the team leader',
  t.n(format($$select 1 from audit_log where table_name = 'checkins' and action = 'UPDATE' and actor = %L$$, :'tl')) >= 1);
select t.expect_error('J3 audit log cannot be edited', $$update audit_log set action = 'x'$$, 'permission denied');
select t.expect_error('J4 audit log cannot be deleted from', $$delete from audit_log$$, 'permission denied');
select t.login(:'tl');
select t.check('J5 team leader (non-admin) cannot read the audit log', t.n('select 1 from audit_log') = 0);

-- ------------------------------------------------- K. admin account management
select t.login(:'tl');
select t.expect_error('K1 team leader cannot assign roles', $$select public.admin_assign_profile('newdesk@example.org', 'New Desk', 'desk')$$, 'not_allowed');
select t.login(:'admin');
select t.expect_error('K2 unknown email is refused', $$select public.admin_assign_profile('ghost@example.org', 'Ghost', 'desk')$$, 'user_not_found');
select t.expect_error('K3 a sub-leader needs a sub-department', $$select public.admin_assign_profile('newdesk@example.org', 'New Desk', 'sub_leader')$$, 'sub_leader_needs_sub_department');
select public.admin_assign_profile('newdesk@example.org', 'New Desk', 'desk');
select t.login(:'newdesk');
select t.check('K4 a newly assigned desk account can read the roster', t.n('select 1 from ministers') = 7);
select t.login(:'admin');
select public.admin_assign_profile('newdesk@example.org', 'New Desk', 'desk', null, false);
select t.login(:'newdesk');
select t.check('K5 deactivating an account cuts access immediately', t.n('select 1 from ministers') = 0);

-- ------------------------------------------------- L. platform wiring
reset role;
select t.check('L1 anon has no table privileges', not exists (
  select 1 from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public'));
select t.check('L2 anon cannot execute the RPCs', not has_function_privilege('anon', 'public.check_in(uuid,uuid,uuid,uuid[],integer,timestamptz,text)', 'execute'));
select t.check('L3 realtime publishes check-ins', exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'checkins'));
select t.check('L4 every public table has RLS on', not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity));

-- ------------------------------------------------- summary
\o
select count(*) as total, count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from t.results;
select name, detail from t.results where not ok;
do $$ begin
  if exists (select 1 from t.results where not ok) then raise exception 'TESTS FAILED'; end if;
end $$;
