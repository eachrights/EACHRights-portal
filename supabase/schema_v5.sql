-- Step: Projects, Forms, Data table, Approvals. Run after v4.

create or replace function can_manage_forms() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','me_officer','executive_director','it_admin'), false);
$$;
create or replace function can_view_data() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','me_officer','executive_director','it_admin'), false);
$$;
-- M&E officers need to see staff names next to the data they review
create or replace function is_reviewer() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','me_officer','executive_director','finance','it_admin'), false);
$$;

create table forms (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete set null,
  title text not null,
  description text,
  fields jsonb not null default '[]',
  status text not null default 'active' check (status in ('active','archived')),
  created_by uuid default auth.uid() references profiles(id),
  created_at timestamptz not null default now()
);

create table form_submissions (
  id uuid primary key default gen_random_uuid(),
  form_id uuid not null references forms(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  submitted_by uuid not null default auth.uid() references profiles(id),
  answers jsonb not null default '{}',
  status text not null default 'submitted' check (status in ('submitted','approved','rejected')),
  created_at timestamptz not null default now()
);
create index form_submissions_form_idx on form_submissions(form_id);

alter table forms enable row level security;
alter table form_submissions enable row level security;

create policy "forms read" on forms for select using (auth.uid() is not null);
create policy "forms write" on forms for all using (can_manage_forms()) with check (can_manage_forms());

create policy "submissions read" on form_submissions for select using (submitted_by = auth.uid() or can_view_data());
create policy "submissions insert" on form_submissions for insert with check (submitted_by = auth.uid() and status = 'submitted');
create policy "submissions decide" on form_submissions for update using (can_approve_indicators()) with check (can_approve_indicators());

grant select, insert, update, delete on forms, form_submissions to authenticated;
