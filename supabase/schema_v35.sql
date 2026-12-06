-- Step: Risk register and learning log. Run once after v34.
-- Risk register: each project's risks with an owner, a likelihood and an impact (1 to 5, so a rating from 1 to 25), the
--   mitigation and a fallback plan, a status, a review date, and a history of every review and change.
--   A risk can be linked to the framework item whose assumption it threatens. Assumptions themselves stay on the framework.
-- Learning log: lessons learned, and adaptive-management decisions (what evidence prompted a change, what was decided,
--   why, who agreed it, and later whether it worked). Entries can be linked to a risk, an indicator or a framework item.
-- Reminders: owners are told when a review is due or late; decision-makers are told when it is time to check a decision.
-- No new packages.

-- 1. Who may do what (keep in step with src/roles.js) ----
create or replace function can_manage_risks() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_officer','project_manager','me_officer','me_manager','executive_director'), false);
$$;
create or replace function can_decide_adaptive() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','executive_director'), false);
$$;

-- Rating bands. Keep in step with RISK_BANDS in src/lib/risks.js: 1-4 low, 5-9 medium, 10-15 high, 16-25 critical.
create or replace function risk_band(s int) returns text language sql immutable as $$
  select case when s >= 16 then 'critical' when s >= 10 then 'high' when s >= 5 then 'medium' else 'low' end;
$$;

-- 2. Tables ----
create sequence if not exists risk_seq;
create sequence if not exists learning_seq;
grant usage on sequence risk_seq, learning_seq to authenticated;

