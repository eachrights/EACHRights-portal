-- Step: report sign-off that moves from person to person. Run once, after schema_v44.sql. No edge function to redeploy.
--
-- What this adds
--   1. report_sign_rules : which roles may sign each box of a report (Prepared by / Reviewed by / Approved by). Edit it in the SQL
--                          Editor, or let IT / the executive director change it (see the note under section 1).
--   2. report_flows      : one row per signed report, remembering its title and filters so "Waiting for you" can open it again.
--   3. record_sign_off() : now enforces the order (Reviewed only after Prepared, Approved only after Reviewed), the roles above, and the
--                          figures: if they changed, preparing again clears the signatures given on the old figures.
--                          It also notifies the next person (and, at the end, the people who signed earlier).
--   4. withdraw_report_sign_off() : a signature can only be withdrawn while no later box is signed (withdraw from the end back).
--   5. reports_waiting_for_me()   : the reports that are waiting for the signed-in person's signature.
-- Signatures given before this step stay as they are. Reports signed in the old, any-order way keep working: only new signatures follow the new rules.

do $$ begin
  if to_regclass('public.sign_offs') is null or to_regclass('public.notifications') is null then
    raise exception 'Run schema_v44.sql (signatures) and the notifications step (schema_v29.sql) first.';
  end if;
end $$;

-- 1. Who may sign each box --------------------------------------------------------------------------------------------
-- An empty list means any staff member. Role names are the ones in src/roles.js.
create table if not exists report_sign_rules (
  step text primary key check (step in ('prepared', 'reviewed', 'approved')),
  roles text[] not null default '{}',
  updated_at timestamptz not null default now()
);
insert into report_sign_rules (step, roles) values
  ('prepared', '{}'),
  ('reviewed', array['project_manager', 'me_manager']),
  ('approved', array['executive_director'])
on conflict (step) do nothing;
-- To change a rule later, for example so that the M&E manager also approves:
--   update report_sign_rules set roles = array['executive_director', 'me_manager'] where step = 'approved';

alter table report_sign_rules enable row level security;
drop policy if exists "sign rules read" on report_sign_rules;
create policy "sign rules read" on report_sign_rules for select using (true);
drop policy if exists "sign rules write" on report_sign_rules;
create policy "sign rules write" on report_sign_rules for update using (can_manage_stamps()) with check (can_manage_stamps());
grant select, update on report_sign_rules to authenticated;

-- 2. Remembering which report a signature belongs to -------------------------------------------------------------------
create table if not exists report_flows (
  report_key text primary key,              -- the same key sign_offs.entity_id uses for a report
  title text not null,
  filters jsonb not null default '{}',      -- the report type and filters, so the report can be generated again
  prepared_by uuid references profiles(id) on delete set null,
  needs_resign boolean not null default false,   -- true after the figures changed and the signatures were cleared
  updated_at timestamptz not null default now()
);
alter table report_flows enable row level security;
drop policy if exists "report flows read" on report_flows;
create policy "report flows read" on report_flows for select using (true);
grant select on report_flows to authenticated;
-- No write policy on purpose: only record_sign_off() writes here.

create or replace function report_step_no(p_step text) returns int language sql immutable as $$
  select case p_step when 'prepared' then 1 when 'reviewed' then 2 when 'approved' then 3 else 0 end;
$$;

