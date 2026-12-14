-- schema_v43.sql — staff appraisals: quarterly reviews that add up to the annual appraisal.
-- Run after schema_v42.sql. Run it BEFORE deploying the matching app release.
--
-- How it works
--   * The executive director opens a cycle (a year) and starts appraisals: one per active person who has a supervisor
--     (set under Admin > "Reports to", profiles.supervisor_id).
--   * Objectives: the person drafts them (weights add up to 100), the supervisor agrees or sends them back.
--   * Quarterly review (Q1-Q4): the person writes and scores themselves, submits; the supervisor scores and comments,
--     completes; the person acknowledges. The annual review is the 5th review: its score is the average of the quarters.
--     The executive director endorses it (and may moderate the rating) before the person acknowledges.
--   * Confidential by design (enforced here, not just on screen): nobody sees a draft that has not been submitted; the
--     person cannot see the supervisor's side until the supervisor completes it. IT does not see appraisals.
--   * Every state change goes through the functions below; the tables themselves only allow the notes, scores and
--     objectives to be edited at the right moment by the right person.

do $$
begin
  if to_regclass('public.profiles') is null or to_regclass('public.notifications') is null then
    raise exception 'Run the earlier schema files first (this one needs profiles and notifications).';
  end if;
  if to_regprocedure('public.my_roles()') is null then
    raise exception 'Run schema_v39.sql to schema_v42.sql first.';
  end if;
end $$;

-- ---- who may manage appraisals -----------------------------------------------------------------------------------------
create or replace function can_manage_appraisals() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['executive_director']::text[], false);
$$;
grant execute on function can_manage_appraisals() to authenticated;

-- ---- tables ------------------------------------------------------------------------------------------------------------
create table if not exists appraisal_cycles (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  year int not null unique,
  start_date date not null,
  end_date date not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  objectives_weight int not null default 70 check (objectives_weight between 0 and 100),   -- the rest is competencies
  review_days int not null default 14 check (review_days between 0 and 90),                 -- days after a quarter ends that its review is due
  created_by uuid default auth.uid() references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (end_date > start_date)
);

create table if not exists appraisal_competencies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  sort int not null default 0,
  active boolean not null default true
);
insert into appraisal_competencies (name, description, sort)
select v.name, v.description, v.sort from (values
  ('Quality of work', 'Accurate, thorough work that meets the standard expected.', 1),
  ('Communication', 'Clear, timely and respectful with colleagues, partners and communities.', 2),
  ('Teamwork and collaboration', 'Supports colleagues and works well across teams.', 3),
  ('Initiative and problem solving', 'Takes ownership, finds solutions and learns from mistakes.', 4),
  ('Reliability and time management', 'Meets deadlines, keeps commitments and manages time well.', 5),
  ('Integrity and accountability', 'Honest, follows policies and takes responsibility for results.', 6)
) as v(name, description, sort)
where not exists (select 1 from appraisal_competencies);

create table if not exists appraisals (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null references appraisal_cycles(id) on delete restrict,
  staff_id uuid not null references profiles(id) on delete cascade,
  staff_name text,
  supervisor_id uuid references profiles(id) on delete set null,
  supervisor_name text,
  objectives_status text not null default 'draft' check (objectives_status in ('draft', 'submitted', 'agreed')),
  objectives_note text,                    -- why the supervisor sent the objectives back
  objectives_agreed_at timestamptz,
  final_score numeric(3,2),                -- average of the reviewed quarters, set when the annual review is completed
  final_quarters int,                      -- how many quarters it is based on
  final_label text,
  moderated_label text,                    -- set by the executive director when endorsing, if different
  ed_comment text,
  endorsed_by uuid references profiles(id) on delete set null,
  endorsed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (cycle_id, staff_id)
);
create index if not exists appraisals_staff_idx on appraisals (staff_id);
create index if not exists appraisals_sup_idx on appraisals (supervisor_id);

