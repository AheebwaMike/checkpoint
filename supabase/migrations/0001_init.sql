-- =====================================================================
-- checkpoint — initial schema, access rules (RLS), RPCs and reports
-- Target: Supabase (Postgres 15+). See ARCHITECTURE.md.
-- =====================================================================

-- Private helper schema: not exposed through the Supabase API.
create schema if not exists app;

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
create type public.app_role        as enum ('desk', 'sub_leader', 'team_leader', 'admin');
create type public.service_type    as enum ('thursday', 'sunday', 'event');
create type public.service_status  as enum ('open', 'closed');
create type public.minister_status as enum ('active', 'inactive');
create type public.followup_reason as enum ('no_signout', 'tag_outstanding', 'tag_count_mismatch');
create type public.followup_status as enum ('open', 'contacted', 'resolved');

-- ---------------------------------------------------------------------
-- Organisation structure (data, not code: other departments = more rows)
-- ---------------------------------------------------------------------
create table public.departments (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  created_at timestamptz not null default now()
);

create table public.sub_departments (
  id            uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments(id) on delete restrict,
  name          text not null,
  unique (department_id, name)
);

create table public.roles (
  id                uuid primary key default gen_random_uuid(),
  sub_department_id uuid not null references public.sub_departments(id) on delete restrict,
  name              text not null,
  unique (sub_department_id, name)
);

-- ---------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------
create table public.ministers (
  id         uuid primary key default gen_random_uuid(),
  full_name  text not null check (length(trim(full_name)) > 0),
  status     public.minister_status not null default 'active',
  import_key text unique,            -- makes roster re-imports idempotent
  created_at timestamptz not null default now()
);

-- Contact details live apart so RLS can hide them from desk operators.
create table public.minister_contacts (
  minister_id uuid primary key references public.ministers(id) on delete cascade,
  phone       text,
  phone_alt   text,
  village     text
);

-- A minister's usual roles (pre-fills the check-in form). May span sub-departments.
create table public.minister_roles (
  minister_id uuid not null references public.ministers(id) on delete cascade,
  role_id     uuid not null references public.roles(id) on delete cascade,
  primary key (minister_id, role_id)
);

-- ---------------------------------------------------------------------
-- Staff accounts (people who log in). Signing in alone grants nothing:
-- no profile row = no access to anything.
-- ---------------------------------------------------------------------
create table public.profiles (
  user_id           uuid primary key references auth.users(id) on delete cascade,
  display_name      text not null,
  app_role          public.app_role not null default 'desk',
  sub_department_id uuid references public.sub_departments(id),
  active            boolean not null default true,
  created_at        timestamptz not null default now(),
  constraint sub_leader_needs_sub_department
    check (app_role <> 'sub_leader' or sub_department_id is not null)
);

create table public.settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Services and attendance
-- ---------------------------------------------------------------------
create table public.services (
  id                uuid primary key default gen_random_uuid(),
  department_id     uuid not null references public.departments(id),
  service_date      date not null,
  type              public.service_type not null,
  title             text,
  status            public.service_status not null default 'open',
  initial_tag_count integer not null check (initial_tag_count >= 0),
  opened_by         uuid,
  closed_by         uuid,
  closed_at         timestamptz,
  created_at        timestamptz not null default now()
);
-- Only one open service per department: forces a proper close (and its follow-ups).
create unique index services_one_open_per_department
  on public.services (department_id) where status = 'open';
create index services_date_idx on public.services (service_date desc);

create table public.checkins (
  id             uuid primary key,                       -- generated on the client (offline-safe)
  service_id     uuid not null references public.services(id) on delete cascade,
  minister_id    uuid not null references public.ministers(id),
  checked_in_at  timestamptz not null default now(),
  checked_out_at timestamptz,
  tags_taken     integer not null default 0 check (tags_taken >= 0),
  tags_returned  integer not null default 0 check (tags_returned >= 0),
  recorded_in_by uuid,
  recorded_out_by uuid,
  source_device  text,
  created_at     timestamptz not null default now(),
  constraint one_visit_per_service unique (service_id, minister_id),
  constraint returned_not_more_than_taken check (tags_returned <= tags_taken)
);
create index checkins_minister_idx on public.checkins (minister_id);

