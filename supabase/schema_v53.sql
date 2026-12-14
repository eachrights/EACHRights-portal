-- schema_v53.sql — editable roles and permissions, step 1. Run once after v52. Safe to run again.
--
-- Until now, what each role may do was written into about thirty SQL functions and into src/roles.js. This step moves it into a table,
-- `role_permissions` (one row per role and permission that role holds), so IT and the executive director can change it from the Admin page
-- (Admin > Roles and permissions) without a code release. The starting content is exactly today's rules, so NOTHING CHANGES until someone edits it.
--
--   1. Tables `permissions` (the list of things a role can be allowed to do) and `role_permissions` (who holds what), seeded once from today's rules.
--   2. has_permission('key'): true when any of the signed-in person's roles holds that permission.
--   3. set_role_permission(role, permission, granted): the only way the app changes the table. Needs the manageRoles permission, is recorded in the audit log,
--      and refuses edits that could lock the organisation out (see the function).
--   4. The SQL helper functions (can_approve_requests() and the others) now ask has_permission() instead of listing role names.
--   5. The Finance and executive-director steps of a requisition (decide_requisition and the functions around it), who may read requisitions,
--      and who may read the audit log now follow the same table.
--
-- Not moved yet, and still fixed in code (see CHANGES.md): who may create or delete projects, who may grant the IT admin role, the stamps and report
-- sign-off role lists (they have their own settings), and who is notified about requisitions and appraisals.
-- Needs schema_v39 (my_roles) and schema_v52. Redeploy invite-staff and manage-staff after running this (they read the table too).

do $$
begin
  if to_regprocedure('public.my_roles()') is null then
    raise exception 'Run schema_v39.sql first (it creates my_roles()).';
  end if;
  if to_regprocedure('public.audit_row_change()') is null then
    raise exception 'Run schema_v26.sql first (it creates the audit log).';
  end if;
end $$;

-- 1. Tables ---------------------------------------------------------------------------------------------------------------------
-- [[tables]]
create table if not exists permissions (
  key text primary key,
  label text not null,
  area text not null,
  sort integer not null default 0
);

create table if not exists role_permissions (
  role text not null,
  permission text not null references permissions(key) on delete cascade,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  id text generated always as (role || ':' || permission) stored,   -- the audit log names a row by its id
  primary key (role, permission)
);
-- Phase 2 (creating new roles) replaces this fixed list with a roles table.
alter table role_permissions drop constraint if exists role_permissions_role_check;
alter table role_permissions add constraint role_permissions_role_check check (role in ('project_manager','programme_manager','project_officer','communications','executive_director','me_officer','me_manager','it_admin','finance'));
-- [[/tables]]

-- Everyone signed in may read both tables (the screens load them at sign-in). Nobody writes them directly: changes go through
-- set_role_permission() below, so the rules and the audit log cannot be bypassed.
alter table permissions enable row level security;
alter table role_permissions enable row level security;
drop policy if exists "permissions read" on permissions;
create policy "permissions read" on permissions for select to authenticated using (true);
drop policy if exists "role permissions read" on role_permissions;
create policy "role permissions read" on role_permissions for select to authenticated using (true);
grant select on permissions, role_permissions to authenticated;

