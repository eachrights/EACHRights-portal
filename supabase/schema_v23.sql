-- Step: requisitions. One request for money that can hold travel and expense lines. Run once after v22.
-- A staff member raises a requisition (project, purpose, optional trip) with cost lines. A person who can approve
-- requests or expenses (not the requester) approves or rejects it. When a requisition with a trip is approved,
-- a matching approved travel request is created, so the Calendar and project costs keep working.

create table if not exists requisitions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references profiles(id),
  project_id uuid references projects(id),
  purpose text not null,
  destination text,
  depart_date date,
  return_date date,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  approver_id uuid references profiles(id),
  decided_at timestamptz,
  travel_request_id uuid references travel_requests(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((destination is null and depart_date is null and return_date is null)
      or (destination is not null and depart_date is not null and return_date is not null and return_date >= depart_date))
);
create table if not exists requisition_lines (
  id uuid primary key default gen_random_uuid(),
  requisition_id uuid not null references requisitions(id) on delete cascade,
  kind text not null check (kind in ('transport','accommodation','per_diem','meals','supplies','other')),
  description text,
  quantity numeric(12,2) not null default 1 check (quantity > 0),
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  amount numeric(14,2) generated always as (quantity * unit_cost) stored
);
create index if not exists requisition_lines_req_idx on requisition_lines(requisition_id);

alter table requisitions enable row level security;
alter table requisition_lines enable row level security;

drop policy if exists "requisition read" on requisitions;
create policy "requisition read" on requisitions for select
  using (user_id = auth.uid() or sees_all_projects() or can_approve_requests() or can_approve_expenses()
         or (can_view_costs() and project_id is not null and can_see_project(project_id)));
drop policy if exists "requisition own insert" on requisitions;
create policy "requisition own insert" on requisitions for insert with check (user_id = auth.uid() and status = 'pending');
drop policy if exists "requisition own edit" on requisitions;
create policy "requisition own edit" on requisitions for update
  using (user_id = auth.uid() and status = 'pending') with check (user_id = auth.uid() and status = 'pending');
drop policy if exists "requisition own delete" on requisitions;
create policy "requisition own delete" on requisitions for delete using (user_id = auth.uid() and status = 'pending');
drop policy if exists "requisition decide" on requisitions;
create policy "requisition decide" on requisitions for update
  using ((can_approve_requests() or can_approve_expenses()) and user_id <> auth.uid() and status = 'pending')
  with check (can_approve_requests() or can_approve_expenses());

drop policy if exists "requisition lines read" on requisition_lines;
create policy "requisition lines read" on requisition_lines for select
  using (exists (select 1 from requisitions r where r.id = requisition_id));
drop policy if exists "requisition lines own write" on requisition_lines;
create policy "requisition lines own write" on requisition_lines for all
  using (exists (select 1 from requisitions r where r.id = requisition_id and r.user_id = auth.uid() and r.status = 'pending'))
  with check (exists (select 1 from requisitions r where r.id = requisition_id and r.user_id = auth.uid() and r.status = 'pending'));

grant select, insert, update, delete on requisitions, requisition_lines to authenticated;

-- Create or change a requisition and all its lines in one step (runs as the caller, so the policies above apply).
create or replace function save_requisition(
  p_id uuid, p_project uuid, p_purpose text, p_destination text, p_depart date, p_return date, p_lines jsonb
) returns uuid language plpgsql as $$
declare rid uuid := p_id; dest text := nullif(trim(coalesce(p_destination, '')), '');
begin
  if coalesce(trim(p_purpose), '') = '' then raise exception 'Say what the requisition is for.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one cost line.';
  end if;
  if dest is null then p_depart := null; p_return := null;
  elsif p_depart is null or p_return is null then raise exception 'A trip needs both a departure and a return date.';
  elsif p_return < p_depart then raise exception 'The return date is before the departure date.';
  end if;

  if rid is null then
    insert into requisitions (project_id, purpose, destination, depart_date, return_date)
    values (p_project, trim(p_purpose), dest, p_depart, p_return) returning id into rid;
  else
    update requisitions set project_id = p_project, purpose = trim(p_purpose), destination = dest,
           depart_date = p_depart, return_date = p_return
     where id = rid and user_id = auth.uid() and status = 'pending';
    if not found then raise exception 'This requisition can no longer be changed.'; end if;
    delete from requisition_lines where requisition_id = rid;
  end if;

  insert into requisition_lines (requisition_id, kind, description, quantity, unit_cost)
  select rid, l.kind, nullif(trim(coalesce(l.description, '')), ''), coalesce(l.quantity, 1), l.unit_cost
    from jsonb_to_recordset(p_lines) as l(kind text, description text, quantity numeric, unit_cost numeric);
  return rid;
end $$;
grant execute on function save_requisition(uuid, uuid, text, text, date, date, jsonb) to authenticated;

-- When a requisition with a trip is approved, record the trip as an approved travel request.
create or replace function requisition_approved() returns trigger
language plpgsql security definer set search_path = public as $$
declare total numeric; tid uuid;
begin
  if new.status = 'approved' and old.status is distinct from 'approved' and new.destination is not null and new.travel_request_id is null then
    select coalesce(sum(amount), 0) into total from requisition_lines where requisition_id = new.id;
    insert into travel_requests (user_id, project_id, destination, purpose, depart_date, return_date, est_cost, status, approver_id, decided_at)
    values (new.user_id, new.project_id, new.destination, new.purpose, new.depart_date, new.return_date, total, 'approved', new.approver_id, coalesce(new.decided_at, now()))
    returning id into tid;
    update requisitions set travel_request_id = tid where id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists requisition_approved_trg on requisitions;
create trigger requisition_approved_trg after update of status on requisitions
  for each row execute function requisition_approved();
