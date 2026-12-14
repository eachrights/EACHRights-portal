-- schema_v42.sql — board reporting: milestone results, programme on projects, recorded spending.
-- Run after schema_v41.sql. Run this BEFORE deploying the matching app release (the app reads these new columns and table).
--
--   1. Milestones get a result (pending / achieved / not achieved) with a note, who marked it and when.
--      The board's status rule (on track at 70% of milestones or more, at risk 50-69%, delayed below 50%) counts these.
--   2. Projects get a "programme" (focus area), so the Secretariat update can group projects the way the board reads them.
--   3. budget_actuals: spending actually recorded against a budget line, by date. This is what "budget spent against
--      months elapsed" is worked out from. Finance, the executive director and project managers (of projects they can see)
--      may record it; anyone who can see the budget can read it.

do $$
begin
  if to_regclass('public.projects') is null or to_regclass('public.milestones') is null or to_regclass('public.budget_lines') is null then
    raise exception 'Run the earlier schema files first (this one needs projects, milestones and budget_lines).';
  end if;
  if to_regprocedure('public.can_see_project(uuid)') is null or to_regprocedure('public.my_roles()') is null then
    raise exception 'Run schema_v39.sql to schema_v41.sql first.';
  end if;
end $$;

-- ---- 1. Milestone results ---------------------------------------------------------------------------------------------
alter table milestones add column if not exists status text not null default 'pending';
alter table milestones drop constraint if exists milestones_status_check;
alter table milestones add constraint milestones_status_check check (status in ('pending', 'achieved', 'not_achieved'));
alter table milestones add column if not exists status_note text;
alter table milestones add column if not exists status_by uuid references profiles(id) on delete set null;
alter table milestones add column if not exists status_at timestamptz;

-- Who marked the result and when are set by the database, not by the screen.
create or replace function milestones_stamp_status() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  if new.status = 'pending' then
    new.status_by := null; new.status_at := null;
  else
    new.status_by := auth.uid(); new.status_at := now();
  end if;
  return new;
end $$;
drop trigger if exists milestones_stamp_status_trg on milestones;
create trigger milestones_stamp_status_trg before insert or update on milestones
  for each row execute function milestones_stamp_status();

-- ---- 2. Programme (focus area) on projects ---------------------------------------------------------------------------
alter table projects add column if not exists programme text;

-- ---- 3. Recorded spending --------------------------------------------------------------------------------------------
create or replace function can_record_spend() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['finance','executive_director','project_manager']::text[], false);
$$;
grant execute on function can_record_spend() to authenticated;

create table if not exists budget_actuals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  -- Kept (set to null) when the budget line is replaced by a workbook re-import, so recorded spending is never lost.
  budget_line_id uuid references budget_lines(id) on delete set null,
  section text not null check (section in ('project_activities','staff_costs','monitoring','org_strengthening','indirect')),
  line_label text,
  spent_on date not null,
  amount numeric(14,2) not null check (amount <> 0),   -- a correction can be entered as a negative amount
  reference text,
  note text,
  entered_by uuid default auth.uid() references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists budget_actuals_project_idx on budget_actuals (project_id, spent_on);
create index if not exists budget_actuals_line_idx on budget_actuals (budget_line_id);

-- A line must belong to the same project; the section and the line's name are copied from it so they survive a re-import.
create or replace function budget_actuals_fill() returns trigger language plpgsql security definer set search_path = public as $$
declare s text; l text;
begin
  if new.budget_line_id is not null then
    select b.section, b.line into s, l from budget_lines b where b.id = new.budget_line_id and b.project_id = new.project_id;
    if not found then raise exception 'That budget line belongs to a different project.'; end if;
    new.section := s; new.line_label := l;
  end if;
  return new;
end $$;
drop trigger if exists budget_actuals_fill_trg on budget_actuals;
create trigger budget_actuals_fill_trg before insert or update on budget_actuals
  for each row execute function budget_actuals_fill();

alter table budget_actuals enable row level security;
drop policy if exists "spend read" on budget_actuals;
create policy "spend read" on budget_actuals for select
  using ((can_view_costs() or can_edit_frameworks()) and can_see_project(project_id));
drop policy if exists "spend insert" on budget_actuals;
create policy "spend insert" on budget_actuals for insert
  with check (can_record_spend() and can_see_project(project_id));
drop policy if exists "spend update" on budget_actuals;
create policy "spend update" on budget_actuals for update
  using (can_record_spend() and can_see_project(project_id))
  with check (can_record_spend() and can_see_project(project_id));
drop policy if exists "spend delete" on budget_actuals;
create policy "spend delete" on budget_actuals for delete
  using (can_record_spend() and can_see_project(project_id));
grant select, insert, update, delete on budget_actuals to authenticated;

-- Every change to recorded spending is written to the audit log (with its project).
do $$
begin
  if to_regclass('public.audit_log') is not null and to_regprocedure('public.audit_row_change()') is not null then
    drop trigger if exists audit_budget_actuals on budget_actuals;
    create trigger audit_budget_actuals after insert or update or delete on budget_actuals
      for each row execute function audit_row_change();
  end if;
end $$;
