-- schema_v56.sql — a programme team: managers and officers. Run once after v55.
--
-- Until now a programme had one lead (Projects > Programmes). This adds a team, like a project's team:
--   * Manager: has the same rights as the programme lead. Sees every project in the programme and can edit the programme's
--     outcomes and indicators and link the projects' results to them (v50, v51).
--   * Officer: sees every project in the programme (indicators, data, results, workplan, risks), read-only.
-- Costs, the beneficiary register and complaints still need the matching role, exactly as for a lead.
-- The lead named on the programme keeps working as before. IT, the executive director, and the programme's lead or managers
-- can change the team. Safe to run again.

create table if not exists programme_members (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references programmes(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  role text not null default 'officer' check (role in ('manager', 'officer')),
  created_at timestamptz not null default now(),
  unique (programme_id, user_id)
);
create index if not exists programme_members_user_idx on programme_members (user_id);

-- A programme lead, or a manager on the programme team. Every rule from v51 that asks "is this person the lead" now counts managers too.
create or replace function is_programme_lead(p uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from programmes where id = p and lead_id = auth.uid())
      or exists (select 1 from programme_members where programme_id = p and user_id = auth.uid() and role = 'manager');
$$;
revoke execute on function is_programme_lead(uuid) from public, anon;
grant execute on function is_programme_lead(uuid) to authenticated;

-- Anyone on the programme team (manager or officer), or its lead, sees every project in the programme.
create or replace function can_see_project(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select sees_all_projects()
      or exists (select 1 from project_members where project_id = p_id and user_id = auth.uid())
      or exists (select 1 from projects where id = p_id
                 and (manager_id = auth.uid() or assistant_id = auth.uid() or created_by = auth.uid()))
      or exists (select 1 from projects p join programmes g on g.id = p.programme_id
                 where p.id = p_id and g.lead_id = auth.uid())
      or exists (select 1 from projects p join programme_members m on m.programme_id = p.programme_id
                 where p.id = p_id and m.user_id = auth.uid());
$$;
grant execute on function can_see_project(uuid) to authenticated;

alter table programme_members enable row level security;
drop policy if exists "programme members read" on programme_members;
create policy "programme members read" on programme_members for select using (auth.uid() is not null);
drop policy if exists "programme members write" on programme_members;
create policy "programme members write" on programme_members for all
  using (is_admin() or 'executive_director' = any(my_roles()) or is_programme_lead(programme_id))
  with check (is_admin() or 'executive_director' = any(my_roles()) or is_programme_lead(programme_id));
grant select, insert, update, delete on programme_members to authenticated;

drop trigger if exists audit_programme_members on programme_members;
create trigger audit_programme_members after insert or update or delete on programme_members
  for each row execute function audit_row_change();