-- 3. Recording a signature (replaces the version in schema_v44.sql) --------------------------------------------------------
drop function if exists record_sign_off(text, text, text, text, text, uuid, text);
create or replace function record_sign_off(
  p_type text, p_id text, p_step text, p_method text, p_sig_path text,
  p_stamp uuid default null, p_hash text default null,
  p_title text default null, p_filters jsonb default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  prof profiles%rowtype;
  st stamps%rowtype;
  rq requisitions%rowtype;
  lv leave_requests%rowtype;
  tr travel_requests%rowtype;
  v_decision text;
  saved_path text;
  new_id uuid;
  v_rule text[];
  v_title text;
  v_hash text := nullif(p_hash, '');
  v_prev text;
  v_prev_hash text;
  v_next text;
  v_next_roles text[];
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select * into prof from profiles where id = me;
  if not found then raise exception 'Your profile was not found.'; end if;

  if p_method not in ('saved', 'drawn') then raise exception 'Unknown signature method.'; end if;
  if split_part(coalesce(p_sig_path, ''), '/', 1) <> me::text then raise exception 'That signature image is not yours.'; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'signatures' and o.name = p_sig_path) then
    raise exception 'The signature image was not uploaded. Try again.';
  end if;
  if p_method = 'saved' then
    select path into saved_path from user_signatures where user_id = me;
    if saved_path is distinct from p_sig_path then raise exception 'That is not your saved signature.'; end if;
  end if;

  if p_stamp is not null then
    select * into st from stamps where id = p_stamp and active;
    if not found then raise exception 'That stamp is not available.'; end if;
    if cardinality(st.roles) > 0 and not (coalesce(my_roles(), '{}'::text[]) && st.roles) then
      raise exception 'Your role may not use the "%" stamp.', st.name;
    end if;
  end if;

  if p_type = 'requisition' then
    select * into rq from requisitions where id::text = p_id;
    if not found then raise exception 'Requisition not found.'; end if;
    if p_step = 'finance' then
      if rq.finance_id is distinct from me then raise exception 'Only the person who decided this at Finance can sign it.'; end if;
      v_decision := case when rq.status = 'rejected' and rq.rejected_stage = 'finance' then 'rejected' else 'cleared' end;
    elsif p_step = 'executive_director' then
      if rq.approver_id is distinct from me then raise exception 'Only the executive director who decided this can sign it.'; end if;
      v_decision := case when rq.status = 'approved' then 'approved' else 'rejected' end;
    else
      raise exception 'Unknown signing step.';
    end if;

  elsif p_type = 'leave' then
    select * into lv from leave_requests where id::text = p_id;
    if not found then raise exception 'Leave request not found.'; end if;
    if p_step <> 'approver' then raise exception 'Unknown signing step.'; end if;
    if lv.approver_id is distinct from me or lv.status not in ('approved', 'rejected') then
      raise exception 'Only the person who decided this request can sign it.';
    end if;
    v_decision := lv.status;

  elsif p_type = 'travel' then
    select * into tr from travel_requests where id::text = p_id;
    if not found then raise exception 'Travel request not found.'; end if;
    if p_step <> 'approver' then raise exception 'Unknown signing step.'; end if;
    if tr.approver_id is distinct from me or tr.status not in ('approved', 'rejected') then
      raise exception 'Only the person who decided this request can sign it.';
    end if;
    v_decision := tr.status;

  elsif p_type = 'report' then
    if p_step not in ('prepared', 'reviewed', 'approved') then raise exception 'Unknown signing step.'; end if;
    if length(coalesce(p_id, '')) < 3 or length(p_id) > 400 then raise exception 'Unknown report.'; end if;
    v_title := coalesce(nullif(btrim(p_title), ''), (select f.title from report_flows f where f.report_key = p_id), 'A report');

    -- 1. Only the roles chosen for this box may sign it (no roles listed means any staff member).
    select r.roles into v_rule from report_sign_rules r where r.step = p_step;
    if coalesce(cardinality(v_rule), 0) > 0 and not (coalesce(my_roles(), '{}'::text[]) && v_rule) then
      raise exception 'Your role may not sign the "%" box of a report.', case p_step when 'prepared' then 'Prepared by' when 'reviewed' then 'Reviewed by' else 'Approved by' end;
    end if;

    -- 2. The boxes are signed in order, each on the figures the person before saw.
    if p_step <> 'prepared' then
      v_prev := case p_step when 'reviewed' then 'prepared' else 'reviewed' end;
      select o.content_hash into v_prev_hash from sign_offs o where o.entity_type = 'report' and o.entity_id = p_id and o.step = v_prev;
      if not found then
        raise exception 'The "%" box must be signed first.', case v_prev when 'prepared' then 'Prepared by' else 'Reviewed by' end;
      end if;
      if v_hash is not null and v_prev_hash is not null and v_prev_hash <> v_hash then
        raise exception 'The figures in this report changed after the "%" box was signed. That person must sign again first.', case v_prev when 'prepared' then 'Prepared by' else 'Reviewed by' end;
      end if;
    else
      -- 3. Preparing again after the figures changed: every signature given on the old figures is cleared, and the people who gave them are told.
      if v_hash is not null then
        with gone as (
          delete from sign_offs o
           where o.entity_type = 'report' and o.entity_id = p_id and o.content_hash is not null and o.content_hash <> v_hash
          returning o.signer_id, o.step
        )
        insert into notifications (user_id, kind, title, body, link, related_table)
        select g.signer_id, 'report_reset', 'Report signature cleared',
               'The figures in "' || v_title || '" changed after you signed it (' ||
               case g.step when 'prepared' then 'prepared' when 'reviewed' then 'reviewed' else 'approved' end ||
               '), so it has to be signed again from the start.', 'reports', 'report_flows'
          from gone g where g.signer_id <> me;
      end if;
    end if;

    -- Different people sign the three boxes.
    if exists (select 1 from sign_offs where entity_type = 'report' and entity_id = p_id and signer_id = me) then
      raise exception 'You have already signed this report. A different person signs each box.';
    end if;
    v_decision := null;

  else
    raise exception 'Unknown kind of document.';
  end if;

  begin
    insert into sign_offs (entity_type, entity_id, step, decision, signer_id, signer_name, signer_roles, method,
                           signature_path, stamp_id, stamp_name, stamp_path, content_hash)
    values (p_type, p_id, p_step, v_decision, me, coalesce(nullif(trim(prof.full_name), ''), 'Unnamed staff member'),
            coalesce(my_roles(), '{}'::text[]), p_method, p_sig_path,
            case when p_stamp is null then null else st.id end,
            case when p_stamp is null then null else st.name end,
            case when p_stamp is null then null else st.path end,
            case when p_type = 'report' then nullif(p_hash, '') else null end)
    returning id into new_id;
  exception when unique_violation then
    raise exception 'This has already been signed.';
  end;

  -- A report: remember how to open it again, then hand it to the next person (a failure to notify never blocks the signing).
  if p_type = 'report' then
    insert into report_flows (report_key, title, filters, prepared_by, needs_resign, updated_at)
    values (p_id, v_title, coalesce(p_filters, '{}'::jsonb), case when p_step = 'prepared' then me end, false, now())
    on conflict (report_key) do update
      set title = v_title,
          filters = case when p_filters is null then report_flows.filters else p_filters end,
          prepared_by = case when p_step = 'prepared' then me else report_flows.prepared_by end,
          needs_resign = case when p_step = 'prepared' then false else report_flows.needs_resign end,
          updated_at = now();
    begin
      v_next := case p_step when 'prepared' then 'reviewed' when 'reviewed' then 'approved' else null end;
      if v_next is not null then
        select r.roles into v_next_roles from report_sign_rules r where r.step = v_next;
        if coalesce(cardinality(v_next_roles), 0) > 0 then
          insert into notifications (user_id, kind, title, body, link, related_table, dedupe_key)
          select p.id, 'report_waiting',
                 case v_next when 'reviewed' then 'Report waiting for your review' else 'Report waiting for your approval' end,
                 '"' || v_title || '" was ' || case p_step when 'prepared' then 'prepared' else 'reviewed' end || ' by ' ||
                   coalesce(nullif(trim(prof.full_name), ''), 'a colleague') || '. Open Reports to sign it.',
                 'reports', 'report_flows', 'report_sign:' || new_id || ':' || p.id
            from profiles p
           where p.id <> me and coalesce(p.active, true)
             and (p.role = any (v_next_roles) or coalesce(p.roles, '{}'::text[]) && v_next_roles)
          on conflict do nothing;
        end if;
      else
        insert into notifications (user_id, kind, title, body, link, related_table, dedupe_key)
        select o.signer_id, 'report_approved', 'Report approved',
               '"' || v_title || '" was approved by ' || coalesce(nullif(trim(prof.full_name), ''), 'the approver') || '.',
               'reports', 'report_flows', 'report_sign:' || new_id || ':' || o.signer_id
          from sign_offs o
         where o.entity_type = 'report' and o.entity_id = p_id and o.step in ('prepared', 'reviewed') and o.signer_id <> me
        on conflict do nothing;
      end if;
    exception when others then null;
    end;
  end if;
  return new_id;
