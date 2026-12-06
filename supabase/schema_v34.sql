-- Step: Complaints and feedback mechanism (CFM). Run once after v33.
-- Anyone on staff can log a complaint, suggestion, appreciation or request that reached them (hotline, suggestion box,
-- community meeting...). Sensitive ones (safeguarding, fraud, staff conduct, privacy) are confidential automatically:
-- only the executive director, the M&E manager, the person it is assigned to and the person who logged it can open them.
-- Each case has a status, deadlines, a history, a resolution and the complainant's feedback on the outcome.

-- 1. Who may do what (keep in step with src/roles.js) ----
create or replace function can_view_cfm() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_officer','project_manager','me_officer','me_manager','executive_director'), false);
$$;
create or replace function can_view_confidential_cfm() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('me_manager','executive_director'), false);
$$;
create or replace function can_assign_cfm() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','executive_director'), false);
$$;

-- 2. Tables ----
create sequence if not exists complaint_seq;

create table if not exists complaints (
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default ('CF-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('complaint_seq')::text, 4, '0')),
  received_on date not null default current_date,
  channel text not null check (channel in ('Hotline','Suggestion box','In person','Phone or SMS','WhatsApp or email','Community meeting','Staff observation','Online form')),
  type text not null check (type in ('complaint','suggestion','appreciation','request')),
  category text not null check (category in ('Service quality or delay','Access and accessibility','Exclusion or targeting','Staff conduct','Fraud or corruption','Safeguarding or sexual exploitation and abuse','Data privacy','Other')),
  project_id uuid references projects(id) on delete set null,
  description text not null,
  anonymous boolean not null default false,
  complainant_name text,
  contact text,
  follow_up_ok boolean not null default true,       -- may we contact them with the outcome?
  sex text check (sex in ('Female','Male','Other')),
  age_group text check (age_group in ('0-17','18-24','25-34','35-49','50+')),
  confidential boolean not null default false,
  status text not null default 'received' check (status in ('received','acknowledged','investigating','escalated','resolved','closed')),
  assigned_to uuid references profiles(id) on delete set null,
  ack_due date,
  resolve_due date,
  acknowledged_on date,
  resolved_on date,
  closed_on date,
  resolution text,
  complainant_feedback text check (complainant_feedback in ('satisfied','partly_satisfied','not_satisfied','not_asked','unreachable')),
  created_by uuid not null default auth.uid() references profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists complaints_status_idx on complaints (status, received_on desc);
create index if not exists complaints_project_idx on complaints (project_id);

create table if not exists complaint_events (
  id uuid primary key default gen_random_uuid(),
  complaint_id uuid not null references complaints(id) on delete cascade,
  at timestamptz not null default now(),
  actor uuid default auth.uid() references profiles(id) on delete set null,
  kind text not null default 'note' check (kind in ('note','status','assigned','contact')),
  note text not null
);
create index if not exists complaint_events_idx on complaint_events (complaint_id, at);

-- 3. Visibility ----
create or replace function can_see_complaint(c uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from complaints x where x.id = c and (
      x.created_by = auth.uid() or x.assigned_to = auth.uid() or can_view_confidential_cfm()
      or (not x.confidential and can_view_cfm() and (x.project_id is null or can_see_project(x.project_id)))
    )
  );
$$;
grant execute on function can_view_cfm(), can_view_confidential_cfm(), can_assign_cfm(), can_see_complaint(uuid) to authenticated;

-- 4. Rules: deadlines, confidentiality, status steps ----
create or replace function complaints_rules() returns trigger language plpgsql security definer set search_path = public as $$
declare sensitive boolean;
begin
  if tg_op = 'INSERT' then
    sensitive := new.category in ('Staff conduct','Fraud or corruption','Safeguarding or sexual exploitation and abuse','Data privacy');
    if sensitive then new.confidential := true; end if;
    -- Deadlines (change the numbers here to match your policy): acknowledge in 2 days (1 if confidential), resolve in 14 days (30 if confidential)
    if new.type in ('complaint','request') then
      new.ack_due := coalesce(new.ack_due, new.received_on + case when new.confidential then 1 else 2 end);
      new.resolve_due := coalesce(new.resolve_due, new.received_on + case when new.confidential then 30 else 14 end);
    else
      new.ack_due := null; new.resolve_due := null;
    end if;
    new.status := 'received';
  else
    new.confidential := old.confidential or new.confidential;       -- once confidential, always confidential
    new.created_by := old.created_by; new.ref_no := old.ref_no;
    if new.assigned_to is distinct from old.assigned_to and not can_assign_cfm() then raise exception 'Only a project manager, M&E manager or the executive director can assign a case'; end if;
    if new.status is distinct from old.status then
      if not (can_view_confidential_cfm() or new.assigned_to = auth.uid() or can_assign_cfm() or can_view_cfm()) then raise exception 'You cannot change the status of this case'; end if;
      if new.status = 'acknowledged' then new.acknowledged_on := coalesce(new.acknowledged_on, current_date); end if;
      if new.status in ('investigating','escalated','resolved','closed') then new.acknowledged_on := coalesce(new.acknowledged_on, current_date); end if;
      if new.status in ('resolved','closed') then
        if nullif(trim(new.resolution), '') is null then raise exception 'Write what was done (the resolution) before resolving or closing'; end if;
        new.resolved_on := coalesce(new.resolved_on, current_date);
      end if;
      if new.status = 'closed' then
        if not new.anonymous and new.follow_up_ok and new.complainant_feedback is null then raise exception 'Record the complainant''s feedback on the outcome before closing (or choose "not asked" / "unreachable")'; end if;
        new.closed_on := coalesce(new.closed_on, current_date);
      else new.closed_on := null; end if;
      if new.status not in ('resolved','closed') then new.resolved_on := null; end if;
    end if;
    new.updated_at := now();
  end if;
  if new.anonymous then new.complainant_name := null; new.contact := null; new.follow_up_ok := false; end if;
  return new;
end $$;
drop trigger if exists complaints_rules_trg on complaints;
create trigger complaints_rules_trg before insert or update on complaints for each row execute function complaints_rules();

-- Status and assignment changes write themselves into the history
create or replace function complaints_history() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status then
    insert into complaint_events (complaint_id, actor, kind, note) values (new.id, auth.uid(), 'status', 'Status changed from ' || old.status || ' to ' || new.status);
  end if;
  if new.assigned_to is distinct from old.assigned_to then
    insert into complaint_events (complaint_id, actor, kind, note) values (new.id, auth.uid(), 'assigned', case when new.assigned_to is null then 'Assignment removed' else 'Assigned to ' || coalesce((select full_name from profiles where id = new.assigned_to), 'a colleague') end);
  end if;
  return null;
end $$;
drop trigger if exists complaints_history_trg on complaints;
create trigger complaints_history_trg after update on complaints for each row execute function complaints_history();

-- 5. Row rules ----
alter table complaints enable row level security;
alter table complaint_events enable row level security;

drop policy if exists "cfm read" on complaints;
create policy "cfm read" on complaints for select using (can_see_complaint(id));
drop policy if exists "cfm log" on complaints;
create policy "cfm log" on complaints for insert with check (created_by = auth.uid() and auth.uid() is not null);
drop policy if exists "cfm update" on complaints;
create policy "cfm update" on complaints for update using (can_see_complaint(id) and (can_view_cfm() or assigned_to = auth.uid())) with check (can_see_complaint(id));
-- Nobody deletes a complaint. Close it instead.

drop policy if exists "cfm events read" on complaint_events;
create policy "cfm events read" on complaint_events for select using (can_see_complaint(complaint_id));
drop policy if exists "cfm events add" on complaint_events;
create policy "cfm events add" on complaint_events for insert with check (can_see_complaint(complaint_id) and actor = auth.uid() and kind in ('note','contact'));

revoke insert, update, delete on complaints, complaint_events from authenticated, anon;
grant select on complaints, complaint_events to authenticated;
grant insert (received_on, channel, type, category, project_id, description, anonymous, complainant_name, contact, follow_up_ok, sex, age_group, confidential) on complaints to authenticated;
grant update (status, assigned_to, resolution, complainant_feedback, resolve_due, category, project_id) on complaints to authenticated;
grant insert (complaint_id, actor, kind, note) on complaint_events to authenticated;

-- 6. Audit trail without the personal content (extends audit_register_change from v33) and a log of who opens confidential cases ----
-- Audit function from v33, now also naming complaints by their reference number and showing a few more harmless columns.
create or replace function audit_register_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; diff jsonb; safe text[] := array['status','issue_type','direction','service','granted','purpose','withdrawn_on','opened_on','closed_on','referred_on','follow_up_due','completed_on','project_id','enrolled_on','given_by','method','sex','disability','age_estimated','assigned_to','confidential','anonymous','acknowledged_on','resolved_on'];
begin
  if tg_op = 'INSERT' then
    n := to_jsonb(new);
    insert into audit_log (actor, action, table_name, row_id, new_data)
      values (auth.uid(), 'insert', tg_table_name, coalesce(n ->> 'id', n ->> 'beneficiary_id'),
              jsonb_strip_nulls(jsonb_build_object('id', n ->> 'id', 'code', coalesce(n ->> 'uid', n ->> 'case_no', n ->> 'ref_no'), 'purpose', coalesce(n ->> 'purpose', case when tg_table_name = 'beneficiary_projects' then 'joined a project' end), 'status', n ->> 'status')));
  elsif tg_op = 'UPDATE' then
    o := to_jsonb(old); n := to_jsonb(new);
    select coalesce(jsonb_object_agg(e.key, case when e.key = any(safe) then jsonb_build_object('from', o -> e.key, 'to', e.value) else jsonb_build_object('from', '(hidden)', 'to', '(hidden)') end), '{}'::jsonb)
      into diff from jsonb_each(n) e where n -> e.key is distinct from o -> e.key and e.key <> 'updated_at';
    if diff <> '{}'::jsonb then
      insert into audit_log (actor, action, table_name, row_id, changes) values (auth.uid(), 'update', tg_table_name, coalesce(n ->> 'id', n ->> 'beneficiary_id'), diff);
    end if;
  else
    o := to_jsonb(old);
    insert into audit_log (actor, action, table_name, row_id, old_data)
      values (auth.uid(), 'delete', tg_table_name, coalesce(o ->> 'id', o ->> 'beneficiary_id'), jsonb_strip_nulls(jsonb_build_object('id', o ->> 'id', 'code', coalesce(o ->> 'uid', o ->> 'case_no', o ->> 'ref_no'))));
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['complaints','complaint_events'] loop
    execute format('drop trigger if exists audit_%1$s on %1$I', t);
    execute format('create trigger audit_%1$s after insert or update or delete on %1$I for each row execute function audit_register_change()', t);
  end loop;
end $$;

create or replace function log_complaint_view(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_see_complaint(p_id) then return; end if;
  if exists (select 1 from audit_log where action = 'view' and actor = auth.uid() and row_id = p_id::text and at > now() - interval '10 minutes') then return; end if;
  insert into audit_log (actor, action, table_name, row_id, new_data)
    values (auth.uid(), 'view', 'complaints', p_id::text, jsonb_build_object('code', (select ref_no from complaints where id = p_id)));
end $$;
grant execute on function log_complaint_view(uuid) to authenticated;

-- 7. Summary for reports: counts and timings only, never the text of a complaint ----
create or replace function cfm_summary(p_project uuid default null, p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f date := coalesce(p_from, date '1900-01-01'); t date := coalesce(p_to, date '2999-12-31'); res jsonb;
begin
  if not can_view_cfm() then raise exception 'You are not allowed to see the complaints summary'; end if;
  with c as (
    select * from complaints x
    where x.received_on between f and t and (p_project is null or x.project_id = p_project) and can_see_complaint(x.id)
  ), due as (select * from c where type in ('complaint','request'))
  select jsonb_build_object(
    'total', (select count(*) from c),
    'complaints', (select count(*) from c where type = 'complaint'),
    'open', (select count(*) from c where status not in ('resolved','closed')),
    'resolved_or_closed', (select count(*) from c where status in ('resolved','closed')),
    'overdue_ack', (select count(*) from due where acknowledged_on is null and ack_due < current_date),
    'overdue_resolution', (select count(*) from due where status not in ('resolved','closed') and resolve_due < current_date),
    'acknowledged_on_time_pct', (select round(100.0 * count(*) filter (where acknowledged_on <= ack_due) / nullif(count(*) filter (where acknowledged_on is not null), 0)) from due),
    'resolved_on_time_pct', (select round(100.0 * count(*) filter (where resolved_on <= resolve_due) / nullif(count(*) filter (where resolved_on is not null), 0)) from due),
    'avg_days_to_resolve', (select round(avg(resolved_on - received_on), 1) from due where resolved_on is not null),
    'satisfied_pct', (select round(100.0 * count(*) filter (where complainant_feedback = 'satisfied') / nullif(count(*) filter (where complainant_feedback in ('satisfied','partly_satisfied','not_satisfied')), 0)) from c),
    'anonymous', (select count(*) from c where anonymous),
    'confidential', (select count(*) from c where confidential),
    'by_type', coalesce((select jsonb_object_agg(k, n) from (select type k, count(*) n from c group by 1) x), '{}'::jsonb),
    'by_category', coalesce((select jsonb_object_agg(k, n) from (select category k, count(*) n from c group by 1) x), '{}'::jsonb),
    'by_channel', coalesce((select jsonb_object_agg(k, n) from (select channel k, count(*) n from c group by 1) x), '{}'::jsonb),
    'by_status', coalesce((select jsonb_object_agg(k, n) from (select status k, count(*) n from c group by 1) x), '{}'::jsonb),
    'by_sex', coalesce((select jsonb_object_agg(k, n) from (select coalesce(sex, 'Not stated') k, count(*) n from c group by 1) x), '{}'::jsonb)
  ) into res;
  return res;
end $$;
grant execute on function cfm_summary(uuid, date, date) to authenticated;
