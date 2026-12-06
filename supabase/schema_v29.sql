-- Step: notifications and reminders. Run once after v28. No new packages.
-- What it adds:
--   * a notifications table (what each person sees in the bell/list), filled by triggers and by run_reminders()
--   * notification_settings (each person can switch emails off; in-app notifications always stay on)
--   * triggers for: requisitions (waiting for Finance / the executive director, cleared, approved, rejected),
--     form submissions and indicator values (waiting for review, approved, rejected), leave decisions
--   * run_reminders(): report due soon / today / overdue, period data overdue, requisitions and reviews left waiting
--   * run_reminders_now(): the same, for IT to run by hand from the Notifications page
-- Emails are sent by the send-notification-emails function; schedules are in schema_v29b_schedules.sql.
-- A failure to notify never blocks the action itself (approving, submitting, etc.).

-- 1. Notifications ------------------------------------------------------------------------------------------
create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null,                 -- requisition_waiting, submission_rejected, report_due, data_overdue, ...
  title text not null,
  body text,
  link text,                          -- portal page to open: finance, requisitions, approvals, data, indicators, leave
  related_table text,
  related_id uuid,
  dedupe_key text,                    -- reminders use this so the same reminder is never created twice for a person
  created_at timestamptz not null default now(),
  read_at timestamptz,
  emailed_at timestamptz,
  email_attempts int not null default 0,
  email_error text
);
create index if not exists notifications_user_idx on notifications (user_id, created_at desc);
create index if not exists notifications_unemailed_idx on notifications (created_at) where emailed_at is null;
create unique index if not exists notifications_dedupe_idx on notifications (user_id, dedupe_key) where dedupe_key is not null;

alter table notifications enable row level security;
drop policy if exists "notifications read own" on notifications;
create policy "notifications read own" on notifications for select using (user_id = auth.uid());
drop policy if exists "notifications mark read" on notifications;
create policy "notifications mark read" on notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());

-- People can read their own notifications and mark them read. They cannot create, edit or delete them.
revoke all on notifications from anon, authenticated;
grant select on notifications to authenticated;
grant update (read_at) on notifications to authenticated;

