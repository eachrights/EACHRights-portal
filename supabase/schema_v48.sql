-- schema_v48.sql — programme results: programme outcomes, and project outcomes that contribute to them. Run once after v47.
--
--   1. programme_outcomes: the outcomes a programme is aiming for. The programme's goal is programmes.goal (schema_v47).
--   2. framework_nodes.programme_outcome_id: a project's outcome says which programme outcome it contributes to.
--   3. Guards: only an outcome can be linked, and only to an outcome of the programme its project belongs to.
--      Moving a project to another programme drops the links that no longer apply.
-- Safe to run again.

-- ---- 1. Programme outcomes -------------------------------------------------------------------------------------------
create table if not exists programme_outcomes (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references programmes(id) on delete cascade,
  code text,
  title text not null check (length(trim(title)) > 0),
  description text,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists programme_outcomes_programme_idx on programme_outcomes (programme_id);

alter table programme_outcomes enable row level security;
drop policy if exists "programme outcomes read" on programme_outcomes;
create policy "programme outcomes read" on programme_outcomes for select using (auth.uid() is not null);
-- Whoever can edit results frameworks can edit programme outcomes.
drop policy if exists "programme outcomes write" on programme_outcomes;
create policy "programme outcomes write" on programme_outcomes for all
  using (can_edit_frameworks()) with check (can_edit_frameworks());
grant select, insert, update, delete on programme_outcomes to authenticated;

drop trigger if exists audit_programme_outcomes on programme_outcomes;
create trigger audit_programme_outcomes after insert or update or delete on programme_outcomes
  for each row execute function audit_row_change();

-- ---- 2. The link from a project outcome ------------------------------------------------------------------------------
-- Deleting a programme outcome leaves the project outcomes in place, just unlinked.
alter table framework_nodes
  add column if not exists programme_outcome_id uuid references programme_outcomes(id) on delete set null;
create index if not exists framework_nodes_programme_outcome_idx on framework_nodes (programme_outcome_id);

-- ---- 3. Guards -------------------------------------------------------------------------------------------------------
create or replace function check_programme_outcome_link() returns trigger
language plpgsql security definer set search_path = public as $$
declare outcome_programme uuid; project_programme uuid;
begin
  if new.programme_outcome_id is null then return new; end if;
  if new.level <> 'outcome' then
    raise exception 'Only an outcome can contribute to a programme outcome.';
  end if;
  select programme_id into outcome_programme from programme_outcomes where id = new.programme_outcome_id;
  select programme_id into project_programme from projects where id = new.project_id;
  if outcome_programme is distinct from project_programme then
    raise exception 'That programme outcome belongs to a different programme than this project.';
  end if;
  return new;
end $$;
drop trigger if exists framework_nodes_programme_link_trg on framework_nodes;
create trigger framework_nodes_programme_link_trg before insert or update of programme_outcome_id, level, project_id on framework_nodes
  for each row execute function check_programme_outcome_link();

-- A project moved to another programme (or taken out of its programme) loses links to outcomes of the old one.
create or replace function projects_unlink_programme_outcomes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update framework_nodes set programme_outcome_id = null
   where project_id = new.id and programme_outcome_id is not null
     and programme_outcome_id not in (select id from programme_outcomes where programme_id = new.programme_id);
  return new;
end $$;
drop trigger if exists projects_unlink_programme_outcomes_trg on projects;
create trigger projects_unlink_programme_outcomes_trg after update of programme_id on projects
  for each row when (old.programme_id is distinct from new.programme_id)
  execute function projects_unlink_programme_outcomes();