create table public.checkin_roles (
  checkin_id uuid not null references public.checkins(id) on delete cascade,
  role_id    uuid not null references public.roles(id),
  primary key (checkin_id, role_id)
);

-- ---------------------------------------------------------------------
-- Tag reconciliation and follow-up
-- ---------------------------------------------------------------------
create table public.tag_counts (
  id               uuid primary key default gen_random_uuid(),
  service_id       uuid not null references public.services(id) on delete cascade,
  counted_at       timestamptz not null default now(),
  counted_by       uuid,
  tags_at_desk     integer not null check (tags_at_desk >= 0),
  expected_at_desk integer not null,
  deviation        integer not null,   -- expected - counted; positive = tags missing
  threshold        integer not null,
  flagged          boolean not null
);

create table public.followups (
  id          uuid primary key default gen_random_uuid(),
  service_id  uuid not null references public.services(id) on delete cascade,
  checkin_id  uuid references public.checkins(id) on delete cascade,
  reason      public.followup_reason not null,
  status      public.followup_status not null default 'open',
  note        text,
  handled_by  uuid,
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  constraint checkin_reasons_need_checkin
    check (reason = 'tag_count_mismatch' or checkin_id is not null)
);
-- One follow-up per (visit, reason): makes close_service idempotent.
create unique index followups_one_per_checkin_reason
  on public.followups (checkin_id, reason) where checkin_id is not null;
create index followups_status_idx on public.followups (status);

create table public.audit_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      uuid,
  table_name text not null,
  record_id  text,
  action     text not null,
  old_data   jsonb,
  new_data   jsonb
);
create index audit_log_table_idx on public.audit_log (table_name, record_id);

-- =====================================================================
-- Helper functions (SECURITY DEFINER so policies never recurse)
-- =====================================================================
create function app.my_role() returns public.app_role
language sql stable security definer set search_path = public, pg_temp as $$
  select app_role from public.profiles where user_id = auth.uid() and active
$$;

create function app.my_sub_department() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select sub_department_id from public.profiles where user_id = auth.uid() and active
$$;

create function app.is_staff() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.profiles where user_id = auth.uid() and active)
$$;

create function app.is_leader() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(app.my_role() in ('team_leader', 'admin'), false)
$$;

create function app.is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(app.my_role() = 'admin', false)
$$;

create function app.service_is_open(p_service uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.services where id = p_service and status = 'open')
$$;

create function app.checkin_service_open(p_checkin uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.checkins c join public.services s on s.id = c.service_id
    where c.id = p_checkin and s.status = 'open')
$$;

-- "Own sub-department" scope for sub-department leaders.
create function app.minister_in_my_sub_department(p_minister uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.minister_roles mr join public.roles r on r.id = mr.role_id
    where mr.minister_id = p_minister and r.sub_department_id = app.my_sub_department())
$$;

create function app.checkin_in_my_sub_department(p_checkin uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.checkin_roles cr join public.roles r on r.id = cr.role_id
    where cr.checkin_id = p_checkin and r.sub_department_id = app.my_sub_department())
$$;

-- =====================================================================
-- Triggers
-- =====================================================================

-- Audit trail (append-only). Argument = name of the key column to record.
create function app.audit() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare rec jsonb;
begin
  rec := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  insert into public.audit_log (actor, table_name, record_id, action, old_data, new_data)
  values (auth.uid(), tg_table_name, rec ->> tg_argv[0], tg_op,
          case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end);
  return null;
end $$;

