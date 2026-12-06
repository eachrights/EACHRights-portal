-- Step: a person can hold several roles at once (for example Finance and M&E officer); what they may do is the combination.
-- Run once in the SQL Editor after schema_v38.sql, THEN redeploy the invite-staff and manage-staff functions (they changed).
--
-- How it works
--   * profiles.roles (text[]) is the list of roles. profiles.role stays and always equals the FIRST role in the list, so older
--     screens, reports and the edge functions that still read `role` keep working. Changing either one updates the other.
--   * my_roles() returns the signed-in person's roles (nothing while a temporary password is still pending, like my_role()).
--   * Every permission helper (can_view_costs(), can_approve_indicators(), ...) is redefined to ask "does any of my roles allow it?".
--   * Requisition steps (Finance, executive director), reminders and notifications look at every role a person holds.
-- Nobody loses anything: everyone's list starts as their current single role.

-- 1. The list of roles ----
alter table profiles add column if not exists roles text[];
update profiles set roles = array[role] where roles is null;
alter table profiles alter column roles set not null;
alter table profiles drop constraint if exists profiles_roles_check;
alter table profiles add constraint profiles_roles_check check (
  cardinality(roles) >= 1
  and roles <@ array['project_manager','project_officer','communications','executive_director','me_officer','me_manager','it_admin','finance']::text[]
);

-- 2. Keep `role` (the first role) and `roles` in step. Named so it runs before the other profile triggers.
create or replace function sync_roles() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.roles is null or cardinality(new.roles) = 0 then new.roles := array[new.role]; end if;
  elsif new.roles is not distinct from old.roles and new.role is distinct from old.role then
    new.roles := array[new.role];   -- an older screen or function changed only `role`
  end if;
  -- no duplicates, order kept; the first one is the main role
  new.roles := (select array_agg(r order by ord) from (select distinct on (r) r, ord from unnest(new.roles) with ordinality as u(r, ord) order by r, ord) x);
  new.role := new.roles[1];
  return new;
end $$;
drop trigger if exists a_profiles_sync_roles on profiles;
create trigger a_profiles_sync_roles before insert or update on profiles for each row execute function sync_roles();

-- 3. The signed-in person's roles ----
create or replace function my_roles() returns text[] language sql stable security definer set search_path = public as $$
  select case when password_change_pending() then '{}'::text[]
              else coalesce((select roles from profiles where id = auth.uid()), '{}'::text[]) end;
$$;
grant execute on function my_roles() to authenticated;

-- 4. Permission helpers and role-dependent functions, now based on all of a person's roles ----
-- is_reviewer (was in schema_v5.sql)
create or replace function is_reviewer() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','me_officer','executive_director','finance','it_admin']::text[], false);
$$;

-- is_admin (was in schema_v3.sql)
create or replace function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce('it_admin' = any(my_roles()), false);
$$;

-- can_approve_requests (was in schema_v3.sql)
create or replace function can_approve_requests() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','executive_director']::text[], false);
$$;

-- can_approve_expenses (was in schema_v3.sql)
create or replace function can_approve_expenses() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['finance','executive_director']::text[], false);
$$;

-- can_approve_indicators (was in schema_v3.sql)
create or replace function can_approve_indicators() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','executive_director']::text[], false);
$$;

-- can_view_hours (was in schema_v3.sql)
create or replace function can_view_hours() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','executive_director']::text[], false);
$$;

-- can_view_costs (was in schema_v3.sql)
create or replace function can_view_costs() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','executive_director','finance']::text[], false);
$$;

-- can_edit_frameworks (was in schema_v4.sql)
create or replace function can_edit_frameworks() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','executive_director','it_admin']::text[], false);
$$;

-- can_manage_forms (was in schema_v5.sql)
create or replace function can_manage_forms() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','me_officer','executive_director','it_admin']::text[], false);
$$;

-- can_view_data (was in schema_v5.sql)
create or replace function can_view_data() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','me_officer','executive_director','it_admin']::text[], false);
$$;

-- can_assign_roles (was in schema_v17.sql)
create or replace function can_assign_roles() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select roles && array['it_admin','executive_director']::text[] or can_assign_roles from profiles where id = auth.uid()), false);
$$;

-- can_signoff_frameworks (was in schema_v11.sql)
create or replace function can_signoff_frameworks() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['me_manager','executive_director']::text[], false);
$$;

