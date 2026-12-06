-- Step: make "must change password" a database rule, and keep passwords out of the audit log. Run once after v37,
-- BEFORE deploying the updated invite-staff and manage-staff functions.
--
-- Before this step the flag lived in user_metadata, which the person can edit, and only the screen looked at it.
-- Now:
--   * the flag is auth.users.raw_app_meta_data.must_change_password (the person cannot edit app_metadata);
--   * while it is set, my_role() returns nothing and a restrictive policy on every table (and on stored files) denies
--     all access, so the temporary password cannot be used for anything except choosing a new one;
--   * the flag is cleared by the database itself when the password actually changes;
--   * accounts that were still flagged in user_metadata are moved over by this script.

-- 1. Is the signed-in person still on a temporary password?
create or replace function password_change_pending() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select coalesce((select raw_app_meta_data ->> 'must_change_password' = 'true' from auth.users where id = auth.uid()), false);
$$;
revoke all on function password_change_pending() from public, anon;
grant execute on function password_change_pending() to authenticated;

-- 2. Roles and every permission built on them vanish until the password is changed.
create or replace function my_role() returns text language sql stable security definer set search_path = public as $$
  select case when password_change_pending() then null else (select role from profiles where id = auth.uid()) end;
$$;

-- 3. The database clears the flag when the password changes. The edge functions therefore set the password first
--    and the flag second when an admin resets a password.
create or replace function clear_password_flag() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password and new.raw_app_meta_data ->> 'must_change_password' = 'true' then
    new.raw_app_meta_data := new.raw_app_meta_data - 'must_change_password';
  end if;
  return new;
end $$;
drop trigger if exists clear_password_flag_trg on auth.users;
create trigger clear_password_flag_trg before update of encrypted_password on auth.users
  for each row execute function clear_password_flag();

-- 4. Nothing else works while the flag is set: a restrictive policy on every table that has row level security.
--    Re-run `select apply_password_pending_policy();` after adding new tables.
create or replace function apply_password_pending_policy() returns int
language plpgsql security definer set search_path = public as $$
declare t record; n int := 0;
begin
  for t in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
            where s.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity loop
    execute format('drop policy if exists "password change pending" on public.%I', t.relname);
    execute format('create policy "password change pending" on public.%I as restrictive for all to authenticated using (not (select password_change_pending())) with check (not (select password_change_pending()))', t.relname);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function apply_password_pending_policy() from public, anon, authenticated;
select apply_password_pending_policy();

-- Stored files (evidence) too.
drop policy if exists "password change pending" on storage.objects;
create policy "password change pending" on storage.objects as restrictive for all to authenticated
  using (not (select password_change_pending())) with check (not (select password_change_pending()));

-- 5. Accounts still flagged the old way are moved to the new flag.
update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"must_change_password": true}'::jsonb
 where raw_user_meta_data ->> 'must_change_password' = 'true';

-- 6. Passwords never reach the audit log. Any key that looks like a password, secret or token is replaced by "[hidden]"
--    before an entry is stored. This works on key names only; the account actions are logged without any password.
create or replace function audit_scrub(j jsonb) returns jsonb
language plpgsql immutable as $$
declare r jsonb; e record;
begin
  if j is null then return null; end if;
  if jsonb_typeof(j) = 'object' then
    r := '{}'::jsonb;
    for e in select key, value from jsonb_each(j) loop
      if e.key ~* '(password|passwd|pwd|secret|token)' then r := r || jsonb_build_object(e.key, '[hidden]');
      else r := r || jsonb_build_object(e.key, audit_scrub(e.value)); end if;
    end loop;
    return r;
  elsif jsonb_typeof(j) = 'array' then
    select coalesce(jsonb_agg(audit_scrub(x)), '[]'::jsonb) into r from jsonb_array_elements(j) x;
    return r;
  end if;
  return j;
end $$;

create or replace function audit_log_scrub() returns trigger language plpgsql as $$
begin
  new.changes := audit_scrub(new.changes);
  new.old_data := audit_scrub(new.old_data);
  new.new_data := audit_scrub(new.new_data);
  return new;
end $$;
drop trigger if exists audit_log_scrub_trg on audit_log;
create trigger audit_log_scrub_trg before insert on audit_log for each row execute function audit_log_scrub();
-- Account actions (invite, password reset, email change, deactivate, delete) are written by the edge functions with
-- table_name 'staff_accounts'; the Audit log page shows them as "Staff accounts".