create trigger audit_ministers         after insert or update or delete on public.ministers         for each row execute function app.audit('id');
create trigger audit_minister_contacts after insert or update or delete on public.minister_contacts for each row execute function app.audit('minister_id');
create trigger audit_checkins          after insert or update or delete on public.checkins          for each row execute function app.audit('id');
create trigger audit_checkin_roles     after insert or update or delete on public.checkin_roles     for each row execute function app.audit('checkin_id');
create trigger audit_followups         after insert or update or delete on public.followups         for each row execute function app.audit('id');
create trigger audit_profiles          after insert or update or delete on public.profiles          for each row execute function app.audit('user_id');
create trigger audit_services          after insert or update or delete on public.services          for each row execute function app.audit('id');
create trigger audit_tag_counts        after insert or update or delete on public.tag_counts        for each row execute function app.audit('id');
create trigger audit_settings          after insert or update or delete on public.settings          for each row execute function app.audit('key');

-- Check-in guard: stamp who recorded it; desk can't rewrite identity fields.
create function app.checkins_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.recorded_in_by := auth.uid(); end if;
  else
    if auth.uid() is not null and not app.is_leader() then
      if new.id <> old.id or new.service_id <> old.service_id
         or new.minister_id <> old.minister_id or new.checked_in_at <> old.checked_in_at then
        raise exception 'desk operators can only change tags and sign-out details';
      end if;
    end if;
    if new.checked_out_at is not null and old.checked_out_at is null then
      new.recorded_out_by := auth.uid();
    end if;
  end if;
  -- Device clocks can disagree; never record a sign-out before the sign-in.
  if new.checked_out_at is not null and new.checked_out_at < new.checked_in_at then
    new.checked_out_at := new.checked_in_at;
  end if;
  return new;
end $$;
create trigger checkins_guard before insert or update on public.checkins
  for each row execute function app.checkins_guard();

-- Roles served become the minister's usual roles (pre-fill gets better over time).
create function app.learn_usual_role() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.minister_roles (minister_id, role_id)
  select c.minister_id, new.role_id from public.checkins c where c.id = new.checkin_id
  on conflict do nothing;
  return null;
end $$;
create trigger checkin_roles_learn after insert on public.checkin_roles
  for each row execute function app.learn_usual_role();

-- Follow-up bookkeeping: who handled it, when it was resolved.
create function app.followups_touch() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status is distinct from old.status or new.note is distinct from old.note then
    new.handled_by := coalesce(auth.uid(), new.handled_by);
  end if;
  if new.status = 'resolved' and old.status <> 'resolved' then
    new.resolved_at := now();
  elsif new.status <> 'resolved' then
    new.resolved_at := null;
  end if;
  return new;
end $$;
create trigger followups_touch before update on public.followups
  for each row execute function app.followups_touch();

-- =====================================================================
-- Row Level Security
-- =====================================================================
alter table public.departments       enable row level security;
alter table public.sub_departments   enable row level security;
alter table public.roles             enable row level security;
alter table public.ministers         enable row level security;
alter table public.minister_contacts enable row level security;
alter table public.minister_roles    enable row level security;
alter table public.profiles          enable row level security;
alter table public.settings          enable row level security;
alter table public.services          enable row level security;
alter table public.checkins          enable row level security;
alter table public.checkin_roles     enable row level security;
alter table public.tag_counts        enable row level security;
alter table public.followups         enable row level security;
alter table public.audit_log         enable row level security;

-- Structure + roster: any active staff can read; leaders can change.
create policy departments_read on public.departments for select to authenticated using (app.is_staff());
create policy departments_write on public.departments for all to authenticated using (app.is_leader()) with check (app.is_leader());
create policy sub_departments_read on public.sub_departments for select to authenticated using (app.is_staff());
create policy sub_departments_write on public.sub_departments for all to authenticated using (app.is_leader()) with check (app.is_leader());
create policy roles_read on public.roles for select to authenticated using (app.is_staff());
create policy roles_write on public.roles for all to authenticated using (app.is_leader()) with check (app.is_leader());
create policy ministers_read on public.ministers for select to authenticated using (app.is_staff());
create policy ministers_write on public.ministers for all to authenticated using (app.is_leader()) with check (app.is_leader());
create policy minister_roles_read on public.minister_roles for select to authenticated using (app.is_staff());
create policy minister_roles_write on public.minister_roles for all to authenticated using (app.is_leader()) with check (app.is_leader());
create policy settings_read on public.settings for select to authenticated using (app.is_staff());
create policy settings_write on public.settings for all to authenticated using (app.is_leader()) with check (app.is_leader());