-- can_manage_attendance (was in schema_v13.sql)
create or replace function can_manage_attendance() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['executive_director','it_admin']::text[], false);   -- settings, QR poster, scanner import
$$;

-- can_correct_attendance (was in schema_v13.sql)
create or replace function can_correct_attendance() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','executive_director','it_admin']::text[], false);
$$;

-- can_create_projects (was in schema_v20.sql)
create or replace function can_create_projects() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select roles && array['it_admin','executive_director']::text[] or can_create_projects from profiles where id = auth.uid()), false);
$$;

-- approvers_for_project (was in schema_v29.sql)
create or replace function approvers_for_project(p_project uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select p.id from profiles p
   where coalesce(p.active, true)
     and p.roles && array['project_manager', 'me_manager', 'executive_director']::text[]
     and (p_project is null
          or 'executive_director' = any(p.roles)
          or p.can_assign_roles
          or exists (select 1 from project_members pm where pm.project_id = p_project and pm.user_id = p.id)
          or exists (select 1 from projects pr where pr.id = p_project and pr.manager_id = p.id));
$$;

-- notify_requisition (was in schema_v29.sql)
create or replace function notify_requisition() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text; f uuid; purpose text := left(coalesce(new.purpose, ''), 120);
begin
  select coalesce(full_name, email, 'A colleague') into who from profiles where id = new.user_id;
  who := coalesce(who, 'A colleague');

  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      for f in select id from profiles where 'finance' = any(roles) and coalesce(active, true) loop
        perform notify(f, 'requisition_waiting', 'A requisition is waiting for you',
          who || ' submitted a requisition: ' || purpose || '. Review it under Finance.', 'finance', 'requisitions', new.id);
      end loop;
    end if;
    return null;
  end if;

  if new.status is not distinct from old.status then return null; end if;

  if new.status = 'finance_approved' then
    for f in select id from profiles where 'executive_director' = any(roles) and coalesce(active, true) loop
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

-- run_reminders (was in schema_v29.sql)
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
  for rec in select id, roles from profiles where roles && array['finance', 'executive_director']::text[] and coalesce(active, true) loop
    select count(*), min(w.since) into cnt, oldest from (
      select case when q.status = 'pending' then q.created_at else coalesce(q.finance_decided_at, q.created_at) end as since
        from requisitions q
       where q.user_id <> rec.id
         and q.status = any(array_remove(array[case when 'finance' = any(rec.roles) then 'pending' end, case when 'executive_director' = any(rec.roles) then 'finance_approved' end], null))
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

-- run_reminders_now (was in schema_v35.sql)
create or replace function run_reminders_now() returns integer
language plpgsql security definer set search_path = public as $$
begin
  if not ('it_admin' = any(my_roles())) then raise exception 'Only IT can run reminders by hand.'; end if;
  return run_reminders() + run_risk_reminders();
end $$;

-- can_lock_periods (was in schema_v31.sql)
create or replace function can_lock_periods() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['me_manager', 'executive_director']::text[], false);
$$;

-- can_unlock_periods (was in schema_v31.sql)
create or replace function can_unlock_periods() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['executive_director', 'it_admin']::text[], false);
$$;

-- can_use_register (was in schema_v33.sql)
create or replace function can_use_register() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_officer','project_manager','me_manager','me_officer','executive_director']::text[], false);
$$;

-- sees_all_register (was in schema_v33.sql)
create or replace function sees_all_register() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['me_manager','me_officer','executive_director']::text[], false);
$$;

-- can_merge_register (was in schema_v33.sql)
create or replace function can_merge_register() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','me_officer','executive_director']::text[], false);
$$;

-- can_erase_register (was in schema_v33.sql)
create or replace function can_erase_register() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['me_manager','executive_director']::text[], false);
$$;

-- can_view_cfm (was in schema_v34.sql)
create or replace function can_view_cfm() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_officer','project_manager','me_officer','me_manager','executive_director']::text[], false);
$$;

-- can_view_confidential_cfm (was in schema_v34.sql)
create or replace function can_view_confidential_cfm() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['me_manager','executive_director']::text[], false);
$$;

-- can_assign_cfm (was in schema_v34.sql)
create or replace function can_assign_cfm() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','executive_director']::text[], false);
$$;

-- can_manage_risks (was in schema_v35.sql)
create or replace function can_manage_risks() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_officer','project_manager','me_officer','me_manager','executive_director']::text[], false);
$$;

