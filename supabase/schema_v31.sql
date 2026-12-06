-- Step: data quality review loop. Run once after v30.
-- What it adds:
--   * "Return for correction": a reviewer sends an indicator value or form submission back to the person with a comment.
--     The person fixes it and sends it again, with a short note on what they changed. Reject becomes final.
--   * A history of every review step (who, when, what they said) in review_events.
--   * Range checks: each indicator can have a minimum and a maximum (an indicator in % is held to 0-100).
--     A value outside the range cannot be saved, so it can never reach a report.
--   * Duplicate detection: two helper functions the portal uses to flag possible duplicates before approval.
--   * Period locking: once a reporting period is signed off and locked, no value or submission in it can be
--     added, changed, approved or deleted until the executive director or IT unlocks it (with a reason).

-- 1. Status "returned" -------------------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in select conname, conrelid::regclass as tbl from pg_constraint
           where contype = 'c' and conrelid in ('indicator_values'::regclass, 'form_submissions'::regclass)
             and pg_get_constraintdef(oid) ilike '%status%' loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
  end loop;
end $$;
alter table indicator_values add constraint indicator_values_status_check
  check (status in ('draft', 'submitted', 'approved', 'rejected', 'returned'));
alter table form_submissions add constraint form_submissions_status_check
  check (status in ('submitted', 'approved', 'rejected', 'returned'));

-- 2. Review columns ----------------------------------------------------------------------------------------
--   review_note   what the reviewer said when returning, rejecting or approving
--   response_note what the person said when they sent a returned item again
alter table indicator_values
  add column if not exists review_note text,
  add column if not exists reviewed_by uuid,           -- no foreign key on purpose: keeps profiles(...) lookups unambiguous
  add column if not exists reviewed_by_name text,
  add column if not exists reviewed_at timestamptz,
  add column if not exists response_note text;
alter table form_submissions
  add column if not exists review_note text,
  add column if not exists reviewed_by uuid,           -- no foreign key on purpose: keeps profiles(...) lookups unambiguous
  add column if not exists reviewed_by_name text,
  add column if not exists reviewed_at timestamptz,
  add column if not exists response_note text;

-- Range limits per indicator. Leave empty for "no limit" (an indicator in % is still held to 0-100).
alter table indicators
  add column if not exists min_value numeric,
  add column if not exists max_value numeric;

-- 3. Who may edit what -------------------------------------------------------------------------------------
-- The person who entered a value can correct it while it is a draft, waiting, or returned. Rejected is final.
drop policy if exists "values own edit" on indicator_values;
create policy "values own edit" on indicator_values for update
  using (entered_by = auth.uid() and status in ('draft', 'submitted', 'returned'))
  with check (entered_by = auth.uid() and status in ('draft', 'submitted'));
drop policy if exists "values own delete" on indicator_values;
create policy "values own delete" on indicator_values for delete
  using (entered_by = auth.uid() and status in ('draft', 'submitted', 'returned', 'rejected'));

-- Same for form submissions: correcting a returned submission sends it again.
drop policy if exists "submissions own edit" on form_submissions;
create policy "submissions own edit" on form_submissions for update
  using (submitted_by = auth.uid() and status in ('submitted', 'returned'))
  with check (submitted_by = auth.uid() and status = 'submitted');
drop policy if exists "submissions delete" on form_submissions;
create policy "submissions delete" on form_submissions for delete
  using ((submitted_by = auth.uid() and status in ('submitted', 'returned')) or can_approve_indicators());

-- 4. Review rules and history ------------------------------------------------------------------------------
create table if not exists review_events (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  actor_name text,
  table_name text not null check (table_name in ('indicator_values', 'form_submissions')),
  row_id uuid not null,                    -- no foreign key on purpose: the history stays if the row is deleted
  project_id uuid,
  owner_id uuid,                           -- the person who entered the value or sent the submission
  action text not null check (action in ('submitted', 'resubmitted', 'approved', 'returned', 'rejected')),
  comment text
);
create index if not exists review_events_row_idx on review_events (table_name, row_id, at);
create index if not exists review_events_project_idx on review_events (project_id, at desc);

alter table review_events enable row level security;
drop policy if exists "review events read" on review_events;
create policy "review events read" on review_events for select
  using (owner_id = auth.uid() or actor = auth.uid() or can_approve_indicators() or can_view_data());
