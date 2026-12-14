-- schema_v54.sql — editable roles, step 2: roles that IT and the executive director create. Run once after v53. Safe to run again.
--
-- The nine roles that existed before stay exactly as they are (they cannot be renamed or archived). New roles are rows in `app_roles`.
-- A new role starts with standard staff access and no extra permissions, or a copy of another role's permissions; its permissions are then
-- ticked in the matrix on Admin > Roles and permissions, like any other role.
--
--   1. Table `app_roles` (key, label, built_in, archived), seeded with the nine built-in roles. Nobody writes it directly.
--   2. role_permissions.role now refers to app_roles instead of a fixed list; so does profiles.roles, through a trigger
--      (a database constraint cannot look in another table). A role can only be given to someone if it exists and is not archived.
--   3. create_role(), rename_role(), set_role_archived(): the only way the app changes app_roles. They need the manageRoles permission,
--      and every change is in the audit log. A role that people still hold cannot be archived.
--   4. set_role_permission() (from v53) now accepts any current role and refuses archived ones.
-- Needs schema_v53. Redeploy invite-staff after running this (it reads the role list from the table).

do $$
begin
  if to_regclass('public.role_permissions') is null or to_regprocedure('public.has_permission(text)') is null then
    raise exception 'Run schema_v53.sql first.';
  end if;
end $$;

-- 1. The role table ------------------------------------------------------------------------------------------------------------
-- [[roles]]
create table if not exists app_roles (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  label text not null check (char_length(btrim(label)) between 2 and 60),
  built_in boolean not null default false,
  archived boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  id text generated always as (key) stored   -- the audit log names a row by its id
);
create unique index if not exists app_roles_label_unique on app_roles (lower(btrim(label)));
insert into app_roles (key, label, built_in) values
  ('project_manager', 'Project manager', true),
  ('programme_manager', 'Programme manager', true),
  ('project_officer', 'Project officer', true),
  ('communications', 'Communications', true),
  ('executive_director', 'Executive director', true),
  ('me_officer', 'M&E officer', true),
  ('me_manager', 'M&E manager', true),
  ('it_admin', 'IT (admin)', true),
  ('finance', 'Finance', true)
on conflict (key) do nothing;
-- [[/roles]]

alter table app_roles enable row level security;
drop policy if exists "roles read" on app_roles;
create policy "roles read" on app_roles for select to authenticated using (true);
grant select on app_roles to authenticated;

drop trigger if exists audit_app_roles on app_roles;
create trigger audit_app_roles after insert or update or delete on app_roles
  for each row execute function audit_row_change();

-- 2. Every place that listed the nine roles now looks in the table ---------------------------------------------------------------
alter table role_permissions drop constraint if exists role_permissions_role_check;
alter table role_permissions drop constraint if exists role_permissions_role_fkey;
alter table role_permissions add constraint role_permissions_role_fkey foreign key (role) references app_roles(key) on delete cascade;

alter table profiles drop constraint if exists profiles_role_check;
alter table profiles drop constraint if exists profiles_roles_check;
alter table profiles add constraint profiles_roles_check check (cardinality(roles) >= 1);

-- [[profile-rules]]
create or replace function validate_profile_roles() returns trigger language plpgsql security definer set search_path = public as $$
declare bad text;
begin
  -- Every role must exist. An archived role cannot be given to anyone new; people who already hold it keep it until it is moved.
  select r into bad from unnest(coalesce(new.roles, '{}'::text[])) as r
   where not exists (select 1 from app_roles a where a.key = r)
      or (exists (select 1 from app_roles a where a.key = r and a.archived)
          and (tg_op = 'INSERT' or not (r = any (coalesce(old.roles, '{}'::text[])))))
   limit 1;
  if bad is not null then raise exception 'Unknown or archived role: %', bad; end if;
  if new.role is not null and not exists (select 1 from app_roles a where a.key = new.role) then raise exception 'Unknown role: %', new.role; end if;
  return new;
end $$;
-- [[/profile-rules]]
drop trigger if exists profiles_validate_roles on profiles;
create trigger profiles_validate_roles before insert or update of role, roles on profiles
  for each row execute function validate_profile_roles();

