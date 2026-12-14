-- schema_v58: organisation-wide annual report. Which focus area each indicator counts towards, and saved report text. Safe to run again.
create table if not exists indicator_focus (
  indicator_id uuid primary key references indicators(id) on delete cascade,
  focus_area smallint not null check (focus_area between 1 and 5)
);
create table if not exists annual_report_drafts (
  range_key text primary key,
  content jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table indicator_focus enable row level security;
alter table annual_report_drafts enable row level security;
drop policy if exists "focus read" on indicator_focus;
create policy "focus read" on indicator_focus for select to authenticated using (true);
drop policy if exists "focus write" on indicator_focus;
create policy "focus write" on indicator_focus for all to authenticated using (can_edit_frameworks()) with check (can_edit_frameworks());
drop policy if exists "annual drafts" on annual_report_drafts;
create policy "annual drafts" on annual_report_drafts for all to authenticated using (can_edit_frameworks()) with check (can_edit_frameworks());
grant select, insert, update, delete on indicator_focus, annual_report_drafts to authenticated;