-- 2. The list of permissions, and today's rules as the starting content ----------------------------------------------------------
-- The list is refreshed on every run (labels can improve); the grants are seeded ONLY when the table is empty, so running this file again
-- never puts back a permission that someone has switched off.
-- [[seed]]
insert into permissions (key, label, area, sort) values
  ('approveRequests', 'Approve leave requests', 'Approvals and sign-off', 10),
  ('reviewRequisitions', 'Review requisitions first (Finance section)', 'Approvals and sign-off', 20),
  ('approveRequisitions', 'Give final approval to requisitions (after Finance)', 'Approvals and sign-off', 30),
  ('approveExpenses', 'Approve expense claims (older Expenses records)', 'Approvals and sign-off', 40),
  ('approveIndicators', 'Approve, return or reject indicator values and form submissions', 'Approvals and sign-off', 50),
  ('lockPeriods', 'Sign off and lock a reporting period', 'Approvals and sign-off', 60),
  ('unlockPeriods', 'Unlock a locked reporting period (with a reason)', 'Approvals and sign-off', 70),
  ('signoffFrameworks', 'Sign off framework versions (not your own changes)', 'Approvals and sign-off', 80),
  ('decideAdaptive', 'Agree adaptive-management decisions', 'Approvals and sign-off', 90),
  ('viewFinance', 'See the Finance section (requisitions to approve, requisition history)', 'Finance', 100),
  ('viewCosts', 'View project costs', 'Finance', 110),
  ('recordSpend', 'Record spending against budget lines', 'Finance', 120),
  ('editFrameworks', 'Edit frameworks (impact > outcome > output > activity > input)', 'Projects, frameworks and data', 130),
  ('manageForms', 'Create and manage forms', 'Projects, frameworks and data', 140),
  ('viewData', 'View the full data table', 'Projects, frameworks and data', 150),
  ('admin', 'Admin: set up projects and indicators', 'Projects, frameworks and data', 160),
  ('leadProgramme', 'Offered first when a programme lead is chosen', 'Projects, frameworks and data', 170),
  ('useRegister', 'Use the beneficiary and case register (personal data; only for the projects you belong to)', 'Beneficiaries, complaints and risks', 180),
  ('seeAllRegister', 'See beneficiaries in every project', 'Beneficiaries, complaints and risks', 190),
  ('mergeRegister', 'Merge duplicate people in the register', 'Beneficiaries, complaints and risks', 200),
  ('eraseRegister', 'Erase a person''s identifying details on request', 'Beneficiaries, complaints and risks', 210),
  ('viewCfm', 'Handle complaints and feedback for your projects (everyone can log one)', 'Beneficiaries, complaints and risks', 220),
  ('viewConfidentialCfm', 'Open every confidential complaint', 'Beneficiaries, complaints and risks', 230),
  ('assignCfm', 'Assign complaints to a colleague', 'Beneficiaries, complaints and risks', 240),
  ('manageRisks', 'Log and review risks, lessons learned and decisions for your projects (a risk''s owner can always update it)', 'Beneficiaries, complaints and risks', 250),
  ('viewAllHours', 'View all staff hours', 'Staff, attendance and appraisals', 260),
  ('correctAttendance', 'Correct attendance entries', 'Staff, attendance and appraisals', 270),
  ('manageAttendance', 'Attendance settings, QR poster and scanner import', 'Staff, attendance and appraisals', 280),
  ('manageAppraisals', 'Run staff appraisals: open cycles, see all, endorse ratings', 'Staff, attendance and appraisals', 290),
  ('manageStamps', 'Add and retire the official stamps used when signing', 'Staff, attendance and appraisals', 300),
  ('assignRoles', 'Invite staff and assign roles (only IT can grant the IT admin role)', 'Access and administration', 310),
  ('manageRoles', 'Edit what each role can do (this table; IT and the executive director always keep it)', 'Access and administration', 320),
  ('viewAudit', 'View the audit log', 'Access and administration', 330)
on conflict (key) do update set label = excluded.label, area = excluded.area, sort = excluded.sort;