-- Contact details: leaders, plus a sub-leader for their own sub-department. NEVER desk.
create policy contacts_read on public.minister_contacts for select to authenticated using (
  app.is_leader()
  or (app.my_role() = 'sub_leader' and app.minister_in_my_sub_department(minister_id)));
create policy contacts_write on public.minister_contacts for all to authenticated using (app.is_leader()) with check (app.is_leader());

-- Staff accounts: everyone reads their own row; leaders read all; only admins write.
create policy profiles_read on public.profiles for select to authenticated using (user_id = auth.uid() or app.is_leader());
create policy profiles_write on public.profiles for all to authenticated using (app.is_admin()) with check (app.is_admin());

-- Services: leaders + sub-leaders see all; desk sees only the open one.
create policy services_read on public.services for select to authenticated using (
  app.my_role() in ('team_leader', 'admin', 'sub_leader')
  or (app.my_role() = 'desk' and status = 'open'));
create policy services_write on public.services for all to authenticated using (app.is_leader()) with check (app.is_leader());

-- Check-ins.
create policy checkins_read on public.checkins for select to authenticated using (
  app.is_leader()
  or (app.my_role() = 'sub_leader' and app.checkin_in_my_sub_department(id))
  or (app.my_role() = 'desk' and app.service_is_open(service_id)));
create policy checkins_desk_insert on public.checkins for insert to authenticated
  with check (app.my_role() = 'desk' and app.service_is_open(service_id));
create policy checkins_desk_update on public.checkins for update to authenticated
  using (app.my_role() = 'desk' and app.service_is_open(service_id))
  with check (app.my_role() = 'desk' and app.service_is_open(service_id));
create policy checkins_leader_write on public.checkins for all to authenticated
  using (app.is_leader()) with check (app.is_leader());

create policy checkin_roles_read on public.checkin_roles for select to authenticated using (
  app.is_leader()
  or (app.my_role() = 'desk' and app.checkin_service_open(checkin_id))
  or (app.my_role() = 'sub_leader'
      and exists (select 1 from public.roles r
                  where r.id = role_id and r.sub_department_id = app.my_sub_department())));
create policy checkin_roles_desk_write on public.checkin_roles for all to authenticated
  using (app.my_role() = 'desk' and app.checkin_service_open(checkin_id))
  with check (app.my_role() = 'desk' and app.checkin_service_open(checkin_id));
create policy checkin_roles_leader_write on public.checkin_roles for all to authenticated
  using (app.is_leader()) with check (app.is_leader());

-- Tag counts: written only through record_tag_count()/close_service(); leaders + sub-leaders read.
create policy tag_counts_read on public.tag_counts for select to authenticated
  using (app.my_role() in ('team_leader', 'admin', 'sub_leader'));

-- Follow-ups: desk none; sub-leader reads own sub-department (changes via update_followup()).
create policy followups_read on public.followups for select to authenticated using (
  app.is_leader()
  or (app.my_role() = 'sub_leader' and checkin_id is not null
      and app.checkin_in_my_sub_department(checkin_id)));
create policy followups_leader_write on public.followups for all to authenticated
  using (app.is_leader()) with check (app.is_leader());

-- Audit log: admins read; nobody writes directly (triggers only).
create policy audit_read on public.audit_log for select to authenticated using (app.is_admin());

-- =====================================================================
-- RPCs
-- =====================================================================

-- Open a service (leaders). One open service per department at a time.
create function public.open_service(
  p_type public.service_type, p_initial_tags integer,
  p_title text default null, p_date date default null, p_department uuid default null)