create table if not exists appraisal_objectives (
  id uuid primary key default gen_random_uuid(),
  appraisal_id uuid not null references appraisals(id) on delete cascade,
  title text not null,
  description text,
  measure text,                            -- how success will be judged
  weight int not null check (weight between 1 and 100),
  sort int not null default 0
);
create index if not exists appraisal_objectives_idx on appraisal_objectives (appraisal_id, sort);

create table if not exists appraisal_reviews (
  id uuid primary key default gen_random_uuid(),
  appraisal_id uuid not null references appraisals(id) on delete cascade,
  quarter int not null check (quarter between 1 and 5),     -- 5 = the annual review
  status text not null default 'open' check (status in ('open', 'submitted', 'reviewed', 'acknowledged')),
  return_note text,                        -- why the supervisor sent it back
  ack_comment text,                        -- the person's comment when acknowledging
  submitted_at timestamptz,
  reviewed_at timestamptz,
  acknowledged_at timestamptz,
  unique (appraisal_id, quarter)
);

-- One row of written answers for each side of a review.
create table if not exists appraisal_notes (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references appraisal_reviews(id) on delete cascade,
  side text not null check (side in ('self', 'supervisor')),
  highlights text,                         -- self: achievements; supervisor: strengths
  challenges text,                         -- self: challenges; supervisor: areas to improve
  support text,                            -- self: support needed
  development text,                        -- supervisor: agreed development actions
  summary text,                            -- overall comment
  updated_at timestamptz not null default now(),
  unique (review_id, side)
);

create table if not exists appraisal_scores (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references appraisal_reviews(id) on delete cascade,
  side text not null check (side in ('self', 'supervisor')),
  objective_id uuid references appraisal_objectives(id) on delete cascade,
  competency_id uuid references appraisal_competencies(id) on delete cascade,
  score int not null check (score between 1 and 5),
  note text,
  check ((objective_id is null) <> (competency_id is null))
);
create unique index if not exists appraisal_scores_obj_uq on appraisal_scores (review_id, side, objective_id) where objective_id is not null;
create unique index if not exists appraisal_scores_comp_uq on appraisal_scores (review_id, side, competency_id) where competency_id is not null;

create table if not exists appraisal_events (
  id uuid primary key default gen_random_uuid(),
  appraisal_id uuid not null references appraisals(id) on delete cascade,
  review_id uuid references appraisal_reviews(id) on delete cascade,
  actor_id uuid default auth.uid() references profiles(id) on delete set null,
  action text not null,
  note text,
  at timestamptz not null default now()
);
create index if not exists appraisal_events_idx on appraisal_events (appraisal_id, at);

-- ---- rules the policies use --------------------------------------------------------------------------------------------
create or replace function appraisal_can_view(p_appraisal uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from appraisals a where a.id = p_appraisal
                 and (a.staff_id = auth.uid() or a.supervisor_id = auth.uid() or can_manage_appraisals()));
$$;
grant execute on function appraisal_can_view(uuid) to authenticated;

-- May the signed-in person read this side of this review right now?
create or replace function appraisal_side_visible(p_review uuid, p_side text) returns boolean language plpgsql stable security definer set search_path = public as $$
declare a appraisals; r appraisal_reviews; me uuid := auth.uid();
begin
  select * into r from appraisal_reviews where id = p_review;
  if not found then return false; end if;
  select * into a from appraisals where id = r.appraisal_id;
  if p_side = 'self' then
    return me = a.staff_id or ((me = a.supervisor_id or can_manage_appraisals()) and r.status <> 'open');
  end if;
  return me = a.supervisor_id or can_manage_appraisals() or (me = a.staff_id and r.status in ('reviewed', 'acknowledged'));
end $$;
grant execute on function appraisal_side_visible(uuid, text) to authenticated;

