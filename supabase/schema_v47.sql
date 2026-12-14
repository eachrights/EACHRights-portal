-- schema_v47.sql — programmes become a real level above projects. Run once after v46.
--
--   1. A programmes table (name, lead, goal, display order).
--   2. projects.programme_id points at one programme.
--   3. Existing projects are assigned from their current programme label, or from their theme (the same matching the
--      Secretariat update used until now), so the board report groups projects exactly as before.
--   4. projects.programme (the text label from v42) is kept in step with the programme chosen, so everything that still
--      reads that label keeps working.
-- Safe to run again.

-- ---- 1. Programmes ---------------------------------------------------------------------------------------------------
create table if not exists programmes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  goal text,
  lead_id uuid references profiles(id) on delete set null,
  sort_order int not null default 100,
  created_at timestamptz not null default now()
);
create unique index if not exists programmes_name_key on programmes (lower(name));

alter table programmes enable row level security;
drop policy if exists "programmes read" on programmes;
create policy "programmes read" on programmes for select using (auth.uid() is not null);
-- Only IT and the executive director add, rename, reorder and delete programmes.
drop policy if exists "programmes write" on programmes;
create policy "programmes write" on programmes for all
  using (is_admin() or 'executive_director' = any(my_roles()))
  with check (is_admin() or 'executive_director' = any(my_roles()));
grant select, insert, update, delete on programmes to authenticated;

-- ---- 2. Projects point at a programme -------------------------------------------------------------------------------
alter table projects add column if not exists programme_id uuid references programmes(id) on delete set null;
create index if not exists projects_programme_idx on projects (programme_id);

-- ---- 3. Keep the old text label in step ------------------------------------------------------------------------------
-- A project given a programme gets its name in projects.programme; a project taken out of its programme loses it.
create or replace function projects_sync_programme() returns trigger language plpgsql as $$
begin
  if new.programme_id is not null then
    new.programme := (select name from programmes where id = new.programme_id);
  elsif tg_op = 'UPDATE' and old.programme_id is not null then
    new.programme := null;
  end if;
  return new;
end $$;
drop trigger if exists projects_sync_programme_trg on projects;
create trigger projects_sync_programme_trg before insert or update of programme_id on projects
  for each row execute function projects_sync_programme();

-- Renaming a programme renames the label on its projects.
create or replace function programmes_sync_name() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.name is distinct from old.name then
    update projects set programme = new.name where programme_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists programmes_sync_name_trg on programmes;
create trigger programmes_sync_name_trg after update of name on programmes
  for each row execute function programmes_sync_name();

-- Programme changes appear in the audit log like project changes do.
drop trigger if exists audit_programmes on programmes;
create trigger audit_programmes after insert or update or delete on programmes
  for each row execute function audit_row_change();

-- ---- 4. Starting list and assignment of existing projects --------------------------------------------------------------
-- The board's seven programmes, in the board's order.
insert into programmes (name, sort_order) values
  ('Gender Justice', 1),
  ('Education Justice', 2),
  ('Health Justice', 3),
  ('Environmental and Climate Justice', 4),
  ('Economic Justice, Business and Human Rights', 5),
  ('UPR Kenya Coordination', 6),
  ('Institutional Growth and Sustainability', 7)
on conflict do nothing;

-- Any other programme name already typed on a project becomes a programme too.
insert into programmes (name, sort_order)
select distinct trim(programme), 100 from projects
 where nullif(trim(programme), '') is not null
on conflict do nothing;

-- Assign projects: their own label first, otherwise the theme (same order and wording as the portal's theme matching).
-- A project that matches nothing stays unassigned and shows under "Other projects" until someone picks a programme.
update projects p set programme_id = x.programme_id
from (
  select pr.id as project_id, g.id as programme_id
  from projects pr
  join programmes g on lower(g.name) = lower(
    coalesce(
      nullif(trim(pr.programme), ''),
      case
        when pr.theme ~* '\yupr\y|universal periodic' then 'UPR Kenya Coordination'
        when pr.theme ~* 'health|srhr|reproductive' then 'Health Justice'
        when pr.theme ~* 'educat' then 'Education Justice'
        when pr.theme ~* 'gender|child|fgm|gbv|women' then 'Gender Justice'
        when pr.theme ~* 'climate|environment' then 'Environmental and Climate Justice'
        when pr.theme ~* 'economic|business|labour|labor' then 'Economic Justice, Business and Human Rights'
        when pr.theme ~* 'institution|organisation|organization|sustainab' then 'Institutional Growth and Sustainability'
      end
    )
  )
  where pr.programme_id is null
) x
where p.id = x.project_id;
