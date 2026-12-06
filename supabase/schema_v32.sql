-- Step: targets per reporting period, and saved donor report drafts. Run once after v31.
-- What it adds:
--   * indicator_period_targets: the number an indicator should reach in each reporting period (period 1, 2, 3 ...).
--     The life-of-project target stays on the indicator itself. Together they let the donor report show
--     achievement against this period's target and against the whole project's target.
--   * donor_report_drafts: the narrative boxes of a donor report, saved per project and period so the text
--     is not lost between visits and can be marked final.

-- 1. Period targets ----------------------------------------------------------------------------------------
create table if not exists indicator_period_targets (
  id uuid primary key default gen_random_uuid(),
  indicator_id uuid not null references indicators(id) on delete cascade,
  period int not null check (period >= 1),
  target numeric not null,
  unique (indicator_id, period)
);
create index if not exists indicator_period_targets_idx on indicator_period_targets (indicator_id);

alter table indicator_period_targets enable row level security;
drop policy if exists "period targets read" on indicator_period_targets;
create policy "period targets read" on indicator_period_targets for select using (auth.uid() is not null);
drop policy if exists "period targets write" on indicator_period_targets;
create policy "period targets write" on indicator_period_targets for all
  using (can_edit_frameworks()) with check (can_edit_frameworks());
grant select, insert, update, delete on indicator_period_targets to authenticated;

-- 2. Donor report drafts -----------------------------------------------------------------------------------
create table if not exists donor_report_drafts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  period int not null check (period >= 1),
  period_start date,
  period_end date,
  content jsonb not null default '{}'::jsonb,       -- { "<box id>": "text", ... }
  status text not null default 'draft' check (status in ('draft', 'final')),
  updated_by uuid default auth.uid() references profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (project_id, period)
);

alter table donor_report_drafts enable row level security;
drop policy if exists "donor drafts read" on donor_report_drafts;
create policy "donor drafts read" on donor_report_drafts for select using (can_see_project(project_id));
drop policy if exists "donor drafts insert" on donor_report_drafts;
create policy "donor drafts insert" on donor_report_drafts for insert with check (can_see_project(project_id));
drop policy if exists "donor drafts update" on donor_report_drafts;
create policy "donor drafts update" on donor_report_drafts for update
  using (can_see_project(project_id) and (status = 'draft' or can_edit_frameworks()))
  with check (can_see_project(project_id));
grant select, insert, update on donor_report_drafts to authenticated;

create or replace function touch_donor_draft() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists donor_report_drafts_touch on donor_report_drafts;
create trigger donor_report_drafts_touch before update on donor_report_drafts
  for each row execute function touch_donor_draft();

-- 3. Audit both ---------------------------------------------------------------------------------------------
do $$
declare t text;
begin
  if to_regprocedure('audit_row_change()') is not null then
    foreach t in array array['indicator_period_targets', 'donor_report_drafts'] loop
      execute format('drop trigger if exists audit_%1$s on %1$I', t);
      execute format('create trigger audit_%1$s after insert or update or delete on %1$I for each row execute function audit_row_change()', t);
    end loop;
  end if;
end $$;
