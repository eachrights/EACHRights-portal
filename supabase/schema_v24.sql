-- Step: requisitions replace expense claims. Run once after v23.
-- An approved requisition WITH a trip still creates an approved travel request (its total includes every line).
-- An approved requisition WITHOUT a trip now records each cost line as an approved expense claim, so project
-- spending on the dashboards and Projects page still counts it. Existing expense claims are not touched.
create or replace function requisition_approved() returns trigger
language plpgsql security definer set search_path = public as $$
declare total numeric; tid uuid;
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    if new.destination is not null then
      if new.travel_request_id is null then
        select coalesce(sum(amount), 0) into total from requisition_lines where requisition_id = new.id;
        insert into travel_requests (user_id, project_id, destination, purpose, depart_date, return_date, est_cost, status, approver_id, decided_at)
        values (new.user_id, new.project_id, new.destination, new.purpose, new.depart_date, new.return_date, total, 'approved', new.approver_id, coalesce(new.decided_at, now()))
        returning id into tid;
        update requisitions set travel_request_id = tid where id = new.id;
      end if;
    else
      insert into expense_claims (user_id, project_id, category, amount, expense_date, description, status, approver_id, decided_at)
      select new.user_id, new.project_id,
             case l.kind when 'transport' then 'transport' when 'accommodation' then 'accommodation' when 'meals' then 'meals' when 'supplies' then 'supplies' else 'other' end,
             l.amount, coalesce(new.decided_at, now())::date,
             left(new.purpose || coalesce(': ' || l.description, ''), 300), 'approved', new.approver_id, coalesce(new.decided_at, now())
        from requisition_lines l where l.requisition_id = new.id and l.amount > 0;
    end if;
  end if;
  return null;
end $$;
