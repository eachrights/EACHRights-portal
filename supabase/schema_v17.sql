-- Step: people only see the projects they have been given, and role-assigning can be granted to named people.
-- Run in the SQL Editor after schema_v16.sql, then REDEPLOY the invite-staff function (it changed).

-- 1. "Can assign roles": IT and the executive director always can; anyone else only if given the power ----
alter table profiles add column if not exists can_assign_roles boolean not null default false;

create or replace function can_assign_roles() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('it_admin','executive_director') or can_assign_roles from profiles where id = auth.uid()), false);
$$;

-- Everyone who can assign roles also needs to see the staff list, to choose people
drop policy if exists "profiles read" on profiles;
create policy "profiles read" on profiles for select using (id = auth.uid() or is_reviewer() or can_assign_roles());

-- Nobody can give themselves the power (or take it away); only people who already have it can change it
create or replace function guard_role_change() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    if new.role is distinct from old.role then
      if old.id = auth.uid() then raise exception 'You cannot change your own role'; end if;
      if (new.role = 'it_admin' or old.role = 'it_admin') and my_role() <> 'it_admin' then
        raise exception 'Only IT can grant or remove the IT admin role';
      end if;
    end if;
    if new.can_assign_roles is distinct from old.can_assign_roles then
      if old.id = auth.uid() then raise exception 'You cannot change your own permission to assign roles'; end if;
      if not can_assign_roles() then raise exception 'You are not allowed to change who can assign roles'; end if;
    end if;
  end if;
  return new;
end $$;

-- 2. Project access: IT, the executive director and role assigners see every project; everyone else only theirs ----
create or replace function sees_all_projects() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(can_assign_roles(), false);
$$;
create or replace function can_see_project(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select sees_all_projects()
      or exists (select 1 from project_members where project_id = p_id and user_id = auth.uid())
      or exists (select 1 from projects where id = p_id and manager_id = auth.uid());
$$;
grant execute on function can_see_project(uuid), sees_all_projects() to authenticated;

-- Nobody loses access the day this runs: everyone currently able to see projects is added to every existing project.
-- Then remove people from projects they should not see (Admin > Staff and roles > Projects).
insert into project_members (project_id, user_id)
select p.id, pr.id from projects p cross join profiles pr
where pr.role not in ('it_admin','executive_director') and not pr.can_assign_roles
on conflict do nothing;

-- Who may change membership
drop policy if exists "members admin write" on project_members;
drop policy if exists "members assign write" on project_members;
create policy "members assign write" on project_members for all using (can_assign_roles()) with check (can_assign_roles());
drop policy if exists "members read" on project_members;
create policy "members read" on project_members for select using (user_id = auth.uid() or sees_all_projects() or can_see_project(project_id));

-- 3. Read policies on everything that belongs to a project ---------------------------------------------------
drop policy if exists "projects read" on projects;
create policy "projects read" on projects for select using (can_see_project(id));

drop policy if exists "indicators read" on indicators;
create policy "indicators read" on indicators for select using (can_see_project(project_id));

drop policy if exists "values read" on indicator_values;
create policy "values read" on indicator_values for select
  using (exists (select 1 from indicators i where i.id = indicator_id and can_see_project(i.project_id)) or entered_by = auth.uid());

drop policy if exists "framework read" on framework_nodes;
create policy "framework read" on framework_nodes for select using (can_see_project(project_id));

drop policy if exists "workplan read" on workplan_items;
create policy "workplan read" on workplan_items for select using (can_see_project(project_id));

drop policy if exists "milestones read" on milestones;
create policy "milestones read" on milestones for select using (can_see_project(project_id));

drop policy if exists "budget read" on budget_lines;
create policy "budget read" on budget_lines for select using ((can_view_costs() or can_edit_frameworks()) and can_see_project(project_id));

drop policy if exists "sheets read" on indicator_reference_sheets;
create policy "sheets read" on indicator_reference_sheets for select
  using (exists (select 1 from indicators i where i.id = indicator_id and can_see_project(i.project_id)));

drop policy if exists "versions read" on framework_versions;
create policy "versions read" on framework_versions for select using (can_see_project(project_id));
