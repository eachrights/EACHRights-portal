-- Step: results frameworks (goal > outcome > output > activity). Run after v3.

create or replace function can_edit_frameworks() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('project_manager','me_manager','executive_director','it_admin'), false);
$$;

create table framework_nodes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  parent_id uuid references framework_nodes(id) on delete cascade,
  level text not null check (level in ('goal','outcome','output','activity')),
  code text,
  title text not null,
  description text,
  created_at timestamptz not null default now(),
  constraint goal_has_no_parent check ((level = 'goal') = (parent_id is null))
);
create index framework_nodes_project_idx on framework_nodes(project_id);

alter table framework_nodes enable row level security;
create policy "framework read" on framework_nodes for select using (auth.uid() is not null);
create policy "framework write" on framework_nodes for all
  using (can_edit_frameworks()) with check (can_edit_frameworks());

grant select, insert, update, delete on framework_nodes to authenticated;
