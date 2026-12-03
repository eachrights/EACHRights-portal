-- Run in Supabase: SQL Editor > New query
create type app_role as enum ('staff','supervisor','manager','admin');

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text,
  role app_role not null default 'staff',
  supervisor_id uuid references profiles(id)
);

create table projects (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null,
  donor text,
  start_date date,
  end_date date
);

create table project_members (
  project_id uuid references projects(id) on delete cascade,
  user_id uuid references profiles(id) on delete cascade,
  primary key (project_id, user_id)
);

create table attendance (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references profiles(id),
  project_id uuid references projects(id),
  clock_in timestamptz not null default now(),
  clock_out timestamptz,
  lat double precision,
  lng double precision,
  note text
);

create table travel_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references profiles(id),
  project_id uuid references projects(id),
  destination text not null,
  purpose text not null,
  depart_date date not null,
  return_date date not null,
  est_cost numeric(12,2),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  approver_id uuid references profiles(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create table indicators (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  unit text,
  baseline numeric,
  target numeric
);

create table indicator_values (
  id uuid primary key default gen_random_uuid(),
  indicator_id uuid not null references indicators(id) on delete cascade,
  period date not null,
  value numeric not null,
  status text not null default 'draft' check (status in ('draft','submitted','approved')),
  entered_by uuid default auth.uid() references profiles(id)
);

create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.email));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

create function is_reviewer() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('supervisor','manager','admin'));
$$;
create function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

alter table profiles enable row level security;
alter table projects enable row level security;
alter table project_members enable row level security;
alter table attendance enable row level security;
alter table travel_requests enable row level security;
alter table indicators enable row level security;
alter table indicator_values enable row level security;

create policy "profiles read" on profiles for select using (id = auth.uid() or is_reviewer());
create policy "profiles admin write" on profiles for update using (is_admin());
create policy "projects read" on projects for select using (auth.uid() is not null);
create policy "projects admin write" on projects for all using (is_admin()) with check (is_admin());
create policy "members read" on project_members for select using (user_id = auth.uid() or is_reviewer());
create policy "members admin write" on project_members for all using (is_admin()) with check (is_admin());
create policy "attendance read" on attendance for select using (user_id = auth.uid() or is_reviewer());
create policy "attendance own insert" on attendance for insert with check (user_id = auth.uid());
create policy "attendance own update" on attendance for update using (user_id = auth.uid());
create policy "travel read" on travel_requests for select using (user_id = auth.uid() or is_reviewer());
create policy "travel own insert" on travel_requests for insert with check (user_id = auth.uid() and status = 'pending');
create policy "travel reviewer decide" on travel_requests for update using (is_reviewer() and user_id <> auth.uid()) with check (is_reviewer());
create policy "indicators read" on indicators for select using (auth.uid() is not null);
create policy "indicators admin write" on indicators for all using (is_admin()) with check (is_admin());
create policy "values read" on indicator_values for select using (auth.uid() is not null);
create policy "values insert" on indicator_values for insert with check (entered_by = auth.uid());
create policy "values reviewer update" on indicator_values for update using (is_reviewer());
