-- Step: travel, expense and leave requests follow project access too. Run after schema_v17.sql.
--  * Travel and expense claims: your own, or (for roles that review costs) those linked to a project you can see.
--    Claims with no project are only visible to the person who made them and to people who see every project.
--    Finance still sees every expense claim, because it pays them.
--  * Leave: your own, or (for approvers) people who share at least one project with you.
--    IT, the executive director and role assigners see all. Attendance is unchanged: the Team and Reports tabs still list everyone.

create or replace function shares_project_with(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from project_members a join project_members b on a.project_id = b.project_id
    where a.user_id = auth.uid() and b.user_id = p_user
  ) or exists (select 1 from projects where manager_id = auth.uid() and id in (select project_id from project_members where user_id = p_user));
$$;
grant execute on function shares_project_with(uuid) to authenticated;

drop policy if exists "travel read" on travel_requests;
create policy "travel read" on travel_requests for select
  using (user_id = auth.uid() or sees_all_projects() or (can_view_costs() and project_id is not null and can_see_project(project_id)));

drop policy if exists "expense read" on expense_claims;
create policy "expense read" on expense_claims for select
  using (user_id = auth.uid() or sees_all_projects() or can_approve_expenses()
         or (can_view_costs() and project_id is not null and can_see_project(project_id)));

drop policy if exists "leave read" on leave_requests;
create policy "leave read" on leave_requests for select
  using (user_id = auth.uid() or sees_all_projects() or (can_approve_requests() and shares_project_with(user_id)));