-- can_decide_adaptive (was in schema_v35.sql)
create or replace function can_decide_adaptive() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['project_manager','me_manager','executive_director']::text[], false);
$$;

-- requisition_line_guard (was in schema_v36.sql)
create or replace function requisition_line_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.budget_line_id := null;
  elsif new.project_id is distinct from old.project_id then
    new.budget_line_id := null;
  elsif new.budget_line_id is not null and new.budget_line_id is distinct from old.budget_line_id
        and not ('finance' = any(my_roles()) and old.user_id <> auth.uid()) then
    new.budget_line_id := old.budget_line_id;
  end if;
  return new;
end $$;

-- set_requisition_budget_line (was in schema_v36.sql)
create or replace function set_requisition_budget_line(p_id uuid, p_line uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype;
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if not ('finance' = any(my_roles())) then raise exception 'Only Finance can choose the budget line.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot change your own requisition.'; end if;
  if r.status <> 'pending' then raise exception 'The budget line can only be changed while the requisition is waiting for Finance.'; end if;
  if p_line is not null and not exists (select 1 from budget_lines b where b.id = p_line and b.project_id = r.project_id) then
    raise exception 'That budget line belongs to a different project.';
  end if;
  update requisitions set budget_line_id = p_line where id = p_id;
end $$;

-- requisition_budget_check (was in schema_v37.sql)
create or replace function requisition_budget_check(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r requisitions%rowtype; proj projects%rowtype;
  orig_total numeric; this_total numeric; budget numeric; spent numeric; cleared numeric; waiting_n int; waiting_total numeric; lines jsonb;
  rate_missing boolean;
begin
  select * into r from requisitions where id = p_id;
  if not found then raise exception 'Requisition not found.'; end if;
  if not (my_roles() && array['finance', 'executive_director']::text[]) then raise exception 'Only Finance and the executive director can see the budget check.'; end if;
  if r.status not in ('pending', 'finance_approved') then raise exception 'This requisition has already been decided.'; end if;

  select coalesce(sum(amount), 0) into orig_total from requisition_lines where requisition_id = p_id;
  this_total := round(orig_total * coalesce(r.exchange_rate, 1), 2);
  if r.project_id is null then return jsonb_build_object('has_project', false, 'this_total', orig_total, 'original_currency', r.currency); end if;
  select * into proj from projects where id = r.project_id;
  rate_missing := r.currency is not null and upper(r.currency) <> upper(proj.currency) and r.exchange_rate is null;

  select coalesce(sum(x), 0) into budget from budget_lines b cross join lateral unnest(b.amounts) as x where b.project_id = r.project_id;
  select coalesce((select sum(est_cost) from travel_requests where project_id = r.project_id and status = 'approved'), 0)
       + coalesce((select sum(amount) from expense_claims where project_id = r.project_id and status = 'approved'), 0) into spent;
  select coalesce(sum(l.amount * coalesce(q.exchange_rate, 1)), 0) into cleared
    from requisitions q join requisition_lines l on l.requisition_id = q.id
   where q.project_id = r.project_id and q.status = 'finance_approved' and q.id <> p_id;
  select count(distinct q.id), coalesce(sum(l.amount * coalesce(q.exchange_rate, 1)), 0) into waiting_n, waiting_total
    from requisitions q join requisition_lines l on l.requisition_id = q.id
   where q.project_id = r.project_id and q.status = 'pending' and q.id <> p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'section', b.section, 'activity', b.activity, 'line', b.line,
      'budget', (select coalesce(sum(x), 0) from unnest(b.amounts) as x),
      'approved', coalesce((select sum(l.amount * coalesce(q.exchange_rate, 1)) from requisitions q join requisition_lines l on l.requisition_id = q.id where q.budget_line_id = b.id and q.status = 'approved'), 0),
      'cleared', coalesce((select sum(l.amount * coalesce(q.exchange_rate, 1)) from requisitions q join requisition_lines l on l.requisition_id = q.id where q.budget_line_id = b.id and q.status = 'finance_approved' and q.id <> p_id), 0)
    ) order by b.sort, b.line), '[]'::jsonb) into lines
    from budget_lines b where b.project_id = r.project_id;

  return jsonb_build_object(
    'has_project', true, 'project_code', proj.code, 'currency', proj.currency,
    'has_budget', jsonb_array_length(lines) > 0,
    'budget', budget, 'spent', spent, 'cleared', cleared, 'waiting_n', waiting_n, 'waiting_total', waiting_total,
    'this_total', this_total, 'original_total', orig_total, 'original_currency', r.currency, 'rate', r.exchange_rate,
    'rate_missing', rate_missing, 'line_id', r.budget_line_id, 'lines', lines);