revoke all on review_events from anon, authenticated;
grant select on review_events to authenticated;          -- written only by the trigger below
grant usage, select on sequence review_events_id_seq to authenticated;

-- Before the change is saved: returning or rejecting needs a comment, and the reviewer is stamped on the row.
create or replace function stamp_review() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is not distinct from old.status then return new; end if;
  if new.status in ('returned', 'rejected') then
    if new.review_note is null or btrim(new.review_note) = '' then
      raise exception 'Please write a comment explaining what is wrong, so the person knows what to fix.';
    end if;
    new.review_note := btrim(new.review_note);
    new.reviewed_by := auth.uid();
    new.reviewed_by_name := (select full_name from profiles where id = auth.uid());
    new.reviewed_at := now();
    new.response_note := null;
  elsif new.status = 'approved' then
    new.reviewed_by := auth.uid();
    new.reviewed_by_name := (select full_name from profiles where id = auth.uid());
    new.reviewed_at := now();
    new.review_note := nullif(btrim(coalesce(new.review_note, '')), '');
  elsif new.status = 'submitted' and old.status in ('returned', 'rejected', 'draft') then
    -- sent again: the earlier comment stays in the history, the row starts clean
    new.review_note := null;
    new.reviewed_by := null;
    new.reviewed_by_name := null;
    new.reviewed_at := null;
    new.response_note := nullif(btrim(coalesce(new.response_note, '')), '');
  end if;
  return new;
end $$;

drop trigger if exists indicator_values_stamp_review on indicator_values;
create trigger indicator_values_stamp_review before update of status on indicator_values
  for each row execute function stamp_review();
drop trigger if exists form_submissions_stamp_review on form_submissions;
create trigger form_submissions_stamp_review before update of status on form_submissions
  for each row execute function stamp_review();

-- After the change is saved: write it into the history.
create or replace function log_review() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid; own uuid; act text; cmt text; aname text;
begin
  select full_name into aname from profiles where id = auth.uid();
  if tg_table_name = 'indicator_values' then
    select project_id into pid from indicators where id = new.indicator_id;
    own := new.entered_by;
  else
    pid := new.project_id;
    own := new.submitted_by;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'submitted' then return null; end if;
    act := 'submitted';
  else
    if new.status is not distinct from old.status then return null; end if;
    act := case new.status
      when 'submitted' then case when old.status in ('returned', 'rejected') then 'resubmitted' else 'submitted' end
      when 'approved' then 'approved'
      when 'returned' then 'returned'
      when 'rejected' then 'rejected'
      else null end;
    if act is null then return null; end if;
    cmt := case act when 'resubmitted' then new.response_note else new.review_note end;
  end if;

  insert into review_events (actor, actor_name, table_name, row_id, project_id, owner_id, action, comment)
  values (auth.uid(), aname, tg_table_name, new.id, pid, own, act, cmt);
  return null;
exception when others then
  raise warning 'log_review failed: %', sqlerrm;   -- a failure to log must not block the review itself
  return null;
end $$;

drop trigger if exists indicator_values_log_review on indicator_values;
create trigger indicator_values_log_review after insert or update of status on indicator_values
  for each row execute function log_review();
drop trigger if exists form_submissions_log_review on form_submissions;
create trigger form_submissions_log_review after insert or update of status on form_submissions
  for each row execute function log_review();

-- 5. Range checks ------------------------------------------------------------------------------------------
create or replace function check_value_range() returns trigger
language plpgsql security definer set search_path = public as $$
declare i indicators%rowtype; lo numeric; hi numeric; nm text;
begin
  select * into i from indicators where id = new.indicator_id;
  if not found then return new; end if;
  lo := i.min_value; hi := i.max_value;
  if btrim(coalesce(i.unit, '')) = '%' then lo := coalesce(lo, 0); hi := coalesce(hi, 100); end if;
  nm := coalesce(nullif(i.code || ' ', ' '), '') || i.name;
  if lo is not null and new.value < lo then
    raise exception 'The value % is below the lowest allowed for "%" (minimum %). Check the number, or ask IT to change the limit.', new.value, nm, lo;
  end if;
  if hi is not null and new.value > hi then
    raise exception 'The value % is above the highest allowed for "%" (maximum %). Check the number, or ask IT to change the limit.', new.value, nm, hi;
  end if;
  return new;