-- 3. Creating and managing roles -----------------------------------------------------------------------------------------------
-- [[role-functions]]
create or replace function create_role(p_label text, p_copy_from text default null) returns text
language plpgsql security definer set search_path = public as $$
declare lbl text := btrim(coalesce(p_label, '')); base text; k text; n integer := 1; me text[] := my_roles();
begin
  if not has_permission('manageRoles') then raise exception 'You are not allowed to create roles.'; end if;
  if char_length(lbl) < 2 or char_length(lbl) > 60 then raise exception 'Give the role a name of 2 to 60 characters.'; end if;
  if exists (select 1 from app_roles where lower(btrim(label)) = lower(lbl)) then raise exception 'A role with that name already exists (it may be archived).'; end if;
  if p_copy_from is not null then
    if not exists (select 1 from app_roles where key = p_copy_from) then raise exception 'Unknown role to copy from.'; end if;
    -- Copying is a way round the rule that only IT changes the IT admin column, so it follows the same rule.
    if p_copy_from = 'it_admin' and not ('it_admin' = any (me)) then raise exception 'Only IT can copy the IT admin role.'; end if;
  end if;
  base := left(btrim(regexp_replace(lower(lbl), '[^a-z0-9]+', '_', 'g'), '_'), 36);
  if base !~ '^[a-z]' then base := 'role_' || base; end if;
  k := base;
  while exists (select 1 from app_roles where key = k) loop n := n + 1; k := base || '_' || n; end loop;
  insert into app_roles (key, label, built_in, created_by) values (k, lbl, false, auth.uid());
  if p_copy_from is not null then
    insert into role_permissions (role, permission, granted_by) select k, permission, auth.uid() from role_permissions where role = p_copy_from;
  end if;
  return k;
end $$;

create or replace function rename_role(p_role text, p_label text) returns void
language plpgsql security definer set search_path = public as $$
declare lbl text := btrim(coalesce(p_label, ''));
begin
  if not has_permission('manageRoles') then raise exception 'You are not allowed to rename roles.'; end if;
  if not exists (select 1 from app_roles where key = p_role) then raise exception 'Unknown role.'; end if;
  if exists (select 1 from app_roles where key = p_role and built_in) then raise exception 'The built-in roles keep their names.'; end if;
  if char_length(lbl) < 2 or char_length(lbl) > 60 then raise exception 'Give the role a name of 2 to 60 characters.'; end if;
  if exists (select 1 from app_roles where lower(btrim(label)) = lower(lbl) and key <> p_role) then raise exception 'A role with that name already exists (it may be archived).'; end if;
  update app_roles set label = lbl where key = p_role;
end $$;

create or replace function set_role_archived(p_role text, p_archived boolean) returns void
language plpgsql security definer set search_path = public as $$
declare held integer;
begin
  if not has_permission('manageRoles') then raise exception 'You are not allowed to archive roles.'; end if;
  if not exists (select 1 from app_roles where key = p_role) then raise exception 'Unknown role.'; end if;
  if exists (select 1 from app_roles where key = p_role and built_in) then raise exception 'The built-in roles cannot be archived.'; end if;
  if p_archived is null then raise exception 'Say whether to archive or restore the role.'; end if;
  if p_archived then
    select count(*) into held from profiles where p_role = any (roles);
    if held > 0 then raise exception '% % still hold this role. Move them to another role first.', held, case when held = 1 then 'person' else 'people' end; end if;
  end if;
  update app_roles set archived = p_archived where key = p_role;
end $$;

create or replace function set_role_permission(p_role text, p_permission text, p_granted boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me text[] := my_roles();
begin
  if not has_permission('manageRoles') then raise exception 'You are not allowed to change what roles can do.'; end if;
  if p_role is null or not exists (select 1 from app_roles where key = p_role) then raise exception 'Unknown role.'; end if;
  if exists (select 1 from app_roles where key = p_role and archived) then raise exception 'That role is archived. Restore it first.'; end if;
  if not exists (select 1 from permissions where key = p_permission) then raise exception 'Unknown permission.'; end if;
  if p_granted is null then raise exception 'Say whether to grant or remove the permission.'; end if;
  -- Only IT may change what the IT admin role can do (the same rule as granting the IT admin role itself).
  if p_role = 'it_admin' and not ('it_admin' = any(me)) then raise exception 'Only IT can change what the IT admin role can do.'; end if;
  -- Nobody can lock the organisation out: IT and the executive director always keep the two permissions that open the Admin page and this table.
  if not p_granted and p_role in ('it_admin', 'executive_director') and p_permission in ('manageRoles', 'assignRoles') then
    raise exception 'IT and the executive director always keep this permission, so that nobody can be locked out.';
  end if;
  if p_granted then
    insert into role_permissions (role, permission, granted_by) values (p_role, p_permission, auth.uid()) on conflict do nothing;
  else
    delete from role_permissions where role = p_role and permission = p_permission;
  end if;
end $$;
-- [[/role-functions]]
revoke all on function create_role(text, text), rename_role(text, text), set_role_archived(text, boolean) from public, anon;
grant execute on function create_role(text, text), rename_role(text, text), set_role_archived(text, boolean) to authenticated;