do $$
begin
  if not exists (select 1 from role_permissions) then
    insert into role_permissions (role, permission) values
      ('project_manager', 'approveRequests'),
      ('me_manager', 'approveRequests'),
      ('executive_director', 'approveRequests'),
      ('finance', 'approveExpenses'),
      ('executive_director', 'approveExpenses'),
      ('finance', 'reviewRequisitions'),
      ('executive_director', 'approveRequisitions'),
      ('finance', 'viewFinance'),
      ('executive_director', 'viewFinance'),
      ('project_manager', 'approveIndicators'),
      ('me_manager', 'approveIndicators'),
      ('executive_director', 'approveIndicators'),
      ('project_manager', 'viewAllHours'),
      ('me_manager', 'viewAllHours'),
      ('executive_director', 'viewAllHours'),
      ('project_manager', 'viewCosts'),
      ('me_manager', 'viewCosts'),
      ('executive_director', 'viewCosts'),
      ('finance', 'viewCosts'),
      ('project_manager', 'editFrameworks'),
      ('me_manager', 'editFrameworks'),
      ('executive_director', 'editFrameworks'),
      ('it_admin', 'editFrameworks'),
      ('finance', 'recordSpend'),
      ('executive_director', 'recordSpend'),
      ('project_manager', 'recordSpend'),
      ('executive_director', 'manageAppraisals'),
      ('executive_director', 'manageStamps'),
      ('it_admin', 'manageStamps'),
      ('me_manager', 'signoffFrameworks'),
      ('executive_director', 'signoffFrameworks'),
      ('project_manager', 'manageForms'),
      ('me_manager', 'manageForms'),
      ('me_officer', 'manageForms'),
      ('executive_director', 'manageForms'),
      ('it_admin', 'manageForms'),
      ('project_manager', 'viewData'),
      ('me_manager', 'viewData'),
      ('me_officer', 'viewData'),
      ('executive_director', 'viewData'),
      ('it_admin', 'viewData'),
      ('it_admin', 'viewAudit'),
      ('executive_director', 'viewAudit'),
      ('me_manager', 'viewAudit'),
      ('it_admin', 'admin'),
      ('it_admin', 'assignRoles'),
      ('executive_director', 'assignRoles'),
      ('project_manager', 'correctAttendance'),
      ('me_manager', 'correctAttendance'),
      ('executive_director', 'correctAttendance'),
      ('it_admin', 'correctAttendance'),
      ('executive_director', 'manageAttendance'),
      ('it_admin', 'manageAttendance'),
      ('me_manager', 'lockPeriods'),
      ('executive_director', 'lockPeriods'),
      ('executive_director', 'unlockPeriods'),
      ('it_admin', 'unlockPeriods'),
      ('project_officer', 'useRegister'),
      ('project_manager', 'useRegister'),
      ('me_manager', 'useRegister'),
      ('me_officer', 'useRegister'),
      ('executive_director', 'useRegister'),
      ('me_manager', 'seeAllRegister'),
      ('me_officer', 'seeAllRegister'),
      ('executive_director', 'seeAllRegister'),
      ('project_manager', 'mergeRegister'),
      ('me_manager', 'mergeRegister'),
      ('me_officer', 'mergeRegister'),
      ('executive_director', 'mergeRegister'),
      ('me_manager', 'eraseRegister'),
      ('executive_director', 'eraseRegister'),
      ('project_officer', 'viewCfm'),
      ('project_manager', 'viewCfm'),
      ('me_officer', 'viewCfm'),
      ('me_manager', 'viewCfm'),
      ('executive_director', 'viewCfm'),
      ('me_manager', 'viewConfidentialCfm'),
      ('executive_director', 'viewConfidentialCfm'),
      ('project_manager', 'assignCfm'),
      ('me_manager', 'assignCfm'),
      ('executive_director', 'assignCfm'),
      ('project_officer', 'manageRisks'),
      ('project_manager', 'manageRisks'),
      ('me_officer', 'manageRisks'),
      ('me_manager', 'manageRisks'),
      ('executive_director', 'manageRisks'),
      ('project_manager', 'decideAdaptive'),
      ('me_manager', 'decideAdaptive'),
      ('executive_director', 'decideAdaptive'),
      ('programme_manager', 'leadProgramme'),
      ('it_admin', 'manageRoles'),
      ('executive_director', 'manageRoles');
  end if;
end $$;
-- [[/seed]]

-- Changes to the table appear in the audit log ("Role permissions").
drop trigger if exists audit_role_permissions on role_permissions;
create trigger audit_role_permissions after insert or update or delete on role_permissions
  for each row execute function audit_row_change();

-- 3. has_permission and the only way to change the table ------------------------------------------------------------------------
-- [[functions]]
create or replace function has_permission(p text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from role_permissions rp where rp.permission = p and rp.role = any(my_roles()));
$$;
revoke all on function has_permission(text) from public, anon;
grant execute on function has_permission(text) to authenticated;

