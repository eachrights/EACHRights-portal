-- schema_v59: Strategic Plan commitments and their progress by year. Safe to run again.
create table if not exists plan_commitments (
  id uuid primary key default gen_random_uuid(),
  focus_area smallint not null check (focus_area between 1 and 5),
  title text not null,
  baseline numeric,
  target numeric,
  created_at timestamptz not null default now()
);
create table if not exists plan_progress (
  commitment_id uuid not null references plan_commitments(id) on delete cascade,
  year int not null,
  achieved numeric,
  evidence text not null default '',
  primary key (commitment_id, year)
);
alter table plan_commitments enable row level security;
alter table plan_progress enable row level security;
drop policy if exists "commitments read" on plan_commitments;
create policy "commitments read" on plan_commitments for select to authenticated using (true);
drop policy if exists "commitments write" on plan_commitments;
create policy "commitments write" on plan_commitments for all to authenticated using (can_edit_frameworks()) with check (can_edit_frameworks());
drop policy if exists "progress read" on plan_progress;
create policy "progress read" on plan_progress for select to authenticated using (true);
drop policy if exists "progress write" on plan_progress;
create policy "progress write" on plan_progress for all to authenticated using (can_edit_frameworks()) with check (can_edit_frameworks());
grant select, insert, update, delete on plan_commitments, plan_progress to authenticated;

-- Starting list, taken from the Progress table in the 2024 Annual Report. Added only while the table is empty.
insert into plan_commitments (focus_area, title, target)
select * from (values
  (1, 'Influence progressive standards, policies and regulatory frameworks', null::numeric),
  (1, 'Support citizen-led advocacy initiatives each year', 3),
  (1, 'Strategic public interest litigation', null),
  (2, 'Tailored capacity development, capacity reviews and follow-up evaluations', null),
  (3, 'Applied research and knowledge sharing', null),
  (4, 'Strategic partnerships', 10),
  (4, 'Networking with treaty bodies', null),
  (5, 'Internal policies, governance and resources', null),
  (5, 'Strengthen monitoring, evaluation, reporting and learning', null)
) v where not exists (select 1 from plan_commitments);
