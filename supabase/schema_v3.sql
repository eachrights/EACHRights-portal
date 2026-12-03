-- Step: organization roles. Run once, after schema.sql and schema_v2.sql.

-- 1. Move roles from the old enum to text and rename the old values
alter table profiles alter column role drop default;
alter table profiles alter column role type text using role::text;
update profiles set role = case role
  when 'staff' then 'project_officer'
  when 'supervisor' then 'project_manager'
  when 'manager' then 'me_manager'
  when 'admin' then 'it_admin'
  else role end;
alter table profiles add constraint profiles_role_check check (role in
  ('project_manager','project_officer','communications','executive_director','me_officer','me_manager','it_admin','finance'));
alter table profiles alter column role set default 'project_officer';
drop type if exists app_role;

-- 2. Permission helpers (one place to change who can do what)
create or replace function my_role() returns text language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid();
$$;
create or replace function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'it_admin', false);
$$;
create or replace function can_approve_requests() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','executive_director'), false);
$$;
create or replace function can_approve_expenses() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('finance','executive_director'), false);
$$;
create or replace function can_approve_indicators() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','executive_director'), false);
$$;
create or replace function can_view_hours() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','executive_director'), false);
$$;
create or replace function can_view_costs() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','executive_director','finance'), false);
$$;
create or replace function is_reviewer() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','executive_director','finance','it_admin'), false);
$$;

-- 3. Policies that now depend on the specific role
drop policy if exists "attendance read" on attendance;
create policy "attendance read" on attendance for select using (user_id = auth.uid() or can_view_hours());

drop policy if exists "travel read" on travel_requests;
drop policy if exists "travel reviewer decide" on travel_requests;
create policy "travel read" on travel_requests for select using (user_id = auth.uid() or can_view_costs());
create policy "travel reviewer decide" on travel_requests for update
  using (can_approve_requests() and user_id <> auth.uid()) with check (can_approve_requests());

drop policy if exists "leave read" on leave_requests;
drop policy if exists "leave reviewer decide" on leave_requests;
create policy "leave read" on leave_requests for select using (user_id = auth.uid() or can_approve_requests());
create policy "leave reviewer decide" on leave_requests for update
  using (can_approve_requests() and user_id <> auth.uid()) with check (can_approve_requests());

drop policy if exists "expense read" on expense_claims;
drop policy if exists "expense reviewer decide" on expense_claims;
create policy "expense read" on expense_claims for select using (user_id = auth.uid() or can_view_costs());
create policy "expense reviewer decide" on expense_claims for update
  using (can_approve_expenses() and user_id <> auth.uid()) with check (can_approve_expenses());

drop policy if exists "values reviewer update" on indicator_values;
create policy "values reviewer update" on indicator_values for update using (can_approve_indicators());

-- 4. Make the first account the IT admin
update profiles set role = 'it_admin'
where id = (select id from auth.users where email = 'admin@eachrights.or.ke');
