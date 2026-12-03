-- Step: lets IT (and anyone who can correct attendance) see everyone's attendance and approved leave,
-- so the Team and Reports tabs are complete for them. Run in the SQL Editor after schema_v13.sql.
-- Before this, only project managers, M&E managers and the executive director could read other people's hours.
drop policy if exists "attendance correct read" on attendance;
create policy "attendance correct read" on attendance for select using (can_correct_attendance() or can_manage_attendance());

drop policy if exists "leave attendance read" on leave_requests;
create policy "leave attendance read" on leave_requests for select using (can_correct_attendance() or can_manage_attendance());