returns public.services
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_dept uuid; v_row public.services;
begin
  if not app.is_leader() then
    raise exception 'not_allowed: only team leaders and admins can open a service' using errcode = '42501';
  end if;
  v_dept := coalesce(p_department, (select id from public.departments order by created_at, name limit 1));
  if v_dept is null then raise exception 'no_department: no department configured'; end if;
  if p_initial_tags is null or p_initial_tags < 0 then
    raise exception 'bad_tag_count: initial tag count must be zero or more';
  end if;
  if exists (select 1 from public.services where department_id = v_dept and status = 'open') then
    raise exception 'service_already_open: close the open service first';
  end if;
  insert into public.services (department_id, service_date, type, title, initial_tag_count, opened_by)
  values (v_dept, coalesce(p_date, (now() at time zone 'Africa/Kampala')::date), p_type,
          coalesce(nullif(trim(p_title), ''), initcap(p_type::text)), p_initial_tags, auth.uid())
  returning * into v_row;
  return v_row;
end $$;

-- Desk: check a minister in. Idempotent and safe to replay from the offline queue.
-- First check-in wins; a duplicate (retry, or another device) returns the existing row.
create function public.check_in(
  p_id uuid, p_service uuid, p_minister uuid, p_role_ids uuid[],
  p_tags integer default 0, p_at timestamptz default now(), p_device text default null)
returns public.checkins
language plpgsql security invoker set search_path = public, pg_temp as $$
declare v_row public.checkins;
begin
  if coalesce(array_length(p_role_ids, 1), 0) = 0 then
    raise exception 'no_role: choose at least one role';
  end if;
  if not exists (select 1 from public.services where id = p_service and (status = 'open' or app.is_leader())) then
    raise exception 'service_not_open: this service is closed or does not exist';
  end if;
  if not exists (select 1 from public.ministers where id = p_minister and status = 'active') then
    raise exception 'minister_not_found: unknown or inactive minister';
  end if;

  insert into public.checkins (id, service_id, minister_id, checked_in_at, tags_taken, source_device)
  values (p_id, p_service, p_minister, least(coalesce(p_at, now()), now()),
          greatest(coalesce(p_tags, 0), 0), p_device)
  on conflict do nothing
  returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.checkins where service_id = p_service and minister_id = p_minister;
    if v_row.id is null then raise exception 'checkin_conflict: id already used for a different visit'; end if;
    return v_row;
  end if;

  insert into public.checkin_roles (checkin_id, role_id)
  select p_id, r from unnest(p_role_ids) as r
  on conflict do nothing;
  return v_row;
end $$;

-- Desk: check a minister out. Idempotent: the first sign-out wins.
create function public.check_out(
  p_checkin uuid, p_tags_returned integer default null, p_at timestamptz default now())
returns public.checkins
language plpgsql security invoker set search_path = public, pg_temp as $$
declare v_row public.checkins;
begin
  update public.checkins
     set checked_out_at = least(coalesce(p_at, now()), now()),
         tags_returned  = coalesce(p_tags_returned, tags_taken)
   where id = p_checkin and checked_out_at is null
  returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.checkins where id = p_checkin;
    if v_row.id is null then
      raise exception 'checkin_not_found: unknown visit, or the service is already closed';
    end if;
  end if;
  return v_row;
end $$;

-- Internal: record a physical tag count and raise a follow-up if it is off.
-- deviation = expected - counted (positive = tags missing).
-- Flagged when |deviation| > greatest(abs setting, ceil(pct setting * initial count)).
create function app.log_tag_count(p_service uuid, p_counted integer)
returns public.tag_counts
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_s public.services; v_out integer; v_exp integer; v_dev integer; v_thr integer;
  v_abs numeric; v_pct numeric; v_row public.tag_counts;