end $$;

-- set_requisition_rate (was in schema_v37.sql)
create or replace function set_requisition_rate(p_id uuid, p_rate numeric) returns void
language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype; pcur text;
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if not ('finance' = any(my_roles())) then raise exception 'Only Finance can change the exchange rate.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot change your own requisition.'; end if;
  if r.status <> 'pending' then raise exception 'The rate can only be changed while the requisition is waiting for Finance.'; end if;
  pcur := upper(nullif(trim(coalesce(project_currency(r.project_id), '')), ''));
  if pcur is null or r.currency is null or upper(r.currency) = pcur then raise exception 'This requisition is in the project''s currency, so it has no exchange rate.'; end if;
  if p_rate is null or p_rate <= 0 then raise exception 'The exchange rate must be more than zero.'; end if;
  update requisitions set exchange_rate = p_rate where id = p_id;
end $$;

-- decide_requisition (was in schema_v25.sql)
create or replace function decide_requisition(p_id uuid, p_action text, p_note text default null)
returns text language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype; me text[] := my_roles(); note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot decide your own requisition.'; end if;

  if p_action = 'finance_approve' then
    if not ('finance' = any(me)) then raise exception 'Only Finance can review a requisition first.'; end if;
    if r.status <> 'pending' then raise exception 'This requisition is not waiting for Finance.'; end if;
    update requisitions set status = 'finance_approved', finance_id = auth.uid(), finance_decided_at = now(), finance_note = note
     where id = p_id;
    return 'finance_approved';

  elsif p_action = 'approve' then
    if not ('executive_director' = any(me)) then raise exception 'Only the executive director can give final approval.'; end if;
    if r.status <> 'finance_approved' then raise exception 'Finance has not cleared this requisition yet.'; end if;
    update requisitions set status = 'approved', approver_id = auth.uid(), decided_at = now(), decision_note = note
     where id = p_id;
    return 'approved';

  elsif p_action = 'reject' then
    if note is null then raise exception 'Give a reason for rejecting.'; end if;
    if 'finance' = any(me) and r.status = 'pending' then
      update requisitions set status = 'rejected', rejected_stage = 'finance', finance_id = auth.uid(),
             finance_decided_at = now(), finance_note = note, decision_note = note where id = p_id;
    elsif 'executive_director' = any(me) and r.status = 'finance_approved' then
      update requisitions set status = 'rejected', rejected_stage = 'executive_director', approver_id = auth.uid(),
             decided_at = now(), decision_note = note where id = p_id;
    else
      raise exception 'You cannot reject this requisition at its current step.';
    end if;
    return 'rejected';
  end if;
  raise exception 'Unknown action.';
end $$;

-- 5. Who may change roles: nobody changes their own; only IT may grant or remove IT admin ----
create or replace function guard_role_change() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    if new.roles is distinct from old.roles then
      if old.id = auth.uid() then raise exception 'You cannot change your own role'; end if;
      if ('it_admin' = any(new.roles)) is distinct from ('it_admin' = any(old.roles)) and not ('it_admin' = any(my_roles())) then
        raise exception 'Only IT can grant or remove the IT admin role';
      end if;
    end if;
    if new.can_assign_roles is distinct from old.can_assign_roles then
      if old.id = auth.uid() then raise exception 'You cannot change your own permission to assign roles'; end if;
      if not can_assign_roles() then raise exception 'You are not allowed to change who can assign roles'; end if;
    end if;
  end if;
  return new;
end $$;

-- 6. Row rules written directly with my_role() ----
drop policy if exists "projects edit" on projects;
drop policy if exists "projects delete" on projects;
create policy "projects edit" on projects for update
  using (is_admin() or 'executive_director' = any(my_roles()) or created_by = auth.uid())
  with check (is_admin() or 'executive_director' = any(my_roles()) or created_by = auth.uid());
create policy "projects delete" on projects for delete
  using (is_admin() or 'executive_director' = any(my_roles()));

drop policy if exists "audit read" on audit_log;
create policy "audit read" on audit_log for select
  using (my_roles() && array['it_admin', 'executive_director', 'me_manager']::text[]);