create table if not exists risks (
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default ('RK-' || lpad(nextval('risk_seq')::text, 4, '0')),
  project_id uuid not null references projects(id) on delete cascade,
  title text not null,
  description text,                                   -- the cause, what could happen, and what it would mean for the project
  category text not null check (category in ('Programme delivery','Security and access','Financial and fraud','Safeguarding and protection','Legal and compliance','Reputation and donor relations','Partners and staffing','Context and political','Data and M&E','Health and environment','Other')),
  framework_node_id uuid references framework_nodes(id) on delete set null,   -- the result whose assumption this risk threatens
  owner_id uuid not null references profiles(id),     -- one named person who watches it. Deactivate staff instead of deleting them.
  likelihood int not null check (likelihood between 1 and 5),
  impact int not null check (impact between 1 and 5),
  score int generated always as (likelihood * impact) stored,
  initial_score int,                                  -- the rating when it was first logged, so you can see whether it is rising or falling
  mitigation text,                                    -- what we are doing to make it less likely or less harmful
  contingency text,                                   -- what we will do if it happens
  status text not null default 'open' check (status in ('open','monitoring','occurred','closed')),
  review_due date,
  last_reviewed_on date,
  closed_on date,
  close_reason text,
  created_by uuid not null default auth.uid() references profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists risks_project_idx on risks (project_id, status);
create index if not exists risks_owner_idx on risks (owner_id) where status <> 'closed';
create index if not exists risks_node_idx on risks (framework_node_id);

create table if not exists risk_events (
  id uuid primary key default gen_random_uuid(),
  risk_id uuid not null references risks(id) on delete cascade,
  at timestamptz not null default now(),
  actor uuid default auth.uid() references profiles(id) on delete set null,
  kind text not null default 'note' check (kind in ('note','review','status','rating','owner')),
  note text not null
);
create index if not exists risk_events_idx on risk_events (risk_id, at);

create table if not exists learning_log (
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default ('LL-' || lpad(nextval('learning_seq')::text, 4, '0')),
  kind text not null check (kind in ('lesson','decision')),
  project_id uuid references projects(id) on delete cascade,   -- empty = the whole organisation
  entry_date date not null default current_date,
  title text not null,
  theme text not null check (theme in ('Targeting and inclusion','Programme design','Delivery and partnerships','Community engagement and accountability','Data, monitoring and learning','Safeguarding and protection','Operating context','Budget and procurement','Capacity and staffing','Other')),
  context text not null,                              -- what happened, or the evidence that prompted it
  lesson text,                                        -- lessons: what we learned
  recommendation text,                                -- lessons: what to do differently next time
  decision text,                                      -- decisions: what was decided or changed
  rationale text,                                     -- decisions: why
  expected_effect text,                               -- decisions: what should be different as a result
  decided_by uuid references profiles(id) on delete set null,  -- set by the database when a decision is agreed
  decided_on date,
  risk_id uuid references risks(id) on delete set null,
  framework_node_id uuid references framework_nodes(id) on delete set null,
  indicator_id uuid references indicators(id) on delete set null,
  follow_up_due date,                                 -- decisions: when to check whether it worked
  status text not null default 'recorded' check (status in ('recorded','applied','proposed','agreed','implemented','reviewed')),
  outcome text,                                       -- decisions: what happened afterwards. Lessons: how it was applied
  outcome_result text check (outcome_result in ('worked','partly','did_not_work','too_early')),
  for_reports boolean not null default true,          -- untick to keep an entry out of the narrative report
  created_by uuid not null default auth.uid() references profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists learning_project_idx on learning_log (project_id, kind, entry_date desc);
create index if not exists learning_follow_idx on learning_log (follow_up_due) where status in ('recorded','agreed','implemented');

-- 3. Visibility ----
-- Anyone who can see a project can read its risks and learning. Organisation-wide learning entries are open to all staff.
create or replace function can_see_risk(r uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from risks x where x.id = r and can_see_project(x.project_id));
$$;
-- Staff who manage risks can edit any risk in their projects. A risk's owner can always update their own risk.
create or replace function can_edit_risk(r uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from risks x where x.id = r and can_see_project(x.project_id) and (can_manage_risks() or x.owner_id = auth.uid()));
$$;
grant execute on function can_manage_risks(), can_decide_adaptive(), risk_band(int), can_see_risk(uuid), can_edit_risk(uuid) to authenticated;

-- 4. Rules: risks ----
create or replace function risks_rules() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if nullif(trim(new.title), '') is null then raise exception 'Give the risk a short title'; end if;
  if new.framework_node_id is not null and not exists (select 1 from framework_nodes f where f.id = new.framework_node_id and f.project_id = new.project_id) then
    raise exception 'The linked framework item belongs to a different project';
  end if;
  if tg_op = 'INSERT' then
    new.status := 'open';
    new.initial_score := new.likelihood * new.impact;
    new.last_reviewed_on := current_date;
    new.review_due := coalesce(new.review_due, current_date + 90);      -- change 90 to review new risks sooner or later
    new.closed_on := null; new.close_reason := null;
  else
    new.ref_no := old.ref_no; new.created_by := old.created_by; new.created_at := old.created_at;
    new.project_id := old.project_id; new.initial_score := old.initial_score;
    -- last_reviewed_on moves only through review_risk() below, never by a direct edit
    if new.status is distinct from old.status then
      if new.status = 'closed' then
        if nullif(trim(new.close_reason), '') is null then raise exception 'Say why the risk is closed (for example: no longer relevant, or fully mitigated)'; end if;
        new.closed_on := current_date;
      else
        new.closed_on := null;
      end if;
    end if;
    if new.status <> 'closed' and new.review_due is null then new.review_due := current_date + 90; end if;
    new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists risks_rules_trg on risks;
create trigger risks_rules_trg before insert or update on risks for each row execute function risks_rules();

-- Status, rating and owner changes write themselves into the history
create or replace function risks_history() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status then
    insert into risk_events (risk_id, actor, kind, note)
      values (new.id, auth.uid(), 'status', 'Status changed from ' || old.status || ' to ' || new.status || case when new.status = 'closed' then ': ' || coalesce(new.close_reason, '') else '' end);
  end if;
  if new.score is distinct from old.score then
    insert into risk_events (risk_id, actor, kind, note)
      values (new.id, auth.uid(), 'rating', 'Rating changed from ' || initcap(risk_band(old.score)) || ' (' || old.score || ') to ' || initcap(risk_band(new.score)) || ' (' || new.score || ')');
  end if;
  if new.owner_id is distinct from old.owner_id then
    insert into risk_events (risk_id, actor, kind, note)
      values (new.id, auth.uid(), 'owner', 'Owner changed to ' || coalesce((select full_name from profiles where id = new.owner_id), 'a colleague'));
  end if;
  return null;
end $$;
drop trigger if exists risks_history_trg on risks;
create trigger risks_history_trg after update on risks for each row execute function risks_history();

-- Tell the new owner, and tell the project's manager when a risk reaches High or Critical. notify() never raises, so a failure here cannot block saving.
create or replace function risks_notify() returns trigger language plpgsql security definer set search_path = public as $$
declare u uuid; label text; band text; owner_changed boolean; escalate boolean;
begin
  label := new.ref_no || ' · ' || new.title;
  band := risk_band(new.score);
  if tg_op = 'INSERT' then
    owner_changed := true;
    escalate := band in ('high', 'critical');
  else
    owner_changed := new.owner_id is distinct from old.owner_id;
    escalate := band in ('high', 'critical') and new.score > old.score and risk_band(old.score) is distinct from band;
  end if;
  if owner_changed then
    perform notify(new.owner_id, 'risk_assigned', 'You now own a risk', label || '. Open Risks and learning to see what is expected: review it by ' || to_char(new.review_due, 'DD Mon YYYY') || '.', 'risks', 'risks', new.id, null, false);
  end if;
  if escalate and new.status <> 'closed' then
    for u in select project_contacts(new.project_id) loop
      perform notify(u, 'risk_escalated', initcap(band) || ' risk: ' || new.title, label || ' is rated ' || initcap(band) || ' (' || new.score || ' of 25). Open Risks and learning.', 'risks', 'risks', new.id, null, false);
    end loop;
  end if;
  return null;
end $$;
drop trigger if exists risks_notify_trg on risks;
create trigger risks_notify_trg after insert or update on risks for each row execute function risks_notify();

-- Record a review: new rating, next review date and a note, all in one step.
create or replace function review_risk(p_risk uuid, p_likelihood int, p_impact int, p_next_review date, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r risks%rowtype;
begin
  select * into r from risks where id = p_risk;
  if not found or not can_edit_risk(p_risk) then raise exception 'You cannot review this risk'; end if;
  if r.status = 'closed' then raise exception 'This risk is closed. Reopen it before reviewing it'; end if;
  if p_likelihood is null or p_impact is null or p_likelihood not between 1 and 5 or p_impact not between 1 and 5 then raise exception 'Choose a likelihood and an impact from 1 to 5'; end if;
  if p_next_review is null or p_next_review <= current_date then raise exception 'Choose the next review date, after today'; end if;
  update risks set likelihood = p_likelihood, impact = p_impact, review_due = p_next_review, last_reviewed_on = current_date where id = p_risk;
  insert into risk_events (risk_id, actor, kind, note)
    values (p_risk, auth.uid(), 'review', 'Reviewed. Likelihood ' || p_likelihood || ', impact ' || p_impact || '. Next review ' || to_char(p_next_review, 'DD Mon YYYY') || coalesce('. ' || nullif(trim(p_note), ''), ''));
end $$;
grant execute on function review_risk(uuid, int, int, date, text) to authenticated;

-- 5. Rules: learning log ----
create or replace function learning_rules() returns trigger language plpgsql security definer set search_path = public as $$
declare old_status text; old_decided uuid;   -- stay empty on INSERT: OLD cannot be read in an insert trigger
begin
  if nullif(trim(new.title), '') is null then raise exception 'Give the entry a short title'; end if;
  if nullif(trim(new.context), '') is null then raise exception 'Say what happened, or what evidence prompted this'; end if;

  if tg_op = 'INSERT' then
    if new.kind = 'decision' and new.status = 'recorded' then new.status := 'proposed'; end if;
  else
    new.ref_no := old.ref_no; new.created_by := old.created_by; new.created_at := old.created_at;
    new.kind := old.kind; new.project_id := old.project_id;
    old_status := old.status; old_decided := old.decided_by;
    new.updated_at := now();
  end if;

  -- Links must point at the same project as the entry
  if new.project_id is null and (new.risk_id is not null or new.framework_node_id is not null or new.indicator_id is not null) then
    raise exception 'Choose a project before linking a risk, a framework item or an indicator';
  end if;
  if new.risk_id is not null and not exists (select 1 from risks x where x.id = new.risk_id and x.project_id = new.project_id) then raise exception 'The linked risk belongs to a different project'; end if;
  if new.framework_node_id is not null and not exists (select 1 from framework_nodes x where x.id = new.framework_node_id and x.project_id = new.project_id) then raise exception 'The linked framework item belongs to a different project'; end if;
  if new.indicator_id is not null and not exists (select 1 from indicators x where x.id = new.indicator_id and x.project_id = new.project_id) then raise exception 'The linked indicator belongs to a different project'; end if;

  if new.kind = 'lesson' then
    if new.status not in ('recorded','applied') then raise exception 'A lesson is either recorded or applied'; end if;
    if nullif(trim(new.lesson), '') is null then raise exception 'Write what was learned'; end if;
    new.decision := null; new.rationale := null; new.expected_effect := null; new.decided_by := null; new.decided_on := null;
  else
    if new.status not in ('proposed','agreed','implemented','reviewed') then raise exception 'A decision is proposed, agreed, implemented or reviewed'; end if;
    if nullif(trim(new.decision), '') is null then raise exception 'Write what was decided or changed'; end if;
    if nullif(trim(new.rationale), '') is null then raise exception 'Write why (the evidence and reasoning behind the decision)'; end if;
    new.lesson := null; new.recommendation := null;
    if tg_op = 'INSERT' then new.follow_up_due := coalesce(new.follow_up_due, new.entry_date + 90); end if;   -- check whether it worked after about three months
    if new.status = 'proposed' then
      if old_status is not null and old_status <> 'proposed' and not can_decide_adaptive() then
        raise exception 'Only a project manager, M&E manager or the executive director can send an agreed decision back to proposed';
      end if;
      new.decided_by := null; new.decided_on := null;
    else
      if old_decided is null then   -- being agreed now (always the case on insert): only decision-makers can do that, and the database records who
        if not can_decide_adaptive() then raise exception 'Only a project manager, M&E manager or the executive director can agree a decision'; end if;
        new.decided_by := auth.uid(); new.decided_on := current_date;
      else
        new.decided_by := old_decided; new.decided_on := old.decided_on;
      end if;
    end if;
    if new.status = 'reviewed' and (nullif(trim(new.outcome), '') is null or new.outcome_result is null) then
      raise exception 'Say what happened afterwards and whether the decision worked before marking it reviewed';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists learning_rules_trg on learning_log;
create trigger learning_rules_trg before insert or update on learning_log for each row execute function learning_rules();

-- 6. Row rules ----
alter table risks enable row level security;
alter table risk_events enable row level security;
alter table learning_log enable row level security;

drop policy if exists "risks read" on risks;
create policy "risks read" on risks for select using (can_see_project(project_id));
drop policy if exists "risks log" on risks;
create policy "risks log" on risks for insert with check (created_by = auth.uid() and can_manage_risks() and can_see_project(project_id));
drop policy if exists "risks update" on risks;
create policy "risks update" on risks for update using (can_edit_risk(id)) with check (can_see_project(project_id));
-- Nobody deletes a risk. Close it instead, with a reason.

drop policy if exists "risk events read" on risk_events;
create policy "risk events read" on risk_events for select using (can_see_risk(risk_id));
drop policy if exists "risk events add" on risk_events;
create policy "risk events add" on risk_events for insert with check (can_edit_risk(risk_id) and actor = auth.uid() and kind = 'note');

drop policy if exists "learning read" on learning_log;
create policy "learning read" on learning_log for select using (project_id is null or can_see_project(project_id));
drop policy if exists "learning log" on learning_log;
create policy "learning log" on learning_log for insert with check (created_by = auth.uid() and can_manage_risks() and (project_id is null or can_see_project(project_id)));
drop policy if exists "learning update" on learning_log;
create policy "learning update" on learning_log for update using (can_manage_risks() and (project_id is null or can_see_project(project_id))) with check (project_id is null or can_see_project(project_id));
-- Nobody deletes a learning entry from the app. The audit log keeps every change.

revoke insert, update, delete on risks, risk_events, learning_log from authenticated, anon;
grant select on risks, risk_events, learning_log to authenticated;
grant insert (project_id, title, description, category, framework_node_id, owner_id, likelihood, impact, mitigation, contingency, review_due) on risks to authenticated;
grant update (title, description, category, framework_node_id, owner_id, likelihood, impact, mitigation, contingency, status, review_due, close_reason) on risks to authenticated;
grant insert (risk_id, actor, kind, note) on risk_events to authenticated;
grant insert (kind, project_id, entry_date, title, theme, context, lesson, recommendation, decision, rationale, expected_effect, risk_id, framework_node_id, indicator_id, follow_up_due, status, for_reports) on learning_log to authenticated;
grant update (entry_date, title, theme, context, lesson, recommendation, decision, rationale, expected_effect, risk_id, framework_node_id, indicator_id, follow_up_due, status, outcome, outcome_result, for_reports) on learning_log to authenticated;

-- 7. Audit trail (uses audit_row_change from v26; the Audit log page shows these tables) ----
do $$
declare t text;
begin
  foreach t in array array['risks','risk_events','learning_log'] loop
    execute format('drop trigger if exists audit_%1$s on %1$I', t);
    execute format('create trigger audit_%1$s after insert or update or delete on %1$I for each row execute function audit_row_change()', t);
  end loop;
end $$;

-- 8. Reminders ----
-- Owners hear when a review is due soon or late. The person who agreed a decision (or wrote a lesson) hears when it is time to check it.
-- Late reminders repeat weekly for 90 days, then stop; the Risks page and the report still show the risk as overdue.
create or replace function run_risk_reminders() returns integer
language plpgsql security definer set search_path = public as $$
declare
  today date := (now() at time zone 'Africa/Nairobi')::date;
  week text := to_char(now() at time zone 'Africa/Nairobi', 'IYYY-"W"IW');
  soon_days int := 3;
  n int := 0;
  rec record; days_late int;
begin
  for rec in
    select r.id, r.ref_no, r.title, r.owner_id, r.review_due, p.code
      from risks r join projects p on p.id = r.project_id
     where r.status <> 'closed' and r.review_due is not null and r.review_due between today - 90 and today + soon_days
  loop
    if rec.review_due >= today then
      if notify(rec.owner_id, 'risk_review_due', 'Risk review due ' || case when rec.review_due = today then 'today' else 'in ' || (rec.review_due - today) || case when rec.review_due - today = 1 then ' day' else ' days' end end,
           rec.ref_no || ' · ' || rec.title || coalesce(' (' || rec.code || ')', '') || ': review it and set the next review date.',
           'risks', 'risks', rec.id, 'risk-soon:' || rec.id || ':' || rec.review_due, true) then n := n + 1; end if;
    else
      days_late := today - rec.review_due;
      if notify(rec.owner_id, 'risk_review_overdue', 'Risk review overdue by ' || days_late || case when days_late = 1 then ' day' else ' days' end,
           rec.ref_no || ' · ' || rec.title || coalesce(' (' || rec.code || ')', '') || ': the review was due on ' || to_char(rec.review_due, 'DD Mon YYYY') || '.',
           'risks', 'risks', rec.id, 'risk-late:' || rec.id || ':' || rec.review_due || ':' || week, true) then n := n + 1; end if;
    end if;
  end loop;

  for rec in
    select l.id, l.ref_no, l.title, l.kind, l.follow_up_due, coalesce(l.decided_by, l.created_by) as who
      from learning_log l
     where l.follow_up_due is not null and l.follow_up_due between today - 90 and today
       and ((l.kind = 'decision' and l.status in ('agreed','implemented')) or (l.kind = 'lesson' and l.status = 'recorded'))
  loop
    if notify(rec.who, 'learning_follow_up',
         case when rec.kind = 'decision' then 'Time to check a decision' else 'Time to check a lesson was applied' end,
         rec.ref_no || ' · ' || rec.title || ': ' || case when rec.kind = 'decision' then 'did it work? Record what happened and mark it reviewed.' else 'has it been put into practice? Mark it applied, or move the date.' end,
         'risks', 'learning_log', rec.id, 'learning-follow:' || rec.id || ':' || rec.follow_up_due || ':' || week, true) then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke all on function run_risk_reminders() from public, anon, authenticated;

-- "Run reminders now" (Notifications page, IT only) now runs both sets. If you ever re-run schema_v29.sql, run this part again.
create or replace function run_reminders_now() returns integer
language plpgsql security definer set search_path = public as $$
begin
  if my_role() is distinct from 'it_admin' then raise exception 'Only IT can run reminders by hand.'; end if;
  return run_reminders() + run_risk_reminders();
end $$;
revoke all on function run_reminders_now() from public, anon;
grant execute on function run_reminders_now() to authenticated;

-- Every day at 05:10 UTC (08:10 in Nairobi), if the pg_cron extension is on (schema_v29b_schedules.sql switches it on).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('portal-risk-reminders', '10 5 * * *', 'select public.run_risk_reminders()');
  else
    raise notice 'pg_cron is not on, so risk reminders are not scheduled. Run schema_v29b_schedules.sql first, then run this file again.';
  end if;
exception when others then
  raise notice 'Could not schedule the risk reminders (%). After fixing that, run: select cron.schedule(''portal-risk-reminders'', ''10 5 * * *'', ''select public.run_risk_reminders()'');', sqlerrm;
end $$;