begin
  if p_counted is null or p_counted < 0 then raise exception 'bad_tag_count: count must be zero or more'; end if;
  select * into v_s from public.services where id = p_service;
  if not found then raise exception 'service_not_found'; end if;

  select coalesce(sum(tags_taken - tags_returned), 0) into v_out from public.checkins where service_id = p_service;
  v_exp := v_s.initial_tag_count - v_out;
  v_dev := v_exp - p_counted;
  select coalesce((select (value #>> '{}')::numeric from public.settings where key = 'tag_deviation_abs'), 5) into v_abs;
  select coalesce((select (value #>> '{}')::numeric from public.settings where key = 'tag_deviation_pct'), 0.05) into v_pct;
  v_thr := greatest(v_abs, ceil(v_pct * v_s.initial_tag_count))::integer;

  insert into public.tag_counts (service_id, counted_by, tags_at_desk, expected_at_desk, deviation, threshold, flagged)
  values (p_service, auth.uid(), p_counted, v_exp, v_dev, v_thr, abs(v_dev) > v_thr)
  returning * into v_row;

  if v_row.flagged and not exists (
       select 1 from public.followups
       where service_id = p_service and reason = 'tag_count_mismatch' and status <> 'resolved') then
    insert into public.followups (service_id, reason, note)
    values (p_service, 'tag_count_mismatch',
            format('Counted %s at the desk, expected %s (%s %s tag(s); allowed %s)',
                   p_counted, v_exp, abs(v_dev), case when v_dev > 0 then 'missing' else 'extra' end, v_thr));
  end if;
  return v_row;
end $$;

-- Desk/leaders: count the tags physically at the desk at any moment.
create function public.record_tag_count(p_service uuid, p_counted integer)
returns public.tag_counts
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if app.my_role() is null or app.my_role() = 'sub_leader' then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if app.my_role() = 'desk' and not app.service_is_open(p_service) then
    raise exception 'service_not_open: this service is closed or does not exist';
  end if;
  return app.log_tag_count(p_service, p_counted);
end $$;

-- Leaders: close a service. Anyone still checked in -> no_signout follow-up;
-- anyone who signed out with tags unreturned -> tag_outstanding follow-up.
-- Optionally records a final physical tag count.
create function public.close_service(p_service uuid, p_final_tag_count integer default null)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_s public.services; v_nosign integer; v_tagout integer; v_outstanding integer;
  v_count public.tag_counts;
begin
  if not app.is_leader() then
    raise exception 'not_allowed: only team leaders and admins can close a service' using errcode = '42501';
  end if;
  select * into v_s from public.services where id = p_service for update;
  if not found then raise exception 'service_not_found'; end if;
  if v_s.status = 'closed' then raise exception 'already_closed: this service is already closed'; end if;

  update public.services set status = 'closed', closed_by = auth.uid(), closed_at = now() where id = p_service;

  insert into public.followups (service_id, checkin_id, reason, note)
  select c.service_id, c.id, 'no_signout',
         case when c.tags_taken > 0 then format('Took %s tag(s) and never signed out', c.tags_taken)
              else 'Never signed out' end
  from public.checkins c where c.service_id = p_service and c.checked_out_at is null
  on conflict do nothing;
  get diagnostics v_nosign = row_count;

  insert into public.followups (service_id, checkin_id, reason, note)
  select c.service_id, c.id, 'tag_outstanding',
         format('Took %s tag(s), returned %s', c.tags_taken, c.tags_returned)
  from public.checkins c
  where c.service_id = p_service and c.checked_out_at is not null and c.tags_returned < c.tags_taken
  on conflict do nothing;
  get diagnostics v_tagout = row_count;

  select coalesce(sum(tags_taken - tags_returned), 0) into v_outstanding
  from public.checkins where service_id = p_service;

  if p_final_tag_count is not null then
    v_count := app.log_tag_count(p_service, p_final_tag_count);
  end if;

  return jsonb_build_object(
    'no_signout', v_nosign,
    'tag_outstanding', v_tagout,
    'tags_outstanding_total', v_outstanding,
    'final_count', case when p_final_tag_count is not null then to_jsonb(v_count) end);
end $$;

-- Leaders: undo an accidental close. Only allowed while no follow-up has been worked on.
create function public.reopen_service(p_service uuid)
returns public.services
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_s public.services;
begin
  if not app.is_leader() then
    raise exception 'not_allowed: only team leaders and admins can reopen a service' using errcode = '42501';
  end if;
  select * into v_s from public.services where id = p_service for update;
  if not found then raise exception 'service_not_found'; end if;
  if v_s.status <> 'closed' then raise exception 'not_closed: service is not closed'; end if;
  if exists (select 1 from public.services where department_id = v_s.department_id and status = 'open') then
    raise exception 'service_already_open: close the open service first';
  end if;
  if exists (select 1 from public.followups
             where service_id = p_service and (status <> 'open' or handled_by is not null)) then
    raise exception 'followups_in_progress: follow-ups were already worked on; correct check-ins directly instead';
  end if;
  delete from public.followups where service_id = p_service;
  update public.services set status = 'open', closed_by = null, closed_at = null
   where id = p_service returning * into v_s;
  return v_s;
end $$;

-- Leaders (and sub-leaders within their sub-department): work a follow-up.
-- The note is appended with a timestamp and author so the history is kept.
-- Passing p_tags_returned records tags that were handed back later.
create function public.update_followup(
  p_id uuid, p_status public.followup_status,
  p_note text default null, p_tags_returned integer default null)
returns public.followups
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_f public.followups; v_name text;
begin
  select * into v_f from public.followups where id = p_id for update;
  if not found then raise exception 'followup_not_found'; end if;
  if not (app.is_leader()
          or (app.my_role() = 'sub_leader' and v_f.checkin_id is not null
              and app.checkin_in_my_sub_department(v_f.checkin_id))) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if p_tags_returned is not null then
    if v_f.checkin_id is null then raise exception 'no_checkin: this follow-up is not tied to a visit'; end if;
    update public.checkins set tags_returned = p_tags_returned where id = v_f.checkin_id;
  end if;

  select display_name into v_name from public.profiles where user_id = auth.uid();
  update public.followups
     set status = p_status,
         note = case when nullif(trim(p_note), '') is null then note
                else coalesce(note || E'\n', '')
                     || format('[%s %s] %s', to_char(now() at time zone 'Africa/Kampala', 'DD Mon HH24:MI'),
                               coalesce(v_name, 'unknown'), trim(p_note)) end
   where id = p_id returning * into v_f;
  return v_f;
end $$;

-- Admins: give a signed-in (invited) user a role. Signing in alone grants nothing.
create function public.admin_assign_profile(
  p_email text, p_display_name text, p_role public.app_role,
  p_sub_department uuid default null, p_active boolean default true)
returns public.profiles
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid; v_row public.profiles;
begin
  if not app.is_admin() then
    raise exception 'not_allowed: admins only' using errcode = '42501';
  end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then
    raise exception 'user_not_found: invite this email from the Supabase dashboard first';
  end if;
  insert into public.profiles (user_id, display_name, app_role, sub_department_id, active)
  values (v_uid, p_display_name, p_role, p_sub_department, p_active)
  on conflict (user_id) do update
    set display_name = excluded.display_name, app_role = excluded.app_role,
        sub_department_id = excluded.sub_department_id, active = excluded.active
  returning * into v_row;
  return v_row;
end $$;

-- =====================================================================
-- Reports (security_invoker: RLS still applies to whoever runs them)
-- =====================================================================

-- The work queue: everything that needs a human to follow up.
create view public.v_followup_queue with (security_invoker = true) as
select f.id as followup_id, f.reason, f.status, f.note, f.created_at, f.resolved_at, f.handled_by,
       s.id as service_id, s.service_date, s.type as service_type, s.title as service_title,
       m.id as minister_id, m.full_name, mc.phone, mc.phone_alt, mc.village,
       c.id as checkin_id, c.checked_in_at, c.checked_out_at, c.tags_taken, c.tags_returned,
       (c.tags_taken - c.tags_returned) as tags_outstanding,
       ((now() at time zone 'Africa/Kampala')::date - s.service_date) as days_since_service
from public.followups f
join public.services s on s.id = f.service_id
left join public.checkins c on c.id = f.checkin_id
left join public.ministers m on m.id = c.minister_id
left join public.minister_contacts mc on mc.minister_id = m.id;

-- Who still has tags (closed services only). Stays until the tags are recorded as returned.
create view public.v_outstanding_tags with (security_invoker = true) as
select m.id as minister_id, m.full_name, mc.phone, mc.phone_alt, mc.village,
       sum(c.tags_taken - c.tags_returned)::integer as tags_outstanding,
       count(*)::integer as services_affected,
       min(s.service_date) as oldest_service_date,
       max(s.service_date) as latest_service_date
from public.checkins c
join public.services s on s.id = c.service_id and s.status = 'closed'
join public.ministers m on m.id = c.minister_id
left join public.minister_contacts mc on mc.minister_id = m.id
where c.tags_taken > c.tags_returned
group by m.id, m.full_name, mc.phone, mc.phone_alt, mc.village;

create view public.v_no_signouts with (security_invoker = true) as
select m.id as minister_id, m.full_name,
       count(*) filter (where c.checked_out_at is null)::integer as no_signouts,
       count(*)::integer as services_attended,
       max(s.service_date) filter (where c.checked_out_at is null) as last_no_signout_date
from public.checkins c
join public.services s on s.id = c.service_id and s.status = 'closed'
join public.ministers m on m.id = c.minister_id
group by m.id, m.full_name
having count(*) filter (where c.checked_out_at is null) > 0;

-- Attendance consistency over a period (closed services). Sub-leaders only get their own people.
create function public.report_attendance(
  p_from date default null, p_to date default null, p_type public.service_type default null)
returns table (minister_id uuid, full_name text, attended integer, services_held integer,
               attendance_pct numeric, last_attended date, no_signouts integer)
language sql stable security invoker set search_path = public, pg_temp as $$
  with held as (
    select s.id, s.service_date from public.services s
    where s.status = 'closed'
      and (p_from is null or s.service_date >= p_from)
      and (p_to is null or s.service_date <= p_to)
      and (p_type is null or s.type = p_type)
  ), tot as (select count(*)::integer as n from held)
  select m.id, m.full_name,
         count(c.id)::integer,
         (select n from tot),
         case when (select n from tot) = 0 then 0
              else round(100.0 * count(c.id) / (select n from tot), 1) end,
         max(h.service_date),
         (count(c.id) filter (where c.checked_out_at is null))::integer
  from public.ministers m
  left join public.checkins c on c.minister_id = m.id and c.service_id in (select id from held)
  left join held h on h.id = c.service_id
  where m.status = 'active' and (app.is_leader() or app.minister_in_my_sub_department(m.id))
  group by m.id, m.full_name
  order by 5 desc, 2
$$;

create view public.v_attendance_by_subdept with (security_invoker = true) as
select s.id as service_id, s.service_date, s.type as service_type,
       sd.id as sub_department_id, sd.name as sub_department,
       count(distinct c.id)::integer as ministers_checked_in
from public.services s
join public.checkins c on c.service_id = s.id
join public.checkin_roles cr on cr.checkin_id = c.id
join public.roles r on r.id = cr.role_id
join public.sub_departments sd on sd.id = r.sub_department_id
group by s.id, s.service_date, s.type, sd.id, sd.name;

create view public.v_repeat_issues with (security_invoker = true) as
select m.id as minister_id, m.full_name,
       count(*) filter (where f.reason = 'no_signout')::integer as no_signouts,
       count(*) filter (where f.reason = 'tag_outstanding')::integer as tag_issues,
       count(*)::integer as total_issues,
       max(s.service_date) as last_issue_date
from public.followups f
join public.services s on s.id = f.service_id
join public.checkins c on c.id = f.checkin_id
join public.ministers m on m.id = c.minister_id
where s.service_date >= (now() at time zone 'Africa/Kampala')::date - 90
group by m.id, m.full_name
having count(*) >= 2;

create view public.v_tag_reconciliation with (security_invoker = true) as
select t.id, s.id as service_id, s.service_date, s.type as service_type, t.counted_at,
       t.tags_at_desk, t.expected_at_desk, t.deviation, t.threshold, t.flagged
from public.tag_counts t join public.services s on s.id = t.service_id;

-- =====================================================================
-- Grants (explicit; do not rely on platform defaults)
-- =====================================================================
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke insert, update, delete on public.audit_log from authenticated;
revoke insert, update, delete on public.tag_counts from authenticated;

grant usage on schema app to authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on all functions in schema app to authenticated;

-- Live "who is in" across the desk devices (Realtime respects RLS).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.checkins, public.checkin_roles;
  end if;
end $$;
