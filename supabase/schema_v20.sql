-- Step: the executive director, and anyone given the power, can create a project, assign it to a project manager and name an assistant.
-- Run in the SQL Editor after schema_v19.sql. Safe to run again.

-- 1. "Can create projects": IT and the executive director always can; anyone else only if given the power ----
alter table profiles add column if not exists can_create_projects boolean not null default false;

create or replace function can_create_projects() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('it_admin','executive_director') or can_create_projects from profiles where id = auth.uid()), false);
$$;
grant execute on function can_create_projects() to authenticated;

-- Only people who can assign roles may change this, and nobody can change their own
create or replace function guard_project_grant() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.can_create_projects is distinct from old.can_create_projects then
    if old.id = auth.uid() then raise exception 'You cannot change your own permission to create projects'; end if;
    if not can_assign_roles() then raise exception 'You are not allowed to change who can create projects'; end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_project_grant on profiles;
create trigger guard_project_grant before update on profiles for each row execute function guard_project_grant();

-- People who can create projects need the staff list to pick a manager and an assistant
drop policy if exists "profiles read" on profiles;
create policy "profiles read" on profiles for select
  using (id = auth.uid() or is_reviewer() or can_assign_roles() or can_create_projects());

-- 2. A project records who created it and who it is assigned to ----
alter table projects
  add column if not exists assistant_id uuid references profiles(id) on delete set null,
  add column if not exists created_by uuid references profiles(id) on delete set null default auth.uid();

-- The creator, the manager and the assistant can all see the project
create or replace function can_see_project(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select sees_all_projects()
      or exists (select 1 from project_members where project_id = p_id and user_id = auth.uid())
      or exists (select 1 from projects where id = p_id
                 and (manager_id = auth.uid() or assistant_id = auth.uid() or created_by = auth.uid()));
$$;
grant execute on function can_see_project(uuid) to authenticated;

-- 3. Who may create, edit and delete projects ----
drop policy if exists "projects admin write" on projects;
drop policy if exists "projects create" on projects;
drop policy if exists "projects edit" on projects;
drop policy if exists "projects delete" on projects;
create policy "projects create" on projects for insert with check (can_create_projects());
create policy "projects edit" on projects for update
  using (is_admin() or my_role() = 'executive_director' or created_by = auth.uid())
  with check (is_admin() or my_role() = 'executive_director' or created_by = auth.uid());
create policy "projects delete" on projects for delete
  using (is_admin() or my_role() = 'executive_director');

-- 4. Naming a manager or assistant gives them access to the project ----
create or replace function sync_project_team() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into project_members (project_id, user_id)
  select new.id, u from unnest(array[new.manager_id, new.assistant_id, new.created_by]) as u where u is not null
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists project_team_sync on projects;
create trigger project_team_sync after insert or update of manager_id, assistant_id on projects
  for each row execute function sync_project_team();
