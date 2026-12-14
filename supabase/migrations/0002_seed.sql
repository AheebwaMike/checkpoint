-- Seed data. Safe to re-run.
-- The roles below are PLACEHOLDERS taken from the process notes
-- (registration, welfare, teachers). Team leader: confirm the real list per sub-department.

insert into public.departments (name) values ('Security NextGen')
on conflict (name) do nothing;

insert into public.sub_departments (department_id, name)
select d.id, s.name
from public.departments d
cross join (values ('Lieutenants'), ('Captains'), ('Sergeants')) as s(name)
where d.name = 'Security NextGen'
on conflict (department_id, name) do nothing;

insert into public.roles (sub_department_id, name)
select sd.id, r.name
from public.sub_departments sd
cross join (values ('Registration'), ('Welfare'), ('Teacher')) as r(name)
on conflict (sub_department_id, name) do nothing;

-- Tag count warning: flagged when |expected - counted| exceeds the LARGER of
-- the absolute value and (percentage x initial tag count). Lenient on purpose; tune after 2-3 services.
insert into public.settings (key, value) values
  ('tag_deviation_abs', '5'::jsonb),
  ('tag_deviation_pct', '0.05'::jsonb)
on conflict (key) do nothing;