-- May the signed-in person write this side of this review right now?
create or replace function appraisal_side_editable(p_review uuid, p_side text) returns boolean language plpgsql stable security definer set search_path = public as $$
declare a appraisals; r appraisal_reviews; c appraisal_cycles; me uuid := auth.uid();
begin
  select * into r from appraisal_reviews where id = p_review;
  if not found then return false; end if;
  select * into a from appraisals where id = r.appraisal_id;
  select * into c from appraisal_cycles where id = a.cycle_id;
  if c.status <> 'open' then return false; end if;
  if p_side = 'self' then return me = a.staff_id and r.status = 'open'; end if;
  return me = a.supervisor_id and r.status = 'submitted';
end $$;
grant execute on function appraisal_side_editable(uuid, text) to authenticated;

create or replace function appraisal_can_edit_objectives(p_appraisal uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from appraisals a join appraisal_cycles c on c.id = a.cycle_id
                 where a.id = p_appraisal and c.status = 'open'
                 and ((a.staff_id = auth.uid() and a.objectives_status = 'draft') or a.supervisor_id = auth.uid()));
$$;
grant execute on function appraisal_can_edit_objectives(uuid) to authenticated;

create or replace function appraisal_label(p_score numeric) returns text language sql immutable as $$
  select case when p_score is null then null when p_score >= 4.5 then 'Outstanding' when p_score >= 3.5 then 'Exceeds expectations'
              when p_score >= 2.5 then 'Meets expectations' when p_score >= 1.5 then 'Needs improvement' else 'Unsatisfactory' end;
$$;
grant execute on function appraisal_label(numeric) to authenticated;

-- A quarter's overall score: objectives (weighted) and competencies (average), split by the cycle's objectives weight.
-- Only readable where the supervisor's side is.
create or replace function appraisal_review_score(p_review uuid) returns numeric language plpgsql stable security definer set search_path = public as $$
declare ap uuid; w int; v_obj numeric; v_comp numeric;
begin
  if not appraisal_side_visible(p_review, 'supervisor') then return null; end if;
  select r.appraisal_id, c.objectives_weight into ap, w
    from appraisal_reviews r join appraisals a on a.id = r.appraisal_id join appraisal_cycles c on c.id = a.cycle_id where r.id = p_review;
  select sum(ob.weight * s.score)::numeric / nullif(sum(ob.weight), 0) into v_obj
    from appraisal_objectives ob join appraisal_scores s on s.objective_id = ob.id and s.review_id = p_review and s.side = 'supervisor'
   where ob.appraisal_id = ap;
  select avg(s.score) into v_comp from appraisal_scores s where s.review_id = p_review and s.side = 'supervisor' and s.competency_id is not null;
  if v_obj is null and v_comp is null then return null; end if;
  if v_obj is null then return round(v_comp, 2); end if;
  if v_comp is null then return round(v_obj, 2); end if;
  return round(v_obj * w / 100.0 + v_comp * (100 - w) / 100.0, 2);
end $$;
grant execute on function appraisal_review_score(uuid) to authenticated;

