-- Run ONCE in the Supabase SQL editor, after your email has been invited and you have signed in.
-- Replace the two values. After this, further accounts are added with admin_assign_profile().
insert into public.profiles (user_id, display_name, app_role)
select id, 'aheebwa', 'admin' from auth.users where lower(email) = lower('michaelaheebwa357@gmail.com')
on conflict (user_id) do update set app_role = 'admin', active = true;

-- Check it worked (should return one row):
select p.display_name, p.app_role, u.email
from public.profiles p join auth.users u on u.id = p.user_id;

-- Later, as that admin (signed in through the app), accounts are added like this:
--   select public.admin_assign_profile('desk1@example.org',  'Desk One',     'desk');
--   select public.admin_assign_profile('lead@example.org',   'Team Leader',  'team_leader');
--   select public.admin_assign_profile('capt@example.org',   'Captains Lead','sub_leader',
--          (select id from public.sub_departments where name = 'Captains'));
-- NOTE: from the SQL editor there is no signed-in user, so use the INSERT above for the first admin only.