end $$;

drop trigger if exists indicator_values_check_range on indicator_values;
create trigger indicator_values_check_range before insert or update of value, indicator_id on indicator_values
  for each row execute function check_value_range();

-- 6. Duplicate detection -----------------------------------------------------------------------------------
-- Run as the person asking, so row rules still decide what they can see. Nothing is blocked: the portal shows
-- a warning and the reviewer decides.
-- Values typed in by hand: same indicator, same period and the same number, still waiting or already approved.
create or replace function duplicate_values(p_ids uuid[])
returns table (id uuid, duplicate_of uuid, duplicate_status text, duplicate_by uuid, duplicate_at date)
language sql stable as $$
  select a.id, b.id, b.status, b.entered_by, b.period
    from indicator_values a
    join indicator_values b on b.indicator_id = a.indicator_id and b.period = a.period and b.value = a.value
                           and b.id <> a.id and b.status in ('submitted', 'approved')
   where a.id = any (p_ids) and a.source_submission_id is null and b.source_submission_id is null;
$$;

-- Form submissions: same form, same project and exactly the same answers.
create or replace function duplicate_submissions(p_ids uuid[])
returns table (id uuid, duplicate_of uuid, duplicate_status text, duplicate_by uuid, duplicate_at timestamptz)
language sql stable as $$
  select a.id, b.id, b.status, b.submitted_by, b.created_at
    from form_submissions a
    join form_submissions b on b.form_id = a.form_id and b.project_id is not distinct from a.project_id
                           and b.answers = a.answers and b.id <> a.id and b.status in ('submitted', 'approved')
   where a.id = any (p_ids);
$$;
grant execute on function duplicate_values(uuid[]), duplicate_submissions(uuid[]) to authenticated;

-- 7. Reporting periods that can be locked ------------------------------------------------------------------
create table if not exists reporting_periods (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  label text,
  status text not null default 'open' check (status in ('open', 'locked')),
  locked_by uuid,
  locked_by_name text,
  locked_at timestamptz,
  signoff_note text,
  unlocked_by uuid,
  unlocked_by_name text,
  unlocked_at timestamptz,
  unlock_reason text,
  created_at timestamptz not null default now(),
  unique (project_id, period_start),
  check (period_end >= period_start)
);
create index if not exists reporting_periods_project_idx on reporting_periods (project_id, period_start);

alter table reporting_periods enable row level security;
drop policy if exists "periods read" on reporting_periods;
create policy "periods read" on reporting_periods for select using (can_see_project(project_id));
revoke all on reporting_periods from anon, authenticated;
grant select on reporting_periods to authenticated;       -- changed only through lock_period() and unlock_period()

create or replace function can_lock_periods() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('me_manager', 'executive_director'), false);
$$;
create or replace function can_unlock_periods() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('executive_director', 'it_admin'), false);
$$;
create or replace function period_is_locked(p_project uuid, p_day date) returns boolean
language sql stable security definer set search_path = public as $$
  select p_project is not null and p_day is not null and exists (
    select 1 from reporting_periods where project_id = p_project and status = 'locked' and p_day between period_start and period_end);
$$;
grant execute on function can_lock_periods(), can_unlock_periods(), period_is_locked(uuid, date) to authenticated;

