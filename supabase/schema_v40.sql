-- Step: project teams. A project is visible only to the people assigned to it, and every change is in the activity log.
-- Run once in the SQL Editor after schema_v39.sql. Safe to run again.
--
-- What already worked before this step (schema_v17, v20, v26):
--   * project_members holds who is assigned; can_see_project() lets in only members, the manager, the assistant and the creator
--     (plus IT and the executive director, who see every project for oversight);
--   * the projects, indicators, indicator values, framework, workplan, budget, risks and learning tables all use can_see_project();
--   * audit_log is written by database triggers; nobody can edit or delete entries from the app.
-- What this step adds:
--   1. Whoever creates or manages a project can assign its team (before, only IT and role assigners could).
--   2. Forms, form submissions, indicator period targets and evidence files no longer leak across projects.
--   3. Team changes (someone assigned or removed) go into the activity log.

-- 1. The creator and the manager of a project can assign people to it ----
drop policy if exists "members owner write" on project_members;
create policy "members owner write" on project_members for all
  using (exists (select 1 from projects p where p.id = project_id and (p.created_by = auth.uid() or p.manager_id = auth.uid())))
  with check (exists (select 1 from projects p where p.id = project_id and (p.created_by = auth.uid() or p.manager_id = auth.uid())));
grant select, insert, update, delete on project_members to authenticated;

-- 2. Close the places where project data was readable by people outside the project ----
-- Forms: a form tied to a project is visible to that project's team. Forms with no project stay open to every signed-in person.
drop policy if exists "forms read" on forms;
create policy "forms read" on forms for select
  using (auth.uid() is not null and (project_id is null or created_by = auth.uid() or can_see_project(project_id)));

-- Submissions: your own, or, if you may view data, those of projects you can see.
drop policy if exists "submissions read" on form_submissions;
create policy "submissions read" on form_submissions for select
  using (submitted_by = auth.uid() or (can_view_data() and (project_id is null or can_see_project(project_id))));

drop policy if exists "submissions decide" on form_submissions;
create policy "submissions decide" on form_submissions for update
  using (can_approve_indicators() and (project_id is null or can_see_project(project_id)))
  with check (can_approve_indicators() and (project_id is null or can_see_project(project_id)));

-- Period targets follow their indicator.
drop policy if exists "period targets read" on indicator_period_targets;
create policy "period targets read" on indicator_period_targets for select
  using (exists (select 1 from indicators i where i.id = indicator_id and can_see_project(i.project_id)));

-- Evidence files: yours, or from a project you can see. Reviewers no longer see files from every project.
drop policy if exists "evidence read" on evidence_files;
create policy "evidence read" on evidence_files for select
  using (uploaded_by = auth.uid() or (project_id is not null and can_see_project(project_id)) or (project_id is null and is_reviewer()));

-- 3. Log team changes ----
do $$
begin
  if to_regprocedure('audit_row_change()') is not null then
    drop trigger if exists audit_project_members on project_members;
    create trigger audit_project_members after insert or update or delete on project_members
      for each row execute function audit_row_change();
  end if;
end $$;
