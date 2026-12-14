-- schema_v55.sql — editable roles, step 3: extra permissions for one person. Run once after v54. Safe to run again.
--
-- A person's permissions are the permissions of all their roles (the table role_permissions) PLUS any extra permissions given to that
-- person alone (the table person_permissions). Extras only add: to take something away, change the person's roles. Nothing changes until
-- someone gives an extra, because the table starts empty.
--
--   1. Table person_permissions (person, permission). Everyone may read their own rows; people who edit roles or assign roles read all.
--      Nobody writes it directly.
--   2. has_permission() now also counts the signed-in person's own extras, so every database rule that already asks it (the can_*()
--      helpers, requisition steps, audit log) follows them with no other change.
--   3. set_person_permission(person, permission, granted): the only way the app changes the table. Needs the manageRoles permission; nobody can
--      change their own; only IT can change an IT admin's. Every change is in the audit log.
-- Needs schema_v54. Redeploy invite-staff and manage-staff after running this (they count extras too).

do $$
begin
  if to_regclass('public.app_roles') is null then raise exception 'Run schema_v54.sql first.'; end if;
end $$;

-- [[person-table]]
create table if not exists person_permissions (
  user_id uuid not null references profiles(id) on delete cascade,
  permission text not null references permissions(key) on delete cascade,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  primary key (user_id, permission)
);
-- [[/person-table]]

alter table person_permissions enable row level security;
-- (Policies call can_assign_roles(), which exists from schema_v17 and was moved onto the permission table in v53.)
drop policy if exists "person permissions read" on person_permissions;
create policy "person permissions read" on person_permissions for select to authenticated
  using (user_id = auth.uid() or has_permission('manageRoles') or can_assign_roles());
grant select on person_permissions to authenticated;

drop trigger if exists audit_person_permissions on person_permissions;
create trigger audit_person_permissions after insert or update or delete on person_permissions
  for each row execute function audit_row_change();

-- [[person-functions]]
create or replace function has_permission(p text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from role_permissions rp where rp.permission = p and rp.role = any(my_roles()))
      -- A person's own extras count only while their roles do (my_roles() is empty until a forced password change is done).
      or (cardinality(my_roles()) > 0 and exists (select 1 from person_permissions pp where pp.user_id = auth.uid() and pp.permission = p));
$$;

create or replace function set_person_permission(p_user uuid, p_permission text, p_granted boolean) returns void
language plpgsql security definer set search_path = public as $$
declare theirs text[];
begin
  if not has_permission('manageRoles') then raise exception 'You are not allowed to change a person''s permissions.'; end if;
  if p_user is null or not exists (select 1 from profiles where id = p_user) then raise exception 'Unknown person.'; end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own permissions.'; end if;
  if not exists (select 1 from permissions where key = p_permission) then raise exception 'Unknown permission.'; end if;
  if p_granted is null then raise exception 'Say whether to grant or remove the permission.'; end if;
  -- The same rule as for the IT admin role itself: only IT changes what an IT admin can do.
  select roles into theirs from profiles where id = p_user;
  if 'it_admin' = any (coalesce(theirs, '{}'::text[])) and not ('it_admin' = any (my_roles())) then
    raise exception 'Only IT can change an IT admin''s permissions.';
  end if;
  if p_granted then
    insert into person_permissions (user_id, permission, granted_by) values (p_user, p_permission, auth.uid()) on conflict do nothing;
  else
    delete from person_permissions where user_id = p_user and permission = p_permission;
  end if;
end $$;
-- [[/person-functions]]
revoke all on function set_person_permission(uuid, text, boolean) from public, anon;
grant execute on function set_person_permission(uuid, text, boolean) to authenticated;
