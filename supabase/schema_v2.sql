-- Run AFTER schema.sql. Adds leave, expenses, and tighter indicator rules.

create table leave_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references profiles(id),
  leave_type text not null check (leave_type in ('annual','sick','unpaid','other')),
  start_date date not null,
  end_date date not null,
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  approver_id uuid references profiles(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create table expense_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references profiles(id),
  project_id uuid references projects(id),
  travel_request_id uuid references travel_requests(id),
  category text not null check (category in ('transport','accommodation','meals','supplies','other')),
  amount numeric(12,2) not null check (amount > 0),
  expense_date date not null,
  description text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  approver_id uuid references profiles(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

alter table leave_requests enable row level security;
alter table expense_claims enable row level security;

create policy "leave read" on leave_requests for select using (user_id = auth.uid() or is_reviewer());
create policy "leave own insert" on leave_requests for insert with check (user_id = auth.uid() and status = 'pending');
create policy "leave reviewer decide" on leave_requests for update using (is_reviewer() and user_id <> auth.uid()) with check (is_reviewer());

create policy "expense read" on expense_claims for select using (user_id = auth.uid() or is_reviewer());
create policy "expense own insert" on expense_claims for insert with check (user_id = auth.uid() and status = 'pending');
create policy "expense reviewer decide" on expense_claims for update using (is_reviewer() and user_id <> auth.uid()) with check (is_reviewer());

-- Indicator values: staff can only submit drafts or submissions, never approve
alter table indicator_values drop constraint if exists indicator_values_status_check;
alter table indicator_values add constraint indicator_values_status_check
  check (status in ('draft','submitted','approved','rejected'));
drop policy if exists "values insert" on indicator_values;
create policy "values insert" on indicator_values for insert
  with check (entered_by = auth.uid() and status in ('draft','submitted'));

grant select, insert, update, delete on all tables in schema public to authenticated;