-- The annual score so far: the average of the quarters (1-4) the supervisor has completed.
create or replace function appraisal_annual_score(p_appraisal uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record; total numeric := 0; n int := 0; s numeric;
begin
  if not appraisal_can_view(p_appraisal) then return null; end if;
  for r in select id from appraisal_reviews where appraisal_id = p_appraisal and quarter between 1 and 4 and status in ('reviewed', 'acknowledged') loop
    s := appraisal_review_score(r.id);
    if s is not null then total := total + s; n := n + 1; end if;
  end loop;
  if n = 0 then return jsonb_build_object('score', null, 'quarters', 0, 'label', null); end if;
  return jsonb_build_object('score', round(total / n, 2), 'quarters', n, 'label', appraisal_label(round(total / n, 2)));
end $$;
grant execute on function appraisal_annual_score(uuid) to authenticated;

-- small helpers (not callable from the app)
create or replace function appraisal_log(p_appraisal uuid, p_review uuid, p_action text, p_note text default null) returns void language sql security definer set search_path = public as $$
  insert into appraisal_events (appraisal_id, review_id, actor_id, action, note) values (p_appraisal, p_review, auth.uid(), p_action, p_note);
$$;
create or replace function appraisal_notify(p_user uuid, p_title text, p_body text, p_appraisal uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user = auth.uid() then return; end if;
  insert into notifications (user_id, kind, title, body, link, related_table, related_id)
  values (p_user, 'appraisal', p_title, p_body, 'appraisals', 'appraisals', p_appraisal);
end $$;
revoke all on function appraisal_log(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function appraisal_notify(uuid, text, text, uuid) from public, anon, authenticated;

-- ---- policies ----------------------------------------------------------------------------------------------------------
alter table appraisal_cycles enable row level security;
alter table appraisal_competencies enable row level security;
alter table appraisals enable row level security;
alter table appraisal_objectives enable row level security;
alter table appraisal_reviews enable row level security;
alter table appraisal_notes enable row level security;
alter table appraisal_scores enable row level security;
alter table appraisal_events enable row level security;

drop policy if exists "cycles read" on appraisal_cycles;
create policy "cycles read" on appraisal_cycles for select using (true);
drop policy if exists "cycles write" on appraisal_cycles;
create policy "cycles write" on appraisal_cycles for all using (can_manage_appraisals()) with check (can_manage_appraisals());

drop policy if exists "competencies read" on appraisal_competencies;
create policy "competencies read" on appraisal_competencies for select using (true);
drop policy if exists "competencies write" on appraisal_competencies;
create policy "competencies write" on appraisal_competencies for all using (can_manage_appraisals()) with check (can_manage_appraisals());

drop policy if exists "appraisals read" on appraisals;
create policy "appraisals read" on appraisals for select using (appraisal_can_view(id));

drop policy if exists "objectives read" on appraisal_objectives;
create policy "objectives read" on appraisal_objectives for select using (appraisal_can_view(appraisal_id));
drop policy if exists "objectives insert" on appraisal_objectives;
create policy "objectives insert" on appraisal_objectives for insert with check (appraisal_can_edit_objectives(appraisal_id));
drop policy if exists "objectives update" on appraisal_objectives;
create policy "objectives update" on appraisal_objectives for update using (appraisal_can_edit_objectives(appraisal_id)) with check (appraisal_can_edit_objectives(appraisal_id));
drop policy if exists "objectives delete" on appraisal_objectives;
create policy "objectives delete" on appraisal_objectives for delete using (appraisal_can_edit_objectives(appraisal_id));

drop policy if exists "reviews read" on appraisal_reviews;
create policy "reviews read" on appraisal_reviews for select using (appraisal_can_view(appraisal_id));

drop policy if exists "notes read" on appraisal_notes;
create policy "notes read" on appraisal_notes for select using (appraisal_side_visible(review_id, side));
drop policy if exists "notes insert" on appraisal_notes;
create policy "notes insert" on appraisal_notes for insert with check (appraisal_side_editable(review_id, side));
drop policy if exists "notes update" on appraisal_notes;
create policy "notes update" on appraisal_notes for update using (appraisal_side_editable(review_id, side)) with check (appraisal_side_editable(review_id, side));

drop policy if exists "scores read" on appraisal_scores;
create policy "scores read" on appraisal_scores for select using (appraisal_side_visible(review_id, side));
drop policy if exists "scores insert" on appraisal_scores;
create policy "scores insert" on appraisal_scores for insert with check (appraisal_side_editable(review_id, side));
drop policy if exists "scores update" on appraisal_scores;
create policy "scores update" on appraisal_scores for update using (appraisal_side_editable(review_id, side)) with check (appraisal_side_editable(review_id, side));
drop policy if exists "scores delete" on appraisal_scores;
create policy "scores delete" on appraisal_scores for delete using (appraisal_side_editable(review_id, side));

drop policy if exists "events read" on appraisal_events;
create policy "events read" on appraisal_events for select using (appraisal_can_view(appraisal_id));

grant select on appraisal_cycles, appraisal_competencies, appraisals, appraisal_reviews, appraisal_events to authenticated;
grant insert, update, delete on appraisal_cycles, appraisal_competencies to authenticated;
grant select, insert, update, delete on appraisal_objectives, appraisal_scores to authenticated;
grant select, insert, update on appraisal_notes to authenticated;

-- ---- the steps (every state change goes through these) ----------------------------------------------------------------
create or replace function appraisal_start(p_cycle uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare cy appraisal_cycles; r record; a uuid; q int; made int := 0; skipped text[] := '{}';
begin
  if not can_manage_appraisals() then raise exception 'Only the executive director can start appraisals.'; end if;
  select * into cy from appraisal_cycles where id = p_cycle;
  if not found then raise exception 'That cycle does not exist.'; end if;
  if cy.status <> 'open' then raise exception 'This cycle is closed.'; end if;
  for r in select p.id, p.full_name, p.email, p.supervisor_id, s.full_name as sup_name, s.email as sup_email
             from profiles p left join profiles s on s.id = p.supervisor_id
            where coalesce(p.active, true) order by p.full_name loop
    if exists (select 1 from appraisals where cycle_id = p_cycle and staff_id = r.id) then continue; end if;
    if r.supervisor_id is null then skipped := skipped || coalesce(r.full_name, r.email, 'Unnamed'); continue; end if;
    insert into appraisals (cycle_id, staff_id, staff_name, supervisor_id, supervisor_name)
    values (p_cycle, r.id, coalesce(r.full_name, r.email), r.supervisor_id, coalesce(r.sup_name, r.sup_email)) returning id into a;
    for q in 1..5 loop insert into appraisal_reviews (appraisal_id, quarter) values (a, q); end loop;
    perform appraisal_log(a, null, 'started', null);
    perform appraisal_notify(r.id, cy.name || ' is open', 'Draft your objectives and send them to your supervisor to agree.', a);
    made := made + 1;
  end loop;
  return jsonb_build_object('created', made, 'skipped', to_jsonb(skipped));
end $$;

create or replace function appraisal_submit_objectives(p_appraisal uuid) returns void language plpgsql security definer set search_path = public as $$
declare a appraisals; n int; tot int;
begin
  select * into a from appraisals where id = p_appraisal;
  if not found or a.staff_id <> auth.uid() then raise exception 'Only the person being appraised can send their objectives.'; end if;
  if a.objectives_status <> 'draft' then raise exception 'These objectives are already with your supervisor or agreed.'; end if;
  if (select status from appraisal_cycles where id = a.cycle_id) <> 'open' then raise exception 'This cycle is closed.'; end if;
  select count(*), coalesce(sum(weight), 0) into n, tot from appraisal_objectives where appraisal_id = p_appraisal;
  if n = 0 then raise exception 'Add at least one objective first.'; end if;
  if tot <> 100 then raise exception 'Objective weights must add up to 100 (they add up to %).', tot; end if;
  update appraisals set objectives_status = 'submitted', objectives_note = null where id = p_appraisal;
  perform appraisal_log(p_appraisal, null, 'objectives sent', null);
  perform appraisal_notify(a.supervisor_id, coalesce(a.staff_name, 'A colleague') || ' sent objectives', 'Review and agree them, or send them back with a note.', p_appraisal);
end $$;

create or replace function appraisal_decide_objectives(p_appraisal uuid, p_agree boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare a appraisals; tot int;
begin
  select * into a from appraisals where id = p_appraisal;
  if not found or a.supervisor_id is distinct from auth.uid() then raise exception 'Only the supervisor can agree objectives.'; end if;
  if a.objectives_status = 'agreed' then raise exception 'These objectives are already agreed.'; end if;
  if (select status from appraisal_cycles where id = a.cycle_id) <> 'open' then raise exception 'This cycle is closed.'; end if;
  if p_agree then
    select coalesce(sum(weight), 0) into tot from appraisal_objectives where appraisal_id = p_appraisal;
    if tot <> 100 then raise exception 'Objective weights must add up to 100 (they add up to %).', tot; end if;
    update appraisals set objectives_status = 'agreed', objectives_agreed_at = now(), objectives_note = null where id = p_appraisal;
    perform appraisal_log(p_appraisal, null, 'objectives agreed', null);
    perform appraisal_notify(a.staff_id, 'Your objectives are agreed', 'You can now complete your quarterly reviews against them.', p_appraisal);
  else
    if coalesce(btrim(p_note), '') = '' then raise exception 'Say what needs to change.'; end if;
    update appraisals set objectives_status = 'draft', objectives_note = p_note where id = p_appraisal;
    perform appraisal_log(p_appraisal, null, 'objectives sent back', p_note);
    perform appraisal_notify(a.staff_id, 'Your objectives were sent back', p_note, p_appraisal);
  end if;
end $$;

create or replace function appraisal_submit_review(p_review uuid) returns void language plpgsql security definer set search_path = public as $$
declare r appraisal_reviews; a appraisals; missing int; n appraisal_notes;
begin
  select * into r from appraisal_reviews where id = p_review;
  if not found then raise exception 'That review does not exist.'; end if;
  select * into a from appraisals where id = r.appraisal_id;
  if a.staff_id <> auth.uid() then raise exception 'Only the person being appraised can submit their side.'; end if;
  if r.status <> 'open' then raise exception 'This review has already been submitted.'; end if;
  if (select status from appraisal_cycles where id = a.cycle_id) <> 'open' then raise exception 'This cycle is closed.'; end if;
  select * into n from appraisal_notes where review_id = p_review and side = 'self';
  if r.quarter <= 4 then
    if a.objectives_status <> 'agreed' then raise exception 'Your supervisor must agree your objectives before you submit a quarterly review.'; end if;
    select (select count(*) from appraisal_objectives where appraisal_id = a.id and id not in (select objective_id from appraisal_scores where review_id = p_review and side = 'self' and objective_id is not null))
         + (select count(*) from appraisal_competencies where active and id not in (select competency_id from appraisal_scores where review_id = p_review and side = 'self' and competency_id is not null))
      into missing;
    if missing > 0 then raise exception 'Score every objective and competency first (% still to score).', missing; end if;
    if coalesce(btrim(n.highlights), '') = '' then raise exception 'Write your achievements for this quarter first.'; end if;
  else
    if coalesce(btrim(n.summary), '') = '' then raise exception 'Write your summary of the year first.'; end if;
  end if;
  update appraisal_reviews set status = 'submitted', submitted_at = now(), return_note = null where id = p_review;
  perform appraisal_log(a.id, p_review, case when r.quarter = 5 then 'annual submitted' else 'Q' || r.quarter || ' submitted' end, null);
  perform appraisal_notify(a.supervisor_id, coalesce(a.staff_name, 'A colleague') || ' submitted a review', 'Read it, score it and complete your side.', a.id);
end $$;

create or replace function appraisal_return_review(p_review uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare r appraisal_reviews; a appraisals;
begin
  select * into r from appraisal_reviews where id = p_review;
  if not found then raise exception 'That review does not exist.'; end if;
  select * into a from appraisals where id = r.appraisal_id;
  if a.supervisor_id is distinct from auth.uid() then raise exception 'Only the supervisor can send a review back.'; end if;
  if r.status <> 'submitted' then raise exception 'Only a submitted review can be sent back.'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'Say what needs to change.'; end if;
  update appraisal_reviews set status = 'open', return_note = p_note where id = p_review;
  perform appraisal_log(a.id, p_review, 'sent back', p_note);
  perform appraisal_notify(a.staff_id, 'A review was sent back to you', p_note, a.id);
end $$;

create or replace function appraisal_complete_review(p_review uuid) returns void language plpgsql security definer set search_path = public as $$
declare r appraisal_reviews; a appraisals; missing int; n appraisal_notes; ann jsonb;
begin
  select * into r from appraisal_reviews where id = p_review;
  if not found then raise exception 'That review does not exist.'; end if;
  select * into a from appraisals where id = r.appraisal_id;
  if a.supervisor_id is distinct from auth.uid() then raise exception 'Only the supervisor can complete a review.'; end if;
  if r.status <> 'submitted' then raise exception 'The person must submit their side first.'; end if;
  if (select status from appraisal_cycles where id = a.cycle_id) <> 'open' then raise exception 'This cycle is closed.'; end if;
  select * into n from appraisal_notes where review_id = p_review and side = 'supervisor';
  if coalesce(btrim(n.summary), '') = '' then raise exception 'Write your overall comment first.'; end if;
  if r.quarter <= 4 then
    select (select count(*) from appraisal_objectives where appraisal_id = a.id and id not in (select objective_id from appraisal_scores where review_id = p_review and side = 'supervisor' and objective_id is not null))
         + (select count(*) from appraisal_competencies where active and id not in (select competency_id from appraisal_scores where review_id = p_review and side = 'supervisor' and competency_id is not null))
      into missing;
    if missing > 0 then raise exception 'Score every objective and competency first (% still to score).', missing; end if;
  else
    ann := appraisal_annual_score(a.id);
    if coalesce((ann ->> 'quarters')::int, 0) = 0 then raise exception 'At least one quarterly review must be completed before the annual review.'; end if;
    update appraisals set final_score = (ann ->> 'score')::numeric, final_quarters = (ann ->> 'quarters')::int, final_label = ann ->> 'label' where id = a.id;
  end if;
  update appraisal_reviews set status = 'reviewed', reviewed_at = now() where id = p_review;
  perform appraisal_log(a.id, p_review, case when r.quarter = 5 then 'annual completed' else 'Q' || r.quarter || ' completed' end, null);
  if r.quarter <= 4 then
    perform appraisal_notify(a.staff_id, 'Your Q' || r.quarter || ' review is ready', 'Read your supervisor''s feedback and acknowledge it.', a.id);
  else
    perform appraisal_notify((select id from profiles where 'executive_director' = any(roles) and coalesce(active, true) and id <> a.staff_id order by id limit 1),
      coalesce(a.staff_name, 'A colleague') || '''s annual appraisal needs endorsing', 'Read it, moderate the rating if needed and endorse it.', a.id);
  end if;
end $$;

create or replace function appraisal_endorse(p_appraisal uuid, p_comment text default null, p_label text default null) returns void language plpgsql security definer set search_path = public as $$
declare a appraisals; r appraisal_reviews;
begin
  if not can_manage_appraisals() then raise exception 'Only the executive director can endorse an annual appraisal.'; end if;
  select * into a from appraisals where id = p_appraisal;
  if not found then raise exception 'That appraisal does not exist.'; end if;
  if a.staff_id = auth.uid() then raise exception 'You cannot endorse your own appraisal.'; end if;
  select * into r from appraisal_reviews where appraisal_id = p_appraisal and quarter = 5;
  if r.status <> 'reviewed' then raise exception 'The supervisor must complete the annual review first.'; end if;
  if p_label is not null and p_label not in ('Outstanding', 'Exceeds expectations', 'Meets expectations', 'Needs improvement', 'Unsatisfactory') then
    raise exception 'That is not a rating.';
  end if;
  update appraisals set endorsed_by = auth.uid(), endorsed_at = now(), ed_comment = p_comment,
         moderated_label = case when p_label is distinct from final_label then p_label else null end where id = p_appraisal;
  perform appraisal_log(p_appraisal, r.id, 'endorsed', case when p_label is distinct from a.final_label and p_label is not null then 'Rating moderated to ' || p_label else null end);
  perform appraisal_notify(a.staff_id, 'Your annual appraisal is ready', 'Read it and acknowledge it.', p_appraisal);
end $$;

create or replace function appraisal_acknowledge(p_review uuid, p_comment text default null) returns void language plpgsql security definer set search_path = public as $$
declare r appraisal_reviews; a appraisals;
begin
  select * into r from appraisal_reviews where id = p_review;
  if not found then raise exception 'That review does not exist.'; end if;
  select * into a from appraisals where id = r.appraisal_id;
  if a.staff_id <> auth.uid() then raise exception 'Only the person being appraised can acknowledge their review.'; end if;
  if r.status <> 'reviewed' then raise exception 'There is nothing to acknowledge yet.'; end if;
  if r.quarter = 5 and a.endorsed_at is null then raise exception 'The executive director must endorse the annual appraisal first.'; end if;
  update appraisal_reviews set status = 'acknowledged', acknowledged_at = now(), ack_comment = nullif(btrim(p_comment), '') where id = p_review;
  perform appraisal_log(a.id, p_review, 'acknowledged', nullif(btrim(p_comment), ''));
  perform appraisal_notify(a.supervisor_id, coalesce(a.staff_name, 'A colleague') || ' acknowledged a review', null, a.id);
end $$;

create or replace function appraisal_reopen(p_review uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare r appraisal_reviews; a appraisals;
begin
  if not can_manage_appraisals() then raise exception 'Only the executive director can reopen a review.'; end if;
  select * into r from appraisal_reviews where id = p_review;
  if not found then raise exception 'That review does not exist.'; end if;
  if r.status not in ('reviewed', 'acknowledged') then raise exception 'Only a completed review can be reopened.'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Give a reason.'; end if;
  select * into a from appraisals where id = r.appraisal_id;
  update appraisal_reviews set status = 'submitted', reviewed_at = null, acknowledged_at = null, ack_comment = null where id = p_review;
  if r.quarter = 5 then update appraisals set endorsed_by = null, endorsed_at = null, ed_comment = null, moderated_label = null, final_score = null, final_label = null, final_quarters = null where id = a.id; end if;
  perform appraisal_log(a.id, p_review, 'reopened', p_reason);
  perform appraisal_notify(a.supervisor_id, 'A review was reopened', p_reason, a.id);
end $$;

create or replace function appraisal_reassign(p_appraisal uuid, p_supervisor uuid) returns void language plpgsql security definer set search_path = public as $$
declare a appraisals; nm text;
begin
  if not can_manage_appraisals() then raise exception 'Only the executive director can change a supervisor.'; end if;
  select * into a from appraisals where id = p_appraisal;
  if not found then raise exception 'That appraisal does not exist.'; end if;
  if p_supervisor = a.staff_id then raise exception 'Nobody can supervise their own appraisal.'; end if;
  select coalesce(full_name, email) into nm from profiles where id = p_supervisor;
  if nm is null then raise exception 'That person does not exist.'; end if;
  update appraisals set supervisor_id = p_supervisor, supervisor_name = nm where id = p_appraisal;
  perform appraisal_log(p_appraisal, null, 'supervisor changed', 'New supervisor: ' || nm);
  perform appraisal_notify(p_supervisor, 'You now supervise ' || coalesce(a.staff_name, 'a colleague'), null, p_appraisal);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'appraisal_start(uuid)', 'appraisal_submit_objectives(uuid)', 'appraisal_decide_objectives(uuid, boolean, text)',
    'appraisal_submit_review(uuid)', 'appraisal_return_review(uuid, text)', 'appraisal_complete_review(uuid)',
    'appraisal_endorse(uuid, text, text)', 'appraisal_acknowledge(uuid, text)', 'appraisal_reopen(uuid, text)', 'appraisal_reassign(uuid, uuid)'
  ] loop
    execute 'revoke all on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
