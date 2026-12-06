-- Step: budget check on requisitions. Run once after v35 (it only needs v25, so it also works if v35 was skipped).
-- While reviewing a requisition, Finance and the executive director see the project's budget, what has already been
-- approved, what Finance has cleared and is waiting for the executive director, this requisition, and what would be
-- left. Finance can also choose which budget line the requisition is charged to, and then sees that line's figures too.
--
-- Why a function and not a plain screen query: Finance only has access to projects they belong to, and budget lines and
-- approved travel and expenses follow that rule. Finance reviews requisitions for every project, so the figures come
-- from requisition_budget_check(), which checks that the caller is Finance or the executive director and returns only
-- the figures for that one requisition's project. Nobody gains wider access to budget lines.
--
-- What counts as "approved spending" is the same as on the Dashboard: approved travel requests plus approved expense
-- claims for the project (an approved requisition creates one or the other, see schema_v24.sql).
-- Per budget line, only approved requisitions that were charged to that line are counted, because older spending was
-- never tied to a line. Amounts are compared as entered: requisitions carry no currency, so the project's currency is
-- assumed. Budget lines are replaced when a donor plan is imported again, which clears the line on any requisition that
-- pointed at the old lines.

alter table requisitions add column if not exists budget_line_id uuid references budget_lines(id) on delete set null;

-- Only Finance, on someone else's requisition, can choose a budget line. A change of project clears it. Clearing it is always allowed,
-- because deleting a budget line (a plan import does this) clears it through the foreign key.
create or replace function requisition_line_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.budget_line_id := null;
  elsif new.project_id is distinct from old.project_id then
    new.budget_line_id := null;
  elsif new.budget_line_id is not null and new.budget_line_id is distinct from old.budget_line_id
        and not (my_role() = 'finance' and old.user_id <> auth.uid()) then
    new.budget_line_id := old.budget_line_id;
  end if;
  return new;
end $$;
drop trigger if exists requisition_line_guard_trg on requisitions;
create trigger requisition_line_guard_trg before insert or update on requisitions for each row execute function requisition_line_guard();

-- Finance chooses (or clears) the budget line while the requisition is waiting for Finance.
create or replace function set_requisition_budget_line(p_id uuid, p_line uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype;
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if my_role() is distinct from 'finance' then raise exception 'Only Finance can choose the budget line.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot change your own requisition.'; end if;
  if r.status <> 'pending' then raise exception 'The budget line can only be changed while the requisition is waiting for Finance.'; end if;
  if p_line is not null and not exists (select 1 from budget_lines b where b.id = p_line and b.project_id = r.project_id) then
    raise exception 'That budget line belongs to a different project.';
  end if;
  update requisitions set budget_line_id = p_line where id = p_id;
end $$;
revoke all on function set_requisition_budget_line(uuid, uuid) from public, anon;
grant execute on function set_requisition_budget_line(uuid, uuid) to authenticated;

-- The figures for one requisition that is still open. Everything is "everyone else's", so this requisition is never counted twice.
create or replace function requisition_budget_check(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r requisitions%rowtype; proj projects%rowtype;
  this_total numeric; budget numeric; spent numeric; cleared numeric; waiting_n int; waiting_total numeric; lines jsonb;
begin
  select * into r from requisitions where id = p_id;
  if not found then raise exception 'Requisition not found.'; end if;
  if my_role() not in ('finance', 'executive_director') then raise exception 'Only Finance and the executive director can see the budget check.'; end if;
  if r.status not in ('pending', 'finance_approved') then raise exception 'This requisition has already been decided.'; end if;

  select coalesce(sum(amount), 0) into this_total from requisition_lines where requisition_id = p_id;
  if r.project_id is null then return jsonb_build_object('has_project', false, 'this_total', this_total); end if;
  select * into proj from projects where id = r.project_id;

  select coalesce(sum(x), 0) into budget from budget_lines b cross join lateral unnest(b.amounts) as x where b.project_id = r.project_id;
  select coalesce((select sum(est_cost) from travel_requests where project_id = r.project_id and status = 'approved'), 0)
       + coalesce((select sum(amount) from expense_claims where project_id = r.project_id and status = 'approved'), 0) into spent;
  select coalesce(sum(l.amount), 0) into cleared
    from requisitions q join requisition_lines l on l.requisition_id = q.id
   where q.project_id = r.project_id and q.status = 'finance_approved' and q.id <> p_id;
  select count(distinct q.id), coalesce(sum(l.amount), 0) into waiting_n, waiting_total
    from requisitions q join requisition_lines l on l.requisition_id = q.id
   where q.project_id = r.project_id and q.status = 'pending' and q.id <> p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'section', b.section, 'activity', b.activity, 'line', b.line,
      'budget', (select coalesce(sum(x), 0) from unnest(b.amounts) as x),
      'approved', coalesce((select sum(l.amount) from requisitions q join requisition_lines l on l.requisition_id = q.id where q.budget_line_id = b.id and q.status = 'approved'), 0),
      'cleared', coalesce((select sum(l.amount) from requisitions q join requisition_lines l on l.requisition_id = q.id where q.budget_line_id = b.id and q.status = 'finance_approved' and q.id <> p_id), 0)
    ) order by b.sort, b.line), '[]'::jsonb) into lines
    from budget_lines b where b.project_id = r.project_id;

  return jsonb_build_object(
    'has_project', true, 'project_code', proj.code, 'currency', proj.currency,
    'has_budget', jsonb_array_length(lines) > 0,
    'budget', budget, 'spent', spent, 'cleared', cleared, 'waiting_n', waiting_n, 'waiting_total', waiting_total,
    'this_total', this_total, 'line_id', r.budget_line_id, 'lines', lines);
end $$;
revoke all on function requisition_budget_check(uuid) from public, anon;
grant execute on function requisition_budget_check(uuid) to authenticated;