-- 2. Email preference ---------------------------------------------------------------------------------------
create table if not exists notification_settings (
  user_id uuid primary key default auth.uid() references profiles(id) on delete cascade,
  email_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table notification_settings enable row level security;
drop policy if exists "notification settings own" on notification_settings;
create policy "notification settings own" on notification_settings for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on notification_settings to authenticated;

-- 3. Live updates: the bell and the pop-up alert use Supabase Realtime (the app also checks every minute) -----
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table notifications;
  end if;
end $$;

-- 4. Helpers (only used inside the functions below) ---------------------------------------------------------
-- Creates one notification. Returns true if a new one was made. Never raises: a failure here must not block the action.
-- The person who caused the event is not told about their own action (unless p_self is true, used by reminders).
create or replace function notify(
  p_user uuid, p_kind text, p_title text, p_body text, p_link text,
  p_table text default null, p_id uuid default null, p_dedupe text default null, p_self boolean default false
) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then return false; end if;
  if not p_self and p_user = auth.uid() then return false; end if;
  if not exists (select 1 from profiles where id = p_user and coalesce(active, true)) then return false; end if;
  insert into notifications (user_id, kind, title, body, link, related_table, related_id, dedupe_key)
  values (p_user, p_kind, p_title, p_body, p_link, p_table, p_id, p_dedupe)
  on conflict do nothing;
  return found;
exception when others then
  raise warning 'notify failed: %', sqlerrm;
  return false;
end $$;

-- Who reviews data for a project: managers and M&E managers on the project, and the executive director.
create or replace function approvers_for_project(p_project uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select p.id from profiles p
   where coalesce(p.active, true)
     and p.role in ('project_manager', 'me_manager', 'executive_director')
     and (p_project is null
          or p.role = 'executive_director'
          or p.can_assign_roles
          or exists (select 1 from project_members pm where pm.project_id = p_project and pm.user_id = p.id)
          or exists (select 1 from projects pr where pr.id = p_project and pr.manager_id = p.id));
$$;

-- Who is told about a project's deadlines: its manager and assistant (or, if neither is set, its reviewers).
create or replace function project_contacts(p_project uuid) returns setof uuid
language plpgsql stable security definer set search_path = public as $$
begin
  return query
    select t.u from (
      select manager_id as u from projects where id = p_project
      union
      select assistant_id from projects where id = p_project
    ) t where t.u is not null;
  if not found then
    return query select approvers_for_project(p_project);
  end if;
end $$;

revoke all on function notify(uuid, text, text, text, text, text, uuid, text, boolean) from public, anon, authenticated;
revoke all on function approvers_for_project(uuid) from public, anon, authenticated;
revoke all on function project_contacts(uuid) from public, anon, authenticated;

-- 5. Triggers: something happened, tell the person who has to act or who is waiting -------------------------
-- Requisitions: Finance first, then the executive director (schema_v25).
create or replace function notify_requisition() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text; f uuid; purpose text := left(coalesce(new.purpose, ''), 120);
begin
  select coalesce(full_name, email, 'A colleague') into who from profiles where id = new.user_id;
  who := coalesce(who, 'A colleague');

  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      for f in select id from profiles where role = 'finance' and coalesce(active, true) loop
        perform notify(f, 'requisition_waiting', 'A requisition is waiting for you',
          who || ' submitted a requisition: ' || purpose || '. Review it under Finance.', 'finance', 'requisitions', new.id);
      end loop;
    end if;
    return null;
  end if;

  if new.status is not distinct from old.status then return null; end if;

  if new.status = 'finance_approved' then
    for f in select id from profiles where role = 'executive_director' and coalesce(active, true) loop
      perform notify(f, 'requisition_waiting', 'A requisition is waiting for your approval',
        'Finance cleared ' || who || '''s requisition: ' || purpose || '.', 'finance', 'requisitions', new.id);
    end loop;
    perform notify(new.user_id, 'requisition_update', 'Finance cleared your requisition',
      purpose || ' is now waiting for the executive director.', 'requisitions', 'requisitions', new.id);
  elsif new.status = 'approved' then
    perform notify(new.user_id, 'requisition_update', 'Your requisition was approved',
      purpose || ' has been approved.' || coalesce(' Note: ' || nullif(new.decision_note, ''), ''), 'requisitions', 'requisitions', new.id);
  elsif new.status = 'rejected' then
    perform notify(new.user_id, 'requisition_rejected', 'Your requisition was rejected',
      purpose || ' was rejected by ' || case when new.rejected_stage = 'finance' then 'Finance' else 'the executive director' end
        || coalesce('. Reason: ' || nullif(new.decision_note, ''), '.'), 'requisitions', 'requisitions', new.id);
  end if;
  return null;
end $$;

drop trigger if exists notify_requisition_insert on requisitions;
create trigger notify_requisition_insert after insert on requisitions
  for each row execute function notify_requisition();
drop trigger if exists notify_requisition_status on requisitions;
create trigger notify_requisition_status after update of status on requisitions
  for each row execute function notify_requisition();

-- Form submissions: reviewers are told one is waiting; the person who sent it is told the decision.
create or replace function notify_submission() returns trigger
language plpgsql security definer set search_path = public as $$
declare ftitle text; who text; a uuid;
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
  if new.status = 'rejected' then
    perform notify(new.submitted_by, 'submission_rejected', 'Your submission was rejected',
      'Your "' || ftitle || '" submission was rejected. Check with your reviewer, then submit a corrected one if needed.',
      'data', 'form_submissions', new.id);
  elsif new.status = 'approved' then
    perform notify(new.submitted_by, 'submission_approved', 'Your submission was approved',
      'Your "' || ftitle || '" submission was approved.', 'data', 'form_submissions', new.id);
  end if;
  return null;
end $$;

drop trigger if exists notify_submission_insert on form_submissions;
create trigger notify_submission_insert after insert on form_submissions
  for each row execute function notify_submission();
drop trigger if exists notify_submission_status on form_submissions;
create trigger notify_submission_status after update of status on form_submissions
  for each row execute function notify_submission();

-- Indicator values entered on the Indicators page. Values created automatically from an approved submission
-- are not announced again (the person already heard about the submission).
create or replace function notify_indicator_value() returns trigger
language plpgsql security definer set search_path = public as $$
declare iname text; pid uuid; label text; a uuid; who text; waiting boolean := false;
begin
  select name, project_id into iname, pid from indicators where id = new.indicator_id;
  label := coalesce(iname, 'an indicator') || ' (' || to_char(new.period, 'Mon YYYY') || ')';

  if tg_op = 'INSERT' then
    waiting := (new.status = 'submitted');
  else
    if new.status is not distinct from old.status then return null; end if;
    waiting := (new.status = 'submitted');
  end if;

  if waiting then
    select coalesce(full_name, email, 'A colleague') into who from profiles where id = new.entered_by;
    who := coalesce(who, 'A colleague');
    for a in select approvers_for_project(pid) loop
      perform notify(a, 'value_waiting', 'An indicator value is waiting for review',
        who || ' submitted ' || label || '.', 'approvals', 'indicator_values', new.id);
    end loop;
    return null;
  end if;

  if tg_op = 'UPDATE' and new.source_submission_id is null then
    if new.status = 'rejected' then
      perform notify(new.entered_by, 'value_rejected', 'Your indicator value was rejected',
        label || ' was rejected. Open Indicators, correct it and submit it again.', 'indicators', 'indicator_values', new.id);
    elsif new.status = 'approved' then
      perform notify(new.entered_by, 'value_approved', 'Your indicator value was approved',
        label || ' was approved.', 'indicators', 'indicator_values', new.id);
    end if;
  end if;
  return null;
end $$;

drop trigger if exists notify_indicator_value_insert on indicator_values;
create trigger notify_indicator_value_insert after insert on indicator_values
  for each row execute function notify_indicator_value();
drop trigger if exists notify_indicator_value_status on indicator_values;
create trigger notify_indicator_value_status after update of status on indicator_values
  for each row execute function notify_indicator_value();

-- Leave: the person is told the decision.
create or replace function notify_leave() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
    perform notify(new.user_id, case when new.status = 'rejected' then 'leave_rejected' else 'leave_update' end,
      'Your leave request was ' || new.status,
      to_char(new.start_date, 'DD Mon YYYY') || ' to ' || to_char(new.end_date, 'DD Mon YYYY') || ' (' || new.leave_type || ' leave).',
      'leave', 'leave_requests', new.id);
  end if;
  return null;
end $$;

drop trigger if exists notify_leave_status on leave_requests;
create trigger notify_leave_status after update of status on leave_requests
  for each row execute function notify_leave();

-- 6. Reminders ----------------------------------------------------------------------------------------------
-- Safe to run as often as you like: each reminder has a key, so a person never gets the same one twice.
-- Change the three numbers below to taste. Dates use Nairobi time. Returns how many notifications were created.
create or replace function run_reminders() returns integer
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Africa/Nairobi')::date;
  week text := to_char(now() at time zone 'Africa/Nairobi', 'IYYY-"W"IW');
  soon_days int := 3;      -- start reminding this many days before a report is due
  grace_days int := 7;     -- days after a reporting period ends before its missing data counts as overdue
  stale_days int := 2;     -- days a requisition or submission can wait before a reminder
  n int := 0;
  prj record; rec record; u uuid;
  left_days int; cnt int; oldest timestamptz; label text; sample text;
begin
  -- a) Project reports: due in the next few days, due today, or overdue (weekly while overdue, for 30 days).
  for prj in
    select id, code, name, next_report_due from projects
     where status = 'active' and next_report_due is not null
       and next_report_due between today - 30 and today + soon_days
  loop
    left_days := prj.next_report_due - today;
    label := coalesce(prj.code || ' · ', '') || prj.name;
    for u in select project_contacts(prj.id) loop
      if left_days > 0 then
        if notify(u, 'report_due', 'Report due in ' || left_days || case when left_days = 1 then ' day' else ' days' end,
             label || ': the report is due on ' || to_char(prj.next_report_due, 'DD Mon YYYY') || '.',
             'projects', 'projects', prj.id, 'report-soon:' || prj.id || ':' || prj.next_report_due, true) then n := n + 1; end if;
      elsif left_days = 0 then
        if notify(u, 'report_due', 'Report due today',
             label || ': the report is due today.',
             'projects', 'projects', prj.id, 'report-today:' || prj.id || ':' || prj.next_report_due, true) then n := n + 1; end if;
      else
        if notify(u, 'report_overdue', 'Report overdue by ' || (-left_days) || case when left_days = -1 then ' day' else ' days' end,
             label || ': the report was due on ' || to_char(prj.next_report_due, 'DD Mon YYYY') || '. If it has been sent, update the next report date on the project.',
             'projects', 'projects', prj.id, 'report-overdue:' || prj.id || ':' || prj.next_report_due || ':' || week, true) then n := n + 1; end if;
      end if;
    end loop;
  end loop;

  -- b) Period data overdue: the latest finished reporting period (monthly, quarterly, biannual, annual; calendar-aligned)
  --    has no submitted or approved value after the grace days. One reminder per project per week while it lasts.
  for prj in
    with ind as (
      select p.id as project_id, p.code, p.name as project_name, p.start_date, i.id as indicator_id, i.name as indicator_name,
             case i.frequency when 'monthly' then 1 when 'quarterly' then 3 when 'biannual' then 6 else 12 end as m
        from indicators i join projects p on p.id = i.project_id
       where p.status = 'active' and i.frequency in ('monthly', 'quarterly', 'biannual', 'annual')
    ), per as (
      select ind.*, (date_trunc('month', today::timestamp)
                     - (((extract(month from today)::int - 1) % ind.m) * interval '1 month'))::date as cur_start
        from ind
    ), prev as (
      select per.*, (cur_start - (m * interval '1 month'))::date as p_start, (cur_start - 1) as p_end from per
    )
    select project_id, max(code) as code, max(project_name) as project_name, count(*)::int as n,
           (array_agg(indicator_name order by indicator_name))[1:3] as sample, max(p_end) as latest_end
      from prev
     where today > p_end + grace_days
       and p_end >= today - 60
       and (start_date is null or start_date <= p_end)
       and not exists (select 1 from indicator_values v
                        where v.indicator_id = prev.indicator_id and v.status in ('submitted', 'approved')
                          and v.period between prev.p_start and prev.p_end)
     group by project_id
  loop
    label := coalesce(prj.code || ' · ', '') || prj.project_name;
    sample := array_to_string(prj.sample, '; ') || case when prj.n > 3 then ' and ' || (prj.n - 3) || ' more' else '' end;
    for u in
      select project_contacts(prj.project_id)
      union
      select v.entered_by from indicator_values v join indicators i on i.id = v.indicator_id
       where i.project_id = prj.project_id and v.entered_by is not null
    loop
      if notify(u, 'data_overdue', 'This period''s data is overdue',
           label || ': ' || prj.n || case when prj.n = 1 then ' indicator has' else ' indicators have' end
             || ' no data for the period that ended ' || to_char(prj.latest_end, 'DD Mon YYYY') || ' (' || sample || ').',
           'indicators', 'projects', prj.project_id, 'data-overdue:' || prj.project_id || ':' || week, true) then n := n + 1; end if;
    end loop;
  end loop;

  -- c) Requisitions left waiting: a reminder every two days to Finance (pending) and the executive director (cleared by Finance).
  for rec in select id, role from profiles where role in ('finance', 'executive_director') and coalesce(active, true) loop
    select count(*), min(w.since) into cnt, oldest from (
      select case when q.status = 'pending' then q.created_at else coalesce(q.finance_decided_at, q.created_at) end as since
        from requisitions q
       where q.user_id <> rec.id
         and q.status = case when rec.role = 'finance' then 'pending' else 'finance_approved' end
    ) w
    where w.since < now() - (stale_days * interval '1 day') and w.since > now() - interval '30 days';

    if cnt > 0 then
      if notify(rec.id, 'requisition_waiting',
           cnt || case when cnt = 1 then ' requisition is' else ' requisitions are' end || ' still waiting for you',
           'The oldest has been waiting ' || greatest(1, floor(extract(epoch from (now() - oldest)) / 86400)::int) || ' days. Open Finance to decide.',
           'finance', null, null, 'req-waiting:' || rec.id || ':' || ((today - date '2000-01-01') / stale_days), true) then n := n + 1; end if;
    end if;
  end loop;

  -- d) Submissions and indicator values left waiting for review: one weekly reminder per reviewer.
  for rec in
    select a.id as approver, sum(t.n)::int as total, count(*)::int as projects
      from (
        select project_id as pid, count(*) as n from form_submissions
         where status = 'submitted' and project_id is not null
           and created_at < now() - (stale_days * interval '1 day') and created_at > now() - interval '30 days'
         group by project_id
        union all
        select i.project_id, count(distinct v.id) from indicator_values v join indicators i on i.id = v.indicator_id
         where v.status = 'submitted'
           and exists (select 1 from notifications nf
                        where nf.related_table = 'indicator_values' and nf.related_id = v.id and nf.kind = 'value_waiting'
                          and nf.created_at < now() - (stale_days * interval '1 day') and nf.created_at > now() - interval '30 days')
         group by i.project_id
      ) t
      cross join lateral approvers_for_project(t.pid) as a(id)
     group by a.id
  loop
    if notify(rec.approver, 'approvals_waiting',
         rec.total || case when rec.total = 1 then ' item is' else ' items are' end || ' waiting for your review',
         'Across ' || rec.projects || case when rec.projects = 1 then ' project' else ' projects' end || '. Open Approvals to review them.',
         'approvals', null, null, 'approvals-waiting:' || rec.approver || ':' || week, true) then n := n + 1; end if;
  end loop;

  -- Tidy up: notifications older than four months are removed.
  delete from notifications where created_at < now() - interval '120 days';
  return n;
end $$;

revoke all on function run_reminders() from public, anon, authenticated;

-- IT can run the reminders by hand (Notifications page > Run reminders now), for example to test.
create or replace function run_reminders_now() returns integer
language plpgsql security definer set search_path = public as $$
begin
  if my_role() is distinct from 'it_admin' then raise exception 'Only IT can run reminders by hand.'; end if;
  return run_reminders();
end $$;
revoke all on function run_reminders_now() from public, anon;
grant execute on function run_reminders_now() to authenticated;