end $$;

revoke all on function record_sign_off(text, text, text, text, text, uuid, text, text, jsonb) from public;
grant execute on function record_sign_off(text, text, text, text, text, uuid, text, text, jsonb) to authenticated;

-- 4. Withdrawing a report signature: from the last box back ----------------------------------------------------------------
create or replace function withdraw_report_sign_off(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r sign_offs%rowtype;
begin
  select * into r from sign_offs where id = p_id and entity_type = 'report' and signer_id = auth.uid();
  if not found then raise exception 'There is no signature of yours to withdraw here.'; end if;
  if exists (select 1 from sign_offs o where o.entity_type = 'report' and o.entity_id = r.entity_id and report_step_no(o.step) > report_step_no(r.step)) then
    raise exception 'A later box has already been signed. That person has to withdraw first.';
  end if;
  delete from sign_offs where id = p_id;
end $$;
revoke all on function withdraw_report_sign_off(uuid) from public;
grant execute on function withdraw_report_sign_off(uuid) to authenticated;

-- 5. Reports waiting for the signed-in person ---------------------------------------------------------------------------------
-- A report is waiting for you when the next box to sign is one your role may sign and you have not signed any box on it.
-- When the figures changed after signing (flag_report_changed below), it goes back to the person who prepared it instead.
create or replace function reports_waiting_for_me()
returns table (report_key text, title text, filters jsonb, next_step text, prepared_by_name text, since timestamptz)
language sql stable security definer set search_path = public as $$
  with st as (
    select f.report_key, f.title, f.filters, f.prepared_by, f.needs_resign,
           (select o.signer_name from sign_offs o where o.entity_type = 'report' and o.entity_id = f.report_key and o.step = 'prepared') as prep_name,
           case
             when f.needs_resign then 'prepared'
             when not exists (select 1 from sign_offs o where o.entity_type = 'report' and o.entity_id = f.report_key and o.step = 'prepared') then 'prepared'
             when not exists (select 1 from sign_offs o where o.entity_type = 'report' and o.entity_id = f.report_key and o.step = 'reviewed') then 'reviewed'
             when not exists (select 1 from sign_offs o where o.entity_type = 'report' and o.entity_id = f.report_key and o.step = 'approved') then 'approved'
           end as next_step,
           coalesce((select max(o.signed_at) from sign_offs o where o.entity_type = 'report' and o.entity_id = f.report_key), f.updated_at) as since
      from report_flows f
  )
  select st.report_key, st.title, st.filters, st.next_step, st.prep_name, st.since
    from st
   where st.next_step is not null
     and (
       (st.needs_resign and st.prepared_by = auth.uid())
       or (not st.needs_resign
           and st.next_step in ('reviewed', 'approved')
           and not exists (select 1 from sign_offs o where o.entity_type = 'report' and o.entity_id = st.report_key and o.signer_id = auth.uid())
           and exists (select 1 from report_sign_rules r
                        where r.step = st.next_step and cardinality(r.roles) > 0 and coalesce(my_roles(), '{}'::text[]) && r.roles))
     )
   order by st.since desc;
$$;
revoke all on function reports_waiting_for_me() from public;
grant execute on function reports_waiting_for_me() to authenticated;

-- Whoever opens a signed report and sees that its figures no longer match what was signed calls this. It sends the report back to the
-- person who prepared it (their "Waiting for you" list and a notification). Nothing is deleted yet: the old signatures are cleared when
-- the report is prepared again. The fingerprint comes from the screen, so it can start this, but it can never sign or clear anything.
create or replace function flag_report_changed(p_key text, p_hash text) returns void
language plpgsql security definer set search_path = public as $$
declare f report_flows%rowtype; prep sign_offs%rowtype;
begin
  if auth.uid() is null or nullif(p_hash, '') is null then return; end if;
  select * into prep from sign_offs where entity_type = 'report' and entity_id = p_key and step = 'prepared';
  if not found or prep.content_hash is null or prep.content_hash = p_hash then return; end if;
  select * into f from report_flows where report_key = p_key;
  if not found or f.needs_resign then return; end if;
  update report_flows set needs_resign = true, updated_at = now() where report_key = p_key;
  if f.prepared_by is not null then
    insert into notifications (user_id, kind, title, body, link, related_table, dedupe_key)
    values (f.prepared_by, 'report_changed', 'Report figures changed',
            'The figures in "' || f.title || '" changed after it was signed. Open Reports and sign it again; later signatures will be cleared.',
            'reports', 'report_flows', 'report_changed:' || p_key || ':' || left(p_hash, 12))
    on conflict do nothing;
  end if;
end $$;
revoke all on function flag_report_changed(text, text) from public;
grant execute on function flag_report_changed(text, text) to authenticated;

-- 6. Audit log (from schema_v26) ---------------------------------------------------------------------------------------------
do $$
declare t text;
begin
  if to_regprocedure('audit_row_change()') is not null then
    foreach t in array array['report_sign_rules', 'report_flows'] loop
      execute format('drop trigger if exists audit_%1$s on %1$I', t);
      execute format('create trigger audit_%1$s after insert or update or delete on %1$I for each row execute function audit_row_change()', t);
    end loop;
  end if;
end $$;
