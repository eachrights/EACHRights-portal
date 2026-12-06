-- Step: requisitions go to Finance first, then to the Executive director. Run once after v24.
-- Status flow:  pending (waiting for Finance)  ->  finance_approved (waiting for the Executive director)  ->  approved
--               either reviewer can reject at their own step (a reason is required): rejected
-- Project managers and M&E managers no longer decide requisitions. Nobody can decide their own requisition.
-- Decisions go through decide_requisition() so the order of the steps is enforced by the database, not just the screen.

alter table requisitions drop constraint if exists requisitions_status_check;
alter table requisitions add constraint requisitions_status_check
  check (status in ('pending','finance_approved','approved','rejected'));

alter table requisitions add column if not exists finance_id uuid references profiles(id);
alter table requisitions add column if not exists finance_decided_at timestamptz;
alter table requisitions add column if not exists finance_note text;
alter table requisitions add column if not exists decision_note text;          -- executive director's note, or the reason for a rejection
alter table requisitions add column if not exists rejected_stage text check (rejected_stage in ('finance','executive_director'));

-- Who may read requisitions: the requester, finance, the executive director, IT and anyone who sees all projects,
-- plus managers who can see costs for projects they belong to. Project and M&E managers keep read access for their projects only.
drop policy if exists "requisition read" on requisitions;
create policy "requisition read" on requisitions for select
  using (user_id = auth.uid()
         or my_role() in ('finance','executive_director')
         or sees_all_projects()
         or (can_view_costs() and project_id is not null and can_see_project(project_id)));

-- The old direct-update approval rule is replaced by decide_requisition() below.
drop policy if exists "requisition decide" on requisitions;

-- One function for every decision. Runs with the rights of its owner but checks who is calling.
-- p_action: 'finance_approve' | 'approve' | 'reject'
create or replace function decide_requisition(p_id uuid, p_action text, p_note text default null)
returns text language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype; me text := my_role(); note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot decide your own requisition.'; end if;

  if p_action = 'finance_approve' then
    if me <> 'finance' then raise exception 'Only Finance can review a requisition first.'; end if;
    if r.status <> 'pending' then raise exception 'This requisition is not waiting for Finance.'; end if;
    update requisitions set status = 'finance_approved', finance_id = auth.uid(), finance_decided_at = now(), finance_note = note
     where id = p_id;
    return 'finance_approved';

  elsif p_action = 'approve' then
    if me <> 'executive_director' then raise exception 'Only the executive director can give final approval.'; end if;
    if r.status <> 'finance_approved' then raise exception 'Finance has not cleared this requisition yet.'; end if;
    update requisitions set status = 'approved', approver_id = auth.uid(), decided_at = now(), decision_note = note
     where id = p_id;
    return 'approved';

  elsif p_action = 'reject' then
    if note is null then raise exception 'Give a reason for rejecting.'; end if;
    if me = 'finance' and r.status = 'pending' then
      update requisitions set status = 'rejected', rejected_stage = 'finance', finance_id = auth.uid(),
             finance_decided_at = now(), finance_note = note, decision_note = note where id = p_id;
    elsif me = 'executive_director' and r.status = 'finance_approved' then
      update requisitions set status = 'rejected', rejected_stage = 'executive_director', approver_id = auth.uid(),
             decided_at = now(), decision_note = note where id = p_id;
    else
      raise exception 'You cannot reject this requisition at its current step.';
    end if;
    return 'rejected';
  end if;
  raise exception 'Unknown action.';
end $$;
revoke all on function decide_requisition(uuid, text, text) from public;
grant execute on function decide_requisition(uuid, text, text) to authenticated;
