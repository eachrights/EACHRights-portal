-- Step: attendance by QR code on the office network, working-hours settings, fingerprint scanner import,
-- team view and corrections. Run in the SQL Editor after schema_v12.sql.
--
-- IMPORTANT: after this step staff can no longer insert or edit attendance rows directly. They clock in and out
-- only through clock_action(), which checks the QR code and that the request comes from the office network.
-- Corrections are made by managers (Team tab).

-- 1. Who may do what ----------------------------------------------------------------------------
create or replace function can_manage_attendance() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('executive_director','it_admin'), false);   -- settings, QR poster, scanner import
$$;
create or replace function can_correct_attendance() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','executive_director','it_admin'), false);
$$;

-- 2. Attendance rows remember how they were recorded ---------------------------------------------
alter table attendance
  add column if not exists source text not null default 'qr' check (source in ('qr','scanner','manual')),
  add column if not exists ip inet,
  add column if not exists edited_by uuid references profiles(id),
  add column if not exists edited_at timestamptz;
update attendance set source = 'manual' where source = 'qr' and ip is null;   -- rows from before this step
create index if not exists attendance_user_in_idx on attendance(user_id, clock_in desc);

-- Staff lose direct write access; managers keep it for corrections
drop policy if exists "attendance own insert" on attendance;
drop policy if exists "attendance own update" on attendance;
drop policy if exists "attendance own delete" on attendance;
drop policy if exists "attendance correct insert" on attendance;
create policy "attendance correct insert" on attendance for insert with check (can_correct_attendance());
drop policy if exists "attendance correct update" on attendance;
create policy "attendance correct update" on attendance for update using (can_correct_attendance()) with check (can_correct_attendance());
drop policy if exists "attendance correct delete" on attendance;
create policy "attendance correct delete" on attendance for delete using (can_correct_attendance());

create or replace function stamp_attendance_edit() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and auth.uid() is not null then new.edited_by := auth.uid(); new.edited_at := now(); end if;
  return new;
end $$;
drop trigger if exists attendance_edit_stamp on attendance;
create trigger attendance_edit_stamp before update on attendance for each row execute function stamp_attendance_edit();

-- 3. Settings: working hours (everyone can read) --------------------------------------------------
create table if not exists attendance_settings (
  id boolean primary key default true check (id),            -- exactly one row
  work_start time not null default '09:00',
  work_end time not null default '17:00',
  grace_minutes int not null default 15,
  working_days int[] not null default '{1,2,3,4,5}',         -- 1 = Monday ... 7 = Sunday
  timezone text not null default 'Africa/Nairobi'
);
insert into attendance_settings (id) values (true) on conflict do nothing;
alter table attendance_settings enable row level security;
drop policy if exists "att settings read" on attendance_settings;
create policy "att settings read" on attendance_settings for select using (auth.uid() is not null);
drop policy if exists "att settings write" on attendance_settings;
create policy "att settings write" on attendance_settings for update using (can_manage_attendance()) with check (can_manage_attendance());
grant select, update on attendance_settings to authenticated;

-- 4. Security: QR code secret and office networks (managers only, staff cannot read these) -----------
create table if not exists attendance_security (
  id boolean primary key default true check (id),
  qr_token text not null default replace(gen_random_uuid()::text, '-', ''),
  allowed_networks text[] not null default '{}',             -- CIDR ranges, e.g. 41.90.10.25/32
  require_network boolean not null default true
);
insert into attendance_security (id) values (true) on conflict do nothing;
alter table attendance_security enable row level security;
drop policy if exists "att security read" on attendance_security;
create policy "att security read" on attendance_security for select using (can_manage_attendance());
drop policy if exists "att security write" on attendance_security;
create policy "att security write" on attendance_security for update using (can_manage_attendance()) with check (can_manage_attendance());
grant select, update on attendance_security to authenticated;

-- 5. The address the server sees for this request ---------------------------------------------------
create or replace function request_ip() returns inet language plpgsql stable as $$
declare h json; raw text;
begin
  begin h := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::json; exception when others then h := '{}'::json; end;
  -- cf-connecting-ip is set by the platform's edge and cannot be supplied by the client; x-forwarded-for can
  raw := coalesce(nullif(h->>'cf-connecting-ip', ''), nullif(h->>'x-real-ip', ''), nullif(split_part(coalesce(h->>'x-forwarded-for', ''), ',', 1), ''));
  return nullif(trim(raw), '')::inet;
