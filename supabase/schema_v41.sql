-- Step: tighten the remaining access gaps. Run once in the SQL Editor after schema_v40.sql. Safe to run again.
--
-- Decisions
--   1. IT and the executive director keep seeing every project. They assign teams and approve work, so they need the whole
--      picture. Nothing changes here; every change they make is in the audit log.
--   2. Requisitions: IT no longer sees every requisition (money data it does not need). The executive director still sees all.
--      Finance sees requisitions waiting for finance, ones it has already handled, and those of projects it can see.
--   3. Audit log: a project's manager and creator can read the log entries of their own project (new column audit_log.project_id).
--   4. Team management by the project manager, and a "request access" message for people who can see no project.

-- Prerequisites: this file uses my_roles() (schema_v39.sql, which needs schema_v38.sql).
do $$
begin
  if to_regprocedure('my_roles()') is null or to_regprocedure('password_change_pending()') is null then
    raise exception 'Run schema_v38.sql and then schema_v39.sql first, then run this file again.';
  end if;
end $$;

-- 0. Project managers need the staff list to pick team members ----
create or replace function manages_any_project() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from projects where manager_id = auth.uid() or created_by = auth.uid());
$$;
grant execute on function manages_any_project() to authenticated;

drop policy if exists "profiles read" on profiles;
create policy "profiles read" on profiles for select
  using (id = auth.uid() or is_reviewer() or can_assign_roles() or can_create_projects() or manages_any_project());

-- 1. Requisitions ----
drop policy if exists "requisition read" on requisitions;
create policy "requisition read" on requisitions for select
  using (user_id = auth.uid()
         or 'executive_director' = any(my_roles())
         or ('finance' = any(my_roles())
             and (status = 'pending' or finance_id = auth.uid() or (project_id is not null and can_see_project(project_id))))
         or (can_view_costs() and project_id is not null and can_see_project(project_id)));

-- 2. Audit log by project ----
alter table audit_log add column if not exists project_id uuid;
create index if not exists audit_log_project_idx on audit_log (project_id, at desc);

-- Which project does a changed row belong to? Uses the row's own project_id, or its indicator's project.
create or replace function audit_project_of(tbl text, rid text, j jsonb) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare r jsonb := j; pid uuid;
begin
  if tbl = 'projects' then return nullif(coalesce(rid, j ->> 'id'), '')::uuid; end if;
  if (r is null or r = '{}'::jsonb) and rid is not null and to_regclass('public.' || tbl) is not null then
    begin
      execute format('select to_jsonb(t) from public.%I t where t.id::text = $1', tbl) into r using rid;
    exception when others then r := null;
    end;
  end if;
  if r is null then return null; end if;
  if nullif(r ->> 'project_id', '') is not null then return (r ->> 'project_id')::uuid; end if;
  if nullif(r ->> 'indicator_id', '') is not null then
    select project_id into pid from indicators where id = (r ->> 'indicator_id')::uuid;
    return pid;
  end if;
  return null;
exception when others then return null;
end $$;

create or replace function audit_log_set_project() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.project_id is null then
    new.project_id := audit_project_of(new.table_name, new.row_id, coalesce(new.new_data, new.old_data));
  end if;
  return new;
end $$;
drop trigger if exists audit_log_project_trg on audit_log;
create trigger audit_log_project_trg before insert on audit_log for each row execute function audit_log_set_project();

-- Earlier entries
update audit_log set project_id = audit_project_of(table_name, row_id, coalesce(new_data, old_data)) where project_id is null;

drop policy if exists "audit project managers read" on audit_log;
create policy "audit project managers read" on audit_log for select
  using (project_id is not null and exists (
    select 1 from projects p where p.id = audit_log.project_id and (p.manager_id = auth.uid() or p.created_by = auth.uid())));

