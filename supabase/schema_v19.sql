-- Step: edit, reset password for, deactivate and delete staff. Run after schema_v18.sql,
-- then deploy the NEW function:  supabase functions deploy manage-staff
-- (and redeploy invite-staff so new accounts also get their email stored).

alter table profiles add column if not exists email text;
alter table profiles add column if not exists active boolean not null default true;

-- fill in the email for people who already exist
update profiles p set email = u.email from auth.users u where u.id = p.id and p.email is null;

-- new accounts store their email too
create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name, email) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email), new.email);
  return new;
end $$;

-- Only the manage-staff function (service role) may change email or active; people cannot edit their own.
create or replace function guard_profile_account_fields() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (new.email is distinct from old.email or new.active is distinct from old.active) then
    raise exception 'Email and active status can only be changed from Admin > Staff and roles > Manage';
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard_account on profiles;
create trigger profiles_guard_account before update on profiles for each row execute function guard_profile_account_fields();
