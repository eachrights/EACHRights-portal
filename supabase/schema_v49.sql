-- schema_v49.sql — programme indicators that add up (or average) project indicators. Run once after v48.
--
--   1. programme_indicators: an indicator defined once for a programme, with a unit, how it is combined, and an optional target.
--   2. indicators.programme_indicator_id: a project indicator says which programme indicator it feeds.
--   3. Guards: a project indicator can only feed a programme indicator of its own programme, and only when the units match.
--      A programme indicator's unit cannot be changed while indicators with another unit feed it.
--      Moving a project to another programme drops the links that no longer apply.
-- The programme figure is worked out when it is shown, from approved project values, so it is never out of date.
-- Safe to run again.

-- ---- 1. Programme indicators -----------------------------------------------------------------------------------------
create table if not exists programme_indicators (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references programmes(id) on delete cascade,
  programme_outcome_id uuid references programme_outcomes(id) on delete set null,
  code text,
  name text not null check (length(trim(name)) > 0),
  unit text not null check (length(trim(unit)) > 0),
  rollup text not null default 'sum' check (rollup in ('sum', 'average')),
  target numeric,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists programme_indicators_programme_idx on programme_indicators (programme_id);

alter table programme_indicators enable row level security;
drop policy if exists "programme indicators read" on programme_indicators;
create policy "programme indicators read" on programme_indicators for select using (auth.uid() is not null);
drop policy if exists "programme indicators write" on programme_indicators;
create policy "programme indicators write" on programme_indicators for all
  using (can_edit_frameworks()) with check (can_edit_frameworks());
grant select, insert, update, delete on programme_indicators to authenticated;

drop trigger if exists audit_programme_indicators on programme_indicators;
create trigger audit_programme_indicators after insert or update or delete on programme_indicators
  for each row execute function audit_row_change();

-- ---- 2. The link from a project indicator ---------------------------------------------------------------------------
-- Deleting a programme indicator leaves the project indicators in place, just unlinked.
alter table indicators
  add column if not exists programme_indicator_id uuid references programme_indicators(id) on delete set null;
create index if not exists indicators_programme_indicator_idx on indicators (programme_indicator_id);

-- ---- 3. Guards -------------------------------------------------------------------------------------------------------
create or replace function check_programme_indicator_link() returns trigger
language plpgsql security definer set search_path = public as $$
declare pi_programme uuid; pi_unit text; project_programme uuid;
begin
  if new.programme_indicator_id is null then return new; end if;
  select programme_id, unit into pi_programme, pi_unit from programme_indicators where id = new.programme_indicator_id;
  select programme_id into project_programme from projects where id = new.project_id;
  if pi_programme is distinct from project_programme then
    raise exception 'That programme indicator belongs to a different programme than this project.';
  end if;
  if lower(trim(coalesce(new.unit, ''))) <> lower(trim(coalesce(pi_unit, ''))) then
    raise exception 'The units must match. This indicator is measured in "%" but the programme indicator in "%".', coalesce(new.unit, ''), pi_unit;
  end if;
  return new;
end $$;
drop trigger if exists indicators_programme_link_trg on indicators;
create trigger indicators_programme_link_trg before insert or update of programme_indicator_id, project_id, unit on indicators
  for each row execute function check_programme_indicator_link();

create or replace function check_programme_indicator() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.programme_outcome_id is not null
     and (select programme_id from programme_outcomes where id = new.programme_outcome_id) is distinct from new.programme_id then
    raise exception 'That outcome belongs to a different programme.';
  end if;
  if tg_op = 'UPDATE' and lower(trim(new.unit)) <> lower(trim(old.unit))
     and exists (select 1 from indicators where programme_indicator_id = new.id and lower(trim(coalesce(unit, ''))) <> lower(trim(new.unit))) then
    raise exception 'Project indicators measured in another unit still feed this indicator. Unlink them first, or keep the unit.';
  end if;
  return new;
end $$;
drop trigger if exists programme_indicators_check_trg on programme_indicators;
create trigger programme_indicators_check_trg before insert or update on programme_indicators
  for each row execute function check_programme_indicator();

-- A project moved to another programme (or taken out of its programme) loses links to indicators of the old one.
create or replace function projects_unlink_programme_indicators() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update indicators set programme_indicator_id = null
   where project_id = new.id and programme_indicator_id is not null
     and programme_indicator_id not in (select id from programme_indicators where programme_id = new.programme_id);
  return new;
end $$;
drop trigger if exists projects_unlink_programme_indicators_trg on projects;
create trigger projects_unlink_programme_indicators_trg after update of programme_id on projects
  for each row when (old.programme_id is distinct from new.programme_id)
  execute function projects_unlink_programme_indicators();