exception when others then return null;
end $$;

create or replace function my_network_address() returns text language sql stable security definer set search_path = public as $$
  select host(request_ip());
$$;
grant execute on function my_network_address() to authenticated;

-- 6. Clock in or out (the only way staff create attendance) -----------------------------------------
create or replace function clock_action(p_token text, p_project uuid default null) returns jsonb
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

  day_start := date_trunc('day', now() at time zone cfg.timezone) at time zone cfg.timezone;
  select * into open_row from attendance where user_id = me and clock_out is null order by clock_in desc limit 1;

  -- a second scan within a minute is almost always an accident
  if exists (select 1 from attendance where user_id = me and greatest(clock_in, coalesce(clock_out, clock_in)) > now() - interval '60 seconds') then
    raise exception 'Your attendance was just recorded. Wait a minute before scanning again.';
  end if;

  if open_row.id is not null and open_row.clock_in >= day_start then
    update attendance set clock_out = now() where id = open_row.id;
    return jsonb_build_object('action', 'clocked_out', 'at', now(), 'since', open_row.clock_in);
  end if;

  if open_row.id is not null then      -- forgot to clock out on an earlier day: close it at closing time, then start today
    closing := greatest(open_row.clock_in, ((open_row.clock_in at time zone cfg.timezone)::date + cfg.work_end) at time zone cfg.timezone);
    update attendance set clock_out = closing, note = coalesce(note || ' ', '') || '(closed automatically: no clock-out)' where id = open_row.id;
  end if;
  insert into attendance (user_id, project_id, clock_in, source, ip) values (me, p_project, now(), 'qr', ip);
  return jsonb_build_object('action', 'clocked_in', 'at', now());
end $$;
grant execute on function clock_action(text, uuid) to authenticated;

-- 7. Replace the QR code (old posters stop working) ------------------------------------------------------
create or replace function rotate_qr_token() returns text language plpgsql security definer set search_path = public as $$
declare t text := replace(gen_random_uuid()::text, '-', '');
begin
  if not can_manage_attendance() then raise exception 'Not allowed'; end if;
  update attendance_security set qr_token = t where id;   -- the database refuses an UPDATE with no WHERE
  return t;
end $$;
grant execute on function rotate_qr_token() to authenticated;

-- 8. Fingerprint scanner ------------------------------------------------------------------------------------
create table if not exists attendance_scanner_map (
  scanner_id text primary key,                                -- the person's ID on the scanner
  user_id uuid not null references profiles(id) on delete cascade
);
alter table attendance_scanner_map enable row level security;
drop policy if exists "scanner map read" on attendance_scanner_map;
create policy "scanner map read" on attendance_scanner_map for select using (can_manage_attendance());
drop policy if exists "scanner map write" on attendance_scanner_map;
create policy "scanner map write" on attendance_scanner_map for all using (can_manage_attendance()) with check (can_manage_attendance());
grant select, insert, update, delete on attendance_scanner_map to authenticated;

-- p_rows = [{"scanner_id":"12","clock_in":"2026-12-01T08:55:00+03:00","clock_out":"2026-12-01T17:10:00+03:00"}]
-- A day that already has attendance for that person is left alone (so QR and scanner never double count).
create or replace function import_scanner_punches(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; uid uuid; tz text; n_in int := 0; n_skip int := 0; n_unmapped int := 0; cin timestamptz; cout timestamptz;
begin
  if not can_manage_attendance() then raise exception 'Not allowed to import scanner data'; end if;
  select timezone into tz from attendance_settings;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    select user_id into uid from attendance_scanner_map where scanner_id = r->>'scanner_id';
    if uid is null then n_unmapped := n_unmapped + 1; continue; end if;
    cin := (r->>'clock_in')::timestamptz; cout := (r->>'clock_out')::timestamptz;
    if cout is null or cout <= cin then n_skip := n_skip + 1; continue; end if;
    if exists (select 1 from attendance where user_id = uid and (clock_in at time zone tz)::date = (cin at time zone tz)::date) then
      n_skip := n_skip + 1; continue;
    end if;
    insert into attendance (user_id, clock_in, clock_out, source) values (uid, cin, cout, 'scanner');
    n_in := n_in + 1;
  end loop;
  return jsonb_build_object('imported', n_in, 'skipped', n_skip, 'unmapped', n_unmapped);
end $$;
grant execute on function import_scanner_punches(jsonb) to authenticated;
