-- Step: edit and delete. Run in the SQL Editor after schema_v9.sql.
-- Staff may change or withdraw their own requests while they are still pending; approved or rejected
-- records are locked. Approvers can correct or remove indicator values. IT keeps full control of
-- projects and indicators (already in place). Nothing here lets anyone approve their own request.

-- Leave, travel and expense requests: owner can edit/withdraw while pending ------------------
drop policy if exists "leave own edit" on leave_requests;
create policy "leave own edit" on leave_requests for update
  using (user_id = auth.uid() and status = 'pending') with check (user_id = auth.uid() and status = 'pending');
drop policy if exists "leave own delete" on leave_requests;
create policy "leave own delete" on leave_requests for delete using (user_id = auth.uid() and status = 'pending');

drop policy if exists "travel own edit" on travel_requests;
create policy "travel own edit" on travel_requests for update
  using (user_id = auth.uid() and status = 'pending') with check (user_id = auth.uid() and status = 'pending');
drop policy if exists "travel own delete" on travel_requests;
create policy "travel own delete" on travel_requests for delete using (user_id = auth.uid() and status = 'pending');

drop policy if exists "expense own edit" on expense_claims;
create policy "expense own edit" on expense_claims for update
  using (user_id = auth.uid() and status = 'pending') with check (user_id = auth.uid() and status = 'pending');
drop policy if exists "expense own delete" on expense_claims;
create policy "expense own delete" on expense_claims for delete using (user_id = auth.uid() and status = 'pending');

-- Attendance: owner can delete their own entries (editing already allowed) -------------------
drop policy if exists "attendance own delete" on attendance;
create policy "attendance own delete" on attendance for delete using (user_id = auth.uid());

-- Indicator values: owner edits/deletes until approved; approvers can delete any --------------
drop policy if exists "values own edit" on indicator_values;
create policy "values own edit" on indicator_values for update
  using (entered_by = auth.uid() and status in ('draft','submitted','rejected'))
  with check (entered_by = auth.uid() and status in ('draft','submitted'));
drop policy if exists "values own delete" on indicator_values;
create policy "values own delete" on indicator_values for delete
  using (entered_by = auth.uid() and status in ('draft','submitted','rejected'));
drop policy if exists "values approver delete" on indicator_values;
create policy "values approver delete" on indicator_values for delete using (can_approve_indicators());

-- Form submissions: owner can withdraw while submitted; approvers can delete any ---------------
-- (deleting an approved submission also removes the indicator value it created)
drop policy if exists "submissions delete" on form_submissions;
create policy "submissions delete" on form_submissions for delete
  using ((submitted_by = auth.uid() and status = 'submitted') or can_approve_indicators());

grant select, insert, update, delete on leave_requests, travel_requests, expense_claims, attendance, indicator_values, form_submissions to authenticated;
