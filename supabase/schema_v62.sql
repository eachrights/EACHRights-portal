-- schema_v62: clock in and out from your own phone without signing in. Run after v22. Safe to run again.
-- The phone keeps a random secret; only its hash is stored. It can clock in or out and nothing else.
-- Removing the phone (Attendance, My phones) or deactivating the person stops it at once.
alter table attendance_devices add column if not exists clock_key_hash text;

create or replace function enable_quick_clock(p_device text, p_label text default null) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if me is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from attendance_devices where user_id = me and device_id = p_device) then
    perform register_phone(p_device, p_label);   -- same rules as registering: two phones, one owner each
  end if;
  update attendance_devices set clock_key_hash = encode(sha256(convert_to(secret, 'UTF8')), 'hex') where user_id = me and device_id = p_device;
  return secret;
end $$;

create or replace function disable_quick_clock(p_device text) returns void
language sql security definer set search_path = public as $$
  update attendance_devices set clock_key_hash = null where user_id = auth.uid() and device_id = p_device;
$$;

-- p_confirm false only says who the phone belongs to and what the button would do.
create or replace function quick_clock(p_token text, p_key text, p_confirm boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d attendance_devices%rowtype; who text; tz text; result jsonb;
        old_sub text := current_setting('request.jwt.claim.sub', true); old_claims text := current_setting('request.jwt.claims', true);
begin
  select * into d from attendance_devices where clock_key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex');
  if not found then raise exception 'This phone is not recognised. Sign in and turn on clocking without signing in again.'; end if;
  select full_name into who from profiles where id = d.user_id and active is not false;
  if not found then raise exception 'This account is not active. Contact IT.'; end if;
  if p_token is distinct from (select qr_token from attendance_security) then
    raise exception 'This QR code is no longer valid. Scan the current one at the office.';
  end if;

  if not p_confirm then
    select timezone into tz from attendance_settings;
    return jsonb_build_object('name', who, 'clocked_in', exists (select 1 from attendance where user_id = d.user_id and clock_out is null
      and clock_in >= date_trunc('day', now() at time zone tz) at time zone tz));
  end if;

  -- Act as the phone's owner for this one call, so clock_action applies all of its usual checks.
  perform set_config('request.jwt.claim.sub', d.user_id::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', d.user_id, 'role', 'authenticated')::text, true);
  result := clock_action(p_token, null, d.device_id);
  perform set_config('request.jwt.claim.sub', coalesce(old_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(old_claims, ''), true);
  return result || jsonb_build_object('name', who);
end $$;

revoke all on function enable_quick_clock(text, text), disable_quick_clock(text), quick_clock(text, text, boolean) from public;
grant execute on function enable_quick_clock(text, text), disable_quick_clock(text) to authenticated;
grant execute on function quick_clock(text, text, boolean) to anon, authenticated;