create or replace function set_role_permission(p_role text, p_permission text, p_granted boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me text[] := my_roles();
begin
  if not has_permission('manageRoles') then raise exception 'You are not allowed to change what roles can do.'; end if;
  if p_role is null or p_role <> all (array['project_manager','programme_manager','project_officer','communications','executive_director','me_officer','me_manager','it_admin','finance']::text[]) then raise exception 'Unknown role.'; end if;
  if not exists (select 1 from permissions where key = p_permission) then raise exception 'Unknown permission.'; end if;
  if p_granted is null then raise exception 'Say whether to grant or remove the permission.'; end if;
  -- Only IT may change what the IT admin role can do (the same rule as granting the IT admin role itself).
  if p_role = 'it_admin' and not ('it_admin' = any(me)) then raise exception 'Only IT can change what the IT admin role can do.'; end if;
  -- Nobody can lock the organisation out: IT and the executive director always keep the two permissions that open the Admin page and this table.
  if not p_granted and p_role in ('it_admin', 'executive_director') and p_permission in ('manageRoles', 'assignRoles') then
    raise exception 'IT and the executive director always keep this permission, so that nobody can be locked out.';
  end if;
  if p_granted then
    insert into role_permissions (role, permission, granted_by) values (p_role, p_permission, auth.uid()) on conflict do nothing;
  else
    delete from role_permissions where role = p_role and permission = p_permission;
  end if;
end $$;
revoke all on function set_role_permission(text, text, boolean) from public, anon;
grant execute on function set_role_permission(text, text, boolean) to authenticated;

-- 4. The SQL helper functions now read the table ---------------------------------------------------------------------------------
create or replace function can_approve_requests() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('approveRequests');
$$;
create or replace function can_approve_expenses() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('approveExpenses');
$$;
create or replace function can_approve_indicators() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('approveIndicators');
$$;
create or replace function can_view_hours() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('viewAllHours');
$$;
create or replace function can_view_costs() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('viewCosts');
$$;
create or replace function can_edit_frameworks() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('editFrameworks');
$$;
create or replace function can_record_spend() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('recordSpend');
$$;
create or replace function can_manage_appraisals() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('manageAppraisals');
$$;
create or replace function can_manage_stamps() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('manageStamps');
$$;
create or replace function can_signoff_frameworks() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('signoffFrameworks');
$$;
create or replace function can_manage_forms() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('manageForms');
$$;
create or replace function can_view_data() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('viewData');
$$;
create or replace function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('admin');
$$;
create or replace function can_correct_attendance() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('correctAttendance');
$$;
create or replace function can_manage_attendance() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('manageAttendance');
$$;
create or replace function can_lock_periods() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('lockPeriods');
$$;
create or replace function can_unlock_periods() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('unlockPeriods');
$$;
create or replace function can_use_register() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('useRegister');
$$;
create or replace function sees_all_register() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('seeAllRegister');
$$;
create or replace function can_merge_register() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('mergeRegister');
$$;
create or replace function can_erase_register() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('eraseRegister');
$$;
create or replace function can_view_cfm() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('viewCfm');
$$;
create or replace function can_view_confidential_cfm() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('viewConfidentialCfm');
$$;
create or replace function can_assign_cfm() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('assignCfm');
$$;
create or replace function can_manage_risks() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('manageRisks');
$$;
create or replace function can_decide_adaptive() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('decideAdaptive');
$$;
create or replace function can_manage_roles() returns boolean language sql stable security definer set search_path = public as $$
  select has_permission('manageRoles');
$$;
-- Invite staff and assign roles: the role rule OR the per-person switch (profiles.can_assign_roles, schema_v17).
create or replace function can_assign_roles() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(has_permission('assignRoles') or (select p.can_assign_roles from profiles p where p.id = auth.uid()), false);
$$;
-- [[/functions]]

-- 5. The Finance and executive-director steps of a requisition ----------------------------------------------------------------
-- "Review first" is the reviewRequisitions permission (Finance today); "give final approval" is approveRequisitions (the executive director today).
-- The order of the steps, the rule that nobody decides their own requisition and the other checks are unchanged. The messages no longer say
-- "Only Finance" or "Only the executive director", because the roles holding the permissions can now change.

create or replace function decide_requisition(p_id uuid, p_action text, p_note text default null)
returns text language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype; note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot decide your own requisition.'; end if;

  if p_action = 'finance_approve' then
    if not has_permission('reviewRequisitions') then raise exception 'Your role is not allowed to review a requisition first (the Finance step).'; end if;
    if r.status <> 'pending' then raise exception 'This requisition is not waiting for Finance.'; end if;
    update requisitions set status = 'finance_approved', finance_id = auth.uid(), finance_decided_at = now(), finance_note = note
     where id = p_id;
    return 'finance_approved';

  elsif p_action = 'approve' then
    if not has_permission('approveRequisitions') then raise exception 'Your role is not allowed to give final approval.'; end if;
    if r.status <> 'finance_approved' then raise exception 'Finance has not cleared this requisition yet.'; end if;
    update requisitions set status = 'approved', approver_id = auth.uid(), decided_at = now(), decision_note = note
     where id = p_id;
    return 'approved';

  elsif p_action = 'reject' then
    if note is null then raise exception 'Give a reason for rejecting.'; end if;
    if has_permission('reviewRequisitions') and r.status = 'pending' then
      update requisitions set status = 'rejected', rejected_stage = 'finance', finance_id = auth.uid(),
             finance_decided_at = now(), finance_note = note, decision_note = note where id = p_id;
    elsif has_permission('approveRequisitions') and r.status = 'finance_approved' then
      update requisitions set status = 'rejected', rejected_stage = 'executive_director', approver_id = auth.uid(),
             decided_at = now(), decision_note = note where id = p_id;
    else
      raise exception 'You cannot reject this requisition at its current step.';
    end if;
    return 'rejected';
  end if;
  raise exception 'Unknown action.';
end $$;

create or replace function requisition_line_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.budget_line_id := null;
  elsif new.project_id is distinct from old.project_id then
    new.budget_line_id := null;
  elsif new.budget_line_id is not null and new.budget_line_id is distinct from old.budget_line_id
        and not (has_permission('reviewRequisitions') and old.user_id <> auth.uid()) then
    new.budget_line_id := old.budget_line_id;
  end if;
  return new;
end $$;

create or replace function set_requisition_budget_line(p_id uuid, p_line uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype;
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if not has_permission('reviewRequisitions') then raise exception 'Your role is not allowed to choose the budget line.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot change your own requisition.'; end if;
  if r.status <> 'pending' then raise exception 'The budget line can only be changed while the requisition is waiting for Finance.'; end if;
  if p_line is not null and not exists (select 1 from budget_lines b where b.id = p_line and b.project_id = r.project_id) then
    raise exception 'That budget line belongs to a different project.';
  end if;
  update requisitions set budget_line_id = p_line where id = p_id;
end $$;

create or replace function set_requisition_rate(p_id uuid, p_rate numeric) returns void
language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype; pcur text;
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if not has_permission('reviewRequisitions') then raise exception 'Your role is not allowed to change the exchange rate.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot change your own requisition.'; end if;
  if r.status <> 'pending' then raise exception 'The rate can only be changed while the requisition is waiting for Finance.'; end if;
  pcur := upper(nullif(trim(coalesce(project_currency(r.project_id), '')), ''));
  if pcur is null or r.currency is null or upper(r.currency) = pcur then raise exception 'This requisition is in the project''s currency, so it has no exchange rate.'; end if;
  if p_rate is null or p_rate <= 0 then raise exception 'The exchange rate must be more than zero.'; end if;
  update requisitions set exchange_rate = p_rate where id = p_id;
end $$;

create or replace function set_requisition_voucher(
  p_id uuid, p_payee text, p_code text, p_cheque_no text, p_cheque_date date, p_account_no text, p_sig1 text, p_sig2 text
) returns void language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype;
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if not has_permission('reviewRequisitions') then raise exception 'Your role is not allowed to fill in the voucher.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot change your own requisition.'; end if;
  if r.status not in ('pending', 'finance_approved') then raise exception 'The voucher can only be filled in before the requisition is decided.'; end if;
  update requisitions
     set payee = nullif(trim(coalesce(p_payee, '')), ''), voucher_code = nullif(trim(coalesce(p_code, '')), ''),
         cheque_no = nullif(trim(coalesce(p_cheque_no, '')), ''), cheque_date = p_cheque_date,
         account_no = nullif(trim(coalesce(p_account_no, '')), ''),
         signatory_1 = nullif(trim(coalesce(p_sig1, '')), ''), signatory_2 = nullif(trim(coalesce(p_sig2, '')), '')
   where id = p_id;
end $$;

create or replace function requisition_budget_check(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r requisitions%rowtype; proj projects%rowtype;
  orig_total numeric; this_total numeric; budget numeric; spent numeric; cleared numeric; waiting_n int; waiting_total numeric; lines jsonb;
  rate_missing boolean;
begin
  select * into r from requisitions where id = p_id;
  if not found then raise exception 'Requisition not found.'; end if;
  if not has_permission('viewFinance') then raise exception 'Your role is not allowed to see the budget check.'; end if;
  if r.status not in ('pending', 'finance_approved') then raise exception 'This requisition has already been decided.'; end if;

  select coalesce(sum(amount), 0) into orig_total from requisition_lines where requisition_id = p_id;
  this_total := round(orig_total * coalesce(r.exchange_rate, 1), 2);
  if r.project_id is null then return jsonb_build_object('has_project', false, 'this_total', orig_total, 'original_currency', r.currency); end if;
  select * into proj from projects where id = r.project_id;
  rate_missing := r.currency is not null and upper(r.currency) <> upper(proj.currency) and r.exchange_rate is null;

  select coalesce(sum(x), 0) into budget from budget_lines b cross join lateral unnest(b.amounts) as x where b.project_id = r.project_id;
  select coalesce((select sum(est_cost) from travel_requests where project_id = r.project_id and status = 'approved'), 0)
       + coalesce((select sum(amount) from expense_claims where project_id = r.project_id and status = 'approved'), 0) into spent;
  select coalesce(sum(l.amount * coalesce(q.exchange_rate, 1)), 0) into cleared
    from requisitions q join requisition_lines l on l.requisition_id = q.id
   where q.project_id = r.project_id and q.status = 'finance_approved' and q.id <> p_id;
  select count(distinct q.id), coalesce(sum(l.amount * coalesce(q.exchange_rate, 1)), 0) into waiting_n, waiting_total
    from requisitions q join requisition_lines l on l.requisition_id = q.id
   where q.project_id = r.project_id and q.status = 'pending' and q.id <> p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'section', b.section, 'activity', b.activity, 'line', b.line,
      'budget', (select coalesce(sum(x), 0) from unnest(b.amounts) as x),
      'approved', coalesce((select sum(l.amount * coalesce(q.exchange_rate, 1)) from requisitions q join requisition_lines l on l.requisition_id = q.id where q.budget_line_id = b.id and q.status = 'approved'), 0),
      'cleared', coalesce((select sum(l.amount * coalesce(q.exchange_rate, 1)) from requisitions q join requisition_lines l on l.requisition_id = q.id where q.budget_line_id = b.id and q.status = 'finance_approved' and q.id <> p_id), 0)
    ) order by b.sort, b.line), '[]'::jsonb) into lines
    from budget_lines b where b.project_id = r.project_id;

  return jsonb_build_object(
    'has_project', true, 'project_code', proj.code, 'currency', proj.currency,
    'has_budget', jsonb_array_length(lines) > 0,
    'budget', budget, 'spent', spent, 'cleared', cleared, 'waiting_n', waiting_n, 'waiting_total', waiting_total,
    'this_total', this_total, 'original_total', orig_total, 'original_currency', r.currency, 'rate', r.exchange_rate,
    'rate_missing', rate_missing, 'line_id', r.budget_line_id, 'lines', lines);
end $$;
revoke all on function requisition_budget_check(uuid) from public, anon;
grant execute on function requisition_budget_check(uuid) to authenticated;

-- Who may read requisitions (schema_v41's rule, with the role names replaced by the two step permissions).
drop policy if exists "requisition read" on requisitions;
create policy "requisition read" on requisitions for select
  using (user_id = auth.uid()
         or has_permission('approveRequisitions')
         or (has_permission('reviewRequisitions')
             and (status = 'pending' or finance_id = auth.uid() or (project_id is not null and can_see_project(project_id))))
         or (can_view_costs() and project_id is not null and can_see_project(project_id)));

-- 6. Who may read the audit log ------------------------------------------------------------------------------------------------
-- (A project's manager and creator still read the entries of their own projects through the separate policy from schema_v41.)
drop policy if exists "audit read" on audit_log;
create policy "audit read" on audit_log for select using (has_permission('viewAudit'));
