-- schema_v50.sql — a programme lead can see every project in their programme. Run once after v49.
--
-- Until now a person saw a project only if they were on its team (manager, assistant, creator or member), or held a role that
-- sees every project. The lead named on a programme (Projects, Programmes) now sees all the projects in that programme, with
-- the same access as a member of each project's team:
--   * Everything the portal shows a project's team is shown to the lead: indicators and data, results, workplan, milestones, risks.
--   * Rules that also ask for a role still apply. Costs need a role that can see costs. The beneficiary register and complaints
--     need the register or complaints roles, and confidential cases stay restricted as before.
--   * Seeing is not editing. Editing still needs the same roles as before.
-- Change or remove the lead on the programme and the access goes with it. Safe to run again.

create index if not exists programmes_lead_idx on programmes (lead_id);

create or replace function can_see_project(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select sees_all_projects()
      or exists (select 1 from project_members where project_id = p_id and user_id = auth.uid())
      or exists (select 1 from projects where id = p_id
                 and (manager_id = auth.uid() or assistant_id = auth.uid() or created_by = auth.uid()))
      or exists (select 1 from projects p join programmes g on g.id = p.programme_id
                 where p.id = p_id and g.lead_id = auth.uid());
$$;
grant execute on function can_see_project(uuid) to authenticated;
