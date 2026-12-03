-- Step: registered phones for clocking in, and a reset for attendance records. Run once after v21.

-- 1. Phones ---------------------------------------------------------------------------------------
create table if not exists attendance_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  device_id text not null,                       -- random id the phone's browser keeps
  label text not null default 'My phone',
  created_at timestamptz not null default now(),
  last_used timestamptz,
  unique (device_id)
);
create index if not exists attendance_devices_user_idx on attendance_devices(user_id);
alter table attendance_devices enable row level security;
drop policy if exists "devices read" on attendance_devices;
create policy "devices read" on attendance_devices for select using (user_id = auth.uid() or can_manage_attendance());
grant select on attendance_devices to authenticated;

-- When on, only a registered phone can clock in. Off by default so nobody is locked out on day one.
alter table attendance_settings add column if not exists require_registered_device boolean not null default false;

-- A person registers up to two phones for themselves.
create or replace function register_phone(p_device text, p_label text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); n int; new_id uuid;
begin
  if me is null then raise exception 'Sign in first'; end if;
  if coalesce(trim(p_device), '') = '' then raise exception 'This phone could not be identified. Try again.'; end if;
  if exists (select 1 from attendance_devices where device_id = p_device and user_id = me) then
    raise exception 'This phone is already registered to you.';
  end if;
  if exists (select 1 from attendance_devices where device_id = p_device) then
    raise exception 'This phone is registered to someone else. Ask an administrator to remove it first.';
  end if;
  select count(*) into n from attendance_devices where user_id = me;
  if n >= 2 then raise exception 'You already have two phones registered. Remove one first.'; end if;
  insert into attendance_devices (user_id, device_id, label)
  values (me, p_device, left(coalesce(nullif(trim(p_label), ''), 'My phone'), 60)) returning id into new_id;
  return new_id;
end $$;
grant execute on function register_phone(text, text) to authenticated;

-- A person removes their own phone; managers can remove anyone's (for a lost or replaced phone).
create or replace function remove_phone(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from attendance_devices where id = p_id and (user_id = auth.uid() or can_manage_attendance());
  if not found then raise exception 'Nothing was removed. You may not have permission.'; end if;
end $$;
grant execute on function remove_phone(uuid) to authenticated;

-- 2. clock_action now also checks the phone (replaces the v13 version) -----------------------------
drop function if exists clock_action(text, uuid);
create or replace function clock_action(p_token text, p_project uuid default null, p_device text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sec attendance_security%rowtype; cfg attendance_settings%rowtype; ip inet := request_ip();
        open_row attendance%rowtype; me uuid := auth.uid(); day_start timestamptz; closing timestamptz; ok boolean;
begin
  if me is null then raise exception 'Sign in first'; end if;
  select * into sec from attendance_security;
  select * into cfg from attendance_settings;

  if coalesce(p_token, '') = '' or p_token is distinct from sec.qr_token then
    raise exception 'Scan the QR code at the office to clock in or out. This code is missing or no longer valid.';
  end if;
  if sec.require_network then
    if coalesce(array_length(sec.allowed_networks, 1), 0) = 0 then
      raise exception 'The office network has not been set up yet. Ask an administrator to add it under Attendance, Settings.';
    end if;
    select exists (select 1 from unnest(sec.allowed_networks) n where ip is not null and ip <<= n::inet) into ok;
    if not ok then raise exception 'You are not on the office network. Connect to the office Wi-Fi and try again.'; end if;
  end if;
  if cfg.require_registered_device then
    update attendance_devices set last_used = now() where user_id = me and device_id = coalesce(p_device, '');
    if not found then
      raise exception 'This phone is not registered. Register it under Attendance, My phones (you can register two phones).';
    end if;
  end if;

  day_start := date_trunc('day', now() at time zone cfg.timezone) at time zone cfg.timezone;
  select * into open_row from attendance where user_id = me and clock_out is null order by clock_in desc limit 1;

  if exists (select 1 from attendance where user_id = me and greatest(clock_in, coalesce(clock_out, clock_in)) > now() - interval '60 seconds') then
    raise exception 'Your attendance was just recorded. Wait a minute before scanning again.';
  end if;

  if open_row.id is not null and open_row.clock_in >= day_start then
    update attendance set clock_out = now() where id = open_row.id;
    return jsonb_build_object('action', 'clocked_out', 'at', now(), 'since', open_row.clock_in);
  end if;

  if open_row.id is not null then
    closing := greatest(open_row.clock_in, ((open_row.clock_in at time zone cfg.timezone)::date + cfg.work_end) at time zone cfg.timezone);
    update attendance set clock_out = closing, note = coalesce(note || ' ', '') || '(closed automatically: no clock-out)' where id = open_row.id;
  end if;
  insert into attendance (user_id, project_id, clock_in, source, ip) values (me, p_project, now(), 'qr', ip);
  return jsonb_build_object('action', 'clocked_in', 'at', now());
end $$;
grant execute on function clock_action(text, uuid, text) to authenticated;

-- 3. Reset attendance to zero (executive director and IT admin only) -------------------------------
-- Deletes every attendance record for everyone. Working hours, the QR code, office networks, the scanner
-- ID map and registered phones are kept. This cannot be undone.
create or replace function reset_attendance(p_confirm text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not can_manage_attendance() then raise exception 'Not allowed'; end if;
  if p_confirm is distinct from 'RESET' then raise exception 'Type RESET to confirm.'; end if;
  delete from attendance where true;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function reset_attendance(text) to authenticated;
