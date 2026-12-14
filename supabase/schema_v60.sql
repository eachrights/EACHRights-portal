-- schema_v60: results log. Staff record a change when it happens; reports pick it up. Safe to run again.
create table if not exists result_log (
  id uuid primary key default gen_random_uuid(),
  happened_on date not null,
  focus_area smallint not null check (focus_area between 1 and 5),
  project_id uuid references projects(id) on delete cascade,
  what text not null,
  place text not null default '',
  why text not null default '',
  our_role text not null default '',
  evidence text not null default '',
  created_by uuid not null default auth.uid() references profiles(id),
  created_at timestamptz not null default now()
);
alter table result_log enable row level security;
drop policy if exists "results read" on result_log;
create policy "results read" on result_log for select to authenticated using (project_id is null or can_see_project(project_id));
drop policy if exists "results insert" on result_log;
create policy "results insert" on result_log for insert to authenticated with check (created_by = auth.uid() and (project_id is null or can_see_project(project_id)));
drop policy if exists "results delete" on result_log;
create policy "results delete" on result_log for delete to authenticated using (created_by = auth.uid() or can_edit_frameworks());
grant select, insert, delete on result_log to authenticated;
