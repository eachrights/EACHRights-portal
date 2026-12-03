-- Step: let the executive director (as well as IT) invite staff and assign roles.
-- Run in the SQL Editor after schema_v6.sql, then redeploy the invite-staff function.

create or replace function can_assign_roles() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('it_admin','executive_director'), false);
$$;

-- IT keeps its existing full write access ("profiles admin write"); add the executive director.
drop policy if exists "profiles role assign" on profiles;
create policy "profiles role assign" on profiles for update
  using (can_assign_roles()) with check (can_assign_roles());

-- Guard rails, applied to people signed in through the portal (the SQL Editor is not affected):
--  * nobody can change their own role
--  * only IT can grant, or take away, the it_admin role
create or replace function guard_role_change() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and auth.uid() is not null then
    if old.id = auth.uid() then
      raise exception 'You cannot change your own role';
    end if;
    if (new.role = 'it_admin' or old.role = 'it_admin') and my_role() <> 'it_admin' then
      raise exception 'Only IT can grant or remove the IT admin role';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard_role on profiles;
create trigger profiles_guard_role before update on profiles for each row execute function guard_role_change();