-- Sign off a period. Refused while anything in it is still waiting for review or waiting for a correction.
create or replace function lock_period(p_project uuid, p_start date, p_end date, p_label text default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare waiting int; held int; pid uuid;
begin
  if not can_lock_periods() then raise exception 'Only the M&E manager or the executive director can sign off a period.'; end if;
  if not can_see_project(p_project) then raise exception 'You do not have access to this project.'; end if;
  if p_end < p_start then raise exception 'The period ends before it starts.'; end if;

  select count(*) into waiting from indicator_values v join indicators i on i.id = v.indicator_id
   where i.project_id = p_project and v.period between p_start and p_end and v.status in ('submitted', 'returned');
  select count(*) into held from form_submissions s
   where s.project_id = p_project and s.created_at::date between p_start and p_end and s.status in ('submitted', 'returned');
  if waiting + held > 0 then
    raise exception 'Cannot lock this period yet: % indicator value(s) and % form submission(s) are still waiting for review or correction. Approve, return or reject them first.', waiting, held;
  end if;

  insert into reporting_periods (project_id, period_start, period_end, label, status, locked_by, locked_by_name, locked_at, signoff_note, unlocked_by, unlocked_by_name, unlocked_at, unlock_reason)
  values (p_project, p_start, p_end, p_label, 'locked', auth.uid(), (select full_name from profiles where id = auth.uid()), now(), nullif(btrim(coalesce(p_note, '')), ''), null, null, null, null)
  on conflict (project_id, period_start) do update
    set period_end = excluded.period_end, label = coalesce(excluded.label, reporting_periods.label), status = 'locked',
        locked_by = auth.uid(), locked_by_name = excluded.locked_by_name, locked_at = now(), signoff_note = excluded.signoff_note,
        unlocked_by = null, unlocked_by_name = null, unlocked_at = null, unlock_reason = null
  returning id into pid;
  return pid;
end $$;

create or replace function unlock_period(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_unlock_periods() then raise exception 'Only the executive director or IT can unlock a period.'; end if;
  if p_reason is null or btrim(p_reason) = '' then raise exception 'Please give the reason for unlocking this period.'; end if;
  update reporting_periods
     set status = 'open', unlocked_by = auth.uid(), unlocked_by_name = (select full_name from profiles where id = auth.uid()), unlocked_at = now(), unlock_reason = btrim(p_reason)
   where id = p_id and status = 'locked';
  if not found then raise exception 'That period is not locked.'; end if;
end $$;
grant execute on function lock_period(uuid, date, date, text, text), unlock_period(uuid, text) to authenticated;

-- 8. The lock itself: nothing in a locked period can be added, changed, approved or deleted -----------------
create or replace function guard_locked_value() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  if tg_op = 'DELETE' then
    select project_id into pid from indicators where id = old.indicator_id;
    if pid is null then return old; end if;           -- the indicator (or project) is being deleted as a whole
    if period_is_locked(pid, old.period) then
      raise exception 'This reporting period is locked (signed off). Ask the executive director or IT to unlock it first.';
    end if;
    return old;
  end if;
  select project_id into pid from indicators where id = new.indicator_id;
  if period_is_locked(pid, new.period) then
    raise exception 'This reporting period is locked (signed off), so values in it cannot be added or changed. Ask the executive director or IT to unlock it first.';
  end if;
  if tg_op = 'UPDATE' and (old.period is distinct from new.period or old.indicator_id is distinct from new.indicator_id) then
    select project_id into pid from indicators where id = old.indicator_id;
    if period_is_locked(pid, old.period) then
      raise exception 'This value belongs to a locked (signed off) reporting period and cannot be moved.';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists indicator_values_guard_lock on indicator_values;
create trigger indicator_values_guard_lock before insert or update or delete on indicator_values
  for each row execute function guard_locked_value();

create or replace function guard_locked_submission() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if period_is_locked(new.project_id, new.created_at::date) then
      raise exception 'This reporting period is locked (signed off), so new submissions cannot be added to it.';
    end if;
    return new;
  end if;
  -- a project being deleted sets project_id to null on its submissions: let that through
  if tg_op = 'UPDATE' and new.project_id is null and old.project_id is not null
     and not exists (select 1 from projects where id = old.project_id) then
    return new;
  end if;
  if period_is_locked(old.project_id, old.created_at::date) then
    raise exception 'This reporting period is locked (signed off). Ask the executive director or IT to unlock it first.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists form_submissions_guard_lock on form_submissions;
create trigger form_submissions_guard_lock before insert or update or delete on form_submissions
  for each row execute function guard_locked_submission();

-- 9. Notifications: tell people when something is returned, with the comment ------------------------------
create or replace function notify_indicator_value() returns trigger
language plpgsql security definer set search_path = public as $$
declare iname text; pid uuid; label text; a uuid; who text; waiting boolean := false; again boolean := false;
begin
  select name, project_id into iname, pid from indicators where id = new.indicator_id;
  label := coalesce(iname, 'an indicator') || ' (' || to_char(new.period, 'Mon YYYY') || ')';

  if tg_op = 'INSERT' then
    waiting := (new.status = 'submitted');
  else
    if new.status is not distinct from old.status then return null; end if;
    waiting := (new.status = 'submitted');
    again := waiting and old.status in ('returned', 'rejected');
  end if;

  if waiting then
    select coalesce(full_name, email, 'A colleague') into who from profiles where id = new.entered_by;
    who := coalesce(who, 'A colleague');
    for a in select approvers_for_project(pid) loop
      perform notify(a, 'value_waiting',
        case when again then 'A corrected indicator value is waiting for review' else 'An indicator value is waiting for review' end,
        who || case when again then ' corrected and sent again ' else ' submitted ' end || label || '.'
          || coalesce(' Note: ' || nullif(new.response_note, ''), ''),
        'approvals', 'indicator_values', new.id);
    end loop;
    return null;
  end if;

  if tg_op = 'UPDATE' and new.source_submission_id is null then
    if new.status = 'returned' then
      perform notify(new.entered_by, 'value_returned', 'Your indicator value needs a correction',
        label || ' was returned. Reviewer says: ' || coalesce(new.review_note, '') || ' Open Indicators, correct it and send it again.',
        'indicators', 'indicator_values', new.id);
    elsif new.status = 'rejected' then
      perform notify(new.entered_by, 'value_rejected', 'Your indicator value was rejected',
        label || ' was rejected. Reason: ' || coalesce(new.review_note, '') , 'indicators', 'indicator_values', new.id);
    elsif new.status = 'approved' then
      perform notify(new.entered_by, 'value_approved', 'Your indicator value was approved',
        label || ' was approved.', 'indicators', 'indicator_values', new.id);
    end if;
  end if;
  return null;
end $$;

create or replace function notify_submission() returns trigger
language plpgsql security definer set search_path = public as $$
declare ftitle text; who text; a uuid; again boolean := false;
begin
  select title into ftitle from forms where id = new.form_id;
  ftitle := coalesce(ftitle, 'a form');

  if tg_op = 'INSERT' then
    if new.status = 'submitted' then
      select coalesce(full_name, email, 'A colleague') into who from profiles where id = new.submitted_by;
      who := coalesce(who, 'A colleague');
      for a in select approvers_for_project(new.project_id) loop
        perform notify(a, 'submission_waiting', 'A submission is waiting for review',
          who || ' submitted "' || ftitle || '".', 'approvals', 'form_submissions', new.id);
      end loop;
    end if;
    return null;
  end if;

  if new.status is not distinct from old.status then return null; end if;
  if new.status = 'submitted' and old.status in ('returned', 'rejected') then
    select coalesce(full_name, email, 'A colleague') into who from profiles where id = new.submitted_by;
    who := coalesce(who, 'A colleague');
    for a in select approvers_for_project(new.project_id) loop
      perform notify(a, 'submission_waiting', 'A corrected submission is waiting for review',
        who || ' corrected and sent "' || ftitle || '" again.' || coalesce(' Note: ' || nullif(new.response_note, ''), ''),
        'approvals', 'form_submissions', new.id);
    end loop;
  elsif new.status = 'returned' then
    perform notify(new.submitted_by, 'submission_returned', 'Your submission needs a correction',
      'Your "' || ftitle || '" submission was returned. Reviewer says: ' || coalesce(new.review_note, '') || ' Open the Data table, correct it and save to send it again.',
      'data', 'form_submissions', new.id);
  elsif new.status = 'rejected' then
    perform notify(new.submitted_by, 'submission_rejected', 'Your submission was rejected',
      'Your "' || ftitle || '" submission was rejected. Reason: ' || coalesce(new.review_note, ''), 'data', 'form_submissions', new.id);
  elsif new.status = 'approved' then
    perform notify(new.submitted_by, 'submission_approved', 'Your submission was approved',
      'Your "' || ftitle || '" submission was approved.', 'data', 'form_submissions', new.id);
  end if;
  return null;
end $$;

-- 10. Audit: who locked and unlocked what, and every range or role change on these tables ----------------
do $$
begin
  if to_regprocedure('audit_row_change()') is not null then
    drop trigger if exists audit_reporting_periods on reporting_periods;
    create trigger audit_reporting_periods after insert or update or delete on reporting_periods
      for each row execute function audit_row_change();
  end if;
end $$;