-- 3. Access requests ----
create table if not exists project_access_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references profiles(id) on delete cascade,
  message text not null check (char_length(btrim(message)) between 3 and 500),
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  project_id uuid references projects(id) on delete set null,
  handled_by uuid references profiles(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists project_access_one_pending on project_access_requests (user_id) where status = 'pending';
alter table project_access_requests enable row level security;
drop policy if exists "access requests read" on project_access_requests;
create policy "access requests read" on project_access_requests for select using (user_id = auth.uid() or sees_all_projects());
revoke all on project_access_requests from anon, authenticated;
grant select on project_access_requests to authenticated;   -- writes only through the two functions below

do $$
begin
  if to_regprocedure('audit_row_change()') is not null then
    drop trigger if exists audit_project_access_requests on project_access_requests;
    create trigger audit_project_access_requests after insert or update or delete on project_access_requests
      for each row execute function audit_row_change();
  end if;
  if to_regprocedure('apply_password_pending_policy()') is not null then
    perform apply_password_pending_policy();
  end if;
end $$;

-- Someone who can see no project asks IT and the executive director for access.
create or replace function request_project_access(p_message text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); rid uuid; who text; locked boolean := false;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if to_regprocedure('password_change_pending()') is not null then
    execute 'select password_change_pending()' into locked;
    if locked then raise exception 'Choose a new password first.'; end if;
  end if;
  if char_length(btrim(coalesce(p_message, ''))) < 3 then raise exception 'Say which project you need and why.'; end if;
  begin
    insert into project_access_requests (user_id, message) values (me, left(btrim(p_message), 500)) returning id into rid;
  exception when unique_violation then
    raise exception 'You already have a request waiting. IT or the executive director will answer it.';
  end;
  select coalesce(full_name, 'Someone') into who from profiles where id = me;
  insert into notifications (user_id, kind, title, body, link, related_table, related_id, dedupe_key)
  select p.id, 'access_request', 'Project access requested', who || ' asked for project access: ' || left(btrim(p_message), 200),
         'projects', 'project_access_requests', rid, 'access_request:' || rid
    from profiles p
   where p.id <> me and (p.role in ('it_admin', 'executive_director') or coalesce(p.can_assign_roles, false)
          or (to_jsonb(p) -> 'roles') ? 'it_admin' or (to_jsonb(p) -> 'roles') ? 'executive_director')
  on conflict do nothing;
end $$;
revoke all on function request_project_access(text) from public, anon;
grant execute on function request_project_access(text) to authenticated;

-- IT or the executive director answers a request: approve (adds the person to the chosen project) or decline.
create or replace function decide_access_request(p_id uuid, p_project uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); r project_access_requests; pcode text;
begin
  if not sees_all_projects() then raise exception 'Only IT or the executive director can answer access requests.'; end if;
  select * into r from project_access_requests where id = p_id and status = 'pending' for update;
  if not found then raise exception 'This request has already been answered.'; end if;
  if p_approve then
    if p_project is null then raise exception 'Choose the project to add the person to.'; end if;
    select projects.code into pcode from projects where id = p_project;
    if pcode is null then raise exception 'That project was not found.'; end if;
    insert into project_members (project_id, user_id) values (p_project, r.user_id) on conflict do nothing;
    update project_access_requests set status = 'approved', project_id = p_project, handled_by = me, handled_at = now() where id = p_id;
    insert into notifications (user_id, kind, title, body, link, related_table, related_id, dedupe_key)
    values (r.user_id, 'access_granted', 'You were added to ' || pcode, 'You can now see this project.', 'projects', 'project_access_requests', p_id, 'access_answer:' || p_id)
    on conflict do nothing;
  else
    update project_access_requests set status = 'declined', handled_by = me, handled_at = now() where id = p_id;
    insert into notifications (user_id, kind, title, body, link, related_table, related_id, dedupe_key)
    values (r.user_id, 'access_declined', 'Project access request declined', 'Ask your project manager or IT if you still need access.', 'projects', 'project_access_requests', p_id, 'access_answer:' || p_id)
    on conflict do nothing;
  end if;
end $$;
revoke all on function decide_access_request(uuid, uuid, boolean) from public, anon;
grant execute on function decide_access_request(uuid, uuid, boolean) to authenticated;
