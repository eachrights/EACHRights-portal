-- schema_v57: saved drafts of the project narrative report, one per project and date range.
-- Only the boxes a person changed are kept, so untouched text still follows the latest figures. Safe to run again.
create table if not exists narrative_drafts (
  project_id uuid not null references projects(id) on delete cascade,
  range_key text not null,
  content jsonb not null default '{}'::jsonb,
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (project_id, range_key)
);
create or replace function stamp_narrative_draft() returns trigger language plpgsql as $$
begin new.updated_by := auth.uid(); new.updated_at := now(); return new; end $$;
drop trigger if exists narrative_drafts_stamp on narrative_drafts;
create trigger narrative_drafts_stamp before insert or update on narrative_drafts for each row execute function stamp_narrative_draft();

alter table narrative_drafts enable row level security;
drop policy if exists "narrative drafts read" on narrative_drafts;
create policy "narrative drafts read" on narrative_drafts for select using (can_see_project(project_id));
drop policy if exists "narrative drafts insert" on narrative_drafts;
create policy "narrative drafts insert" on narrative_drafts for insert with check (can_see_project(project_id));
drop policy if exists "narrative drafts update" on narrative_drafts;
create policy "narrative drafts update" on narrative_drafts for update using (can_see_project(project_id)) with check (can_see_project(project_id));
grant select, insert, update on narrative_drafts to authenticated;
