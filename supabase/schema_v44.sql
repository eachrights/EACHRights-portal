-- Step: signatures and stamps. Run once, after schema_v43.sql. No edge function to redeploy.
--
-- What this adds
--   1. A private storage bucket "signatures" for signature images and official stamp images.
--   2. user_signatures : each person's saved signature (one at a time; older images are kept because past sign-offs point to them).
--   3. stamps          : official stamps (for example "Finance - Paid", "Executive Director's office"). Managers add them and say which
--                        roles may use each one. A stamp is retired (active = false), never deleted, so old sign-offs keep their image.
--   4. sign_offs       : the permanent record of a signature on leave, a requisition step, a travel request or a report.
--                        Nobody writes to it directly: record_sign_off() checks that the person really made that decision.

-- 0. Who manages stamps (same people who may assign roles: executive director and IT) ---------------------------------------
create or replace function can_manage_stamps() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_roles() && array['executive_director', 'it_admin']::text[], false);
$$;
grant execute on function can_manage_stamps() to authenticated;

-- 1. Private bucket ------------------------------------------------------------------------------------------------------
-- Paths:  <person id>/saved/<random>.png   a saved signature
--         <person id>/drawn/<random>.png   a signature drawn while approving
--         stamps/<random>.png              an official stamp
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('signatures', 'signatures', false, 1048576, array['image/png', 'image/jpeg', 'image/webp'])  -- 1 MB, images only
on conflict (id) do update set public = false, file_size_limit = 1048576, allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

-- 2. Each person's saved signature ---------------------------------------------------------------------------------------
create table if not exists user_signatures (
  user_id uuid primary key default auth.uid() references profiles(id) on delete cascade,
  path text not null,
  updated_at timestamptz not null default now()
);
alter table user_signatures enable row level security;

drop policy if exists "my signature read" on user_signatures;
create policy "my signature read" on user_signatures for select using (user_id = auth.uid());
drop policy if exists "my signature insert" on user_signatures;
create policy "my signature insert" on user_signatures for insert
  with check (user_id = auth.uid() and split_part(path, '/', 1) = auth.uid()::text);
drop policy if exists "my signature update" on user_signatures;
create policy "my signature update" on user_signatures for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and split_part(path, '/', 1) = auth.uid()::text);
drop policy if exists "my signature delete" on user_signatures;
create policy "my signature delete" on user_signatures for delete using (user_id = auth.uid());

grant select, insert, update, delete on user_signatures to authenticated;

-- 3. Official stamps -----------------------------------------------------------------------------------------------------
create table if not exists stamps (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  path text not null unique,
  roles text[] not null default '{}',      -- roles that may apply it; empty means any staff member
  active boolean not null default true,
  created_by uuid default auth.uid() references profiles(id),
  created_at timestamptz not null default now()
);
alter table stamps enable row level security;

-- Managers see every stamp. Everyone else sees the active stamps their roles may use.
drop policy if exists "stamps read" on stamps;
create policy "stamps read" on stamps for select
  using (can_manage_stamps() or (active and (cardinality(roles) = 0 or coalesce(my_roles(), '{}'::text[]) && roles)));
drop policy if exists "stamps insert" on stamps;
create policy "stamps insert" on stamps for insert with check (can_manage_stamps());
drop policy if exists "stamps update" on stamps;
create policy "stamps update" on stamps for update using (can_manage_stamps()) with check (can_manage_stamps());

grant select, insert, update on stamps to authenticated;

-- 4. The permanent record of every signature -----------------------------------------------------------------------------
create table if not exists sign_offs (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('requisition', 'leave', 'travel', 'report')),
  entity_id text not null,                  -- the row's id; for a report, a key built from the report type and its filters
  step text not null,
  decision text,                            -- approved / rejected / cleared (a requisition cleared by Finance); empty for reports
  signer_id uuid not null references profiles(id),
  signer_name text not null,                -- copied at signing time so the record stays readable if the profile changes
  signer_roles text[] not null default '{}',
  method text not null check (method in ('saved', 'drawn')),
  signature_path text not null,
  stamp_id uuid references stamps(id) on delete set null,
  stamp_name text,
  stamp_path text,
  content_hash text,                        -- reports only: fingerprint of the figures at the time of signing
  signed_at timestamptz not null default now(),
  constraint sign_offs_step_check check (
    (entity_type = 'requisition' and step in ('finance', 'executive_director'))
    or (entity_type in ('leave', 'travel') and step = 'approver')
    or (entity_type = 'report' and step in ('prepared', 'reviewed', 'approved'))
  ),
  constraint sign_offs_one_per_step unique (entity_type, entity_id, step)
);
create index if not exists sign_offs_entity_idx on sign_offs (entity_type, entity_id);
create index if not exists sign_offs_signer_idx on sign_offs (signer_id);

alter table sign_offs enable row level security;

-- You can see a sign-off when you can see the thing it signs (those tables' own row rules apply to these sub-selects),
-- when you made it, or when it is on a report (reports are built from data the viewer may already see).
drop policy if exists "sign_offs read" on sign_offs;
create policy "sign_offs read" on sign_offs for select using (
  signer_id = auth.uid()
  or entity_type = 'report'
  or (entity_type = 'requisition' and exists (select 1 from requisitions r where r.id::text = sign_offs.entity_id))
  or (entity_type = 'leave' and exists (select 1 from leave_requests r where r.id::text = sign_offs.entity_id))
  or (entity_type = 'travel' and exists (select 1 from travel_requests r where r.id::text = sign_offs.entity_id))
);
-- No insert, update or delete policy on purpose: only record_sign_off() and withdraw_report_sign_off() below can change this table.

grant select on sign_offs to authenticated;

-- 5. Files: who may upload and view the images ---------------------------------------------------------------------------
drop policy if exists "signatures upload" on storage.objects;
create policy "signatures upload" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'signatures' and (
      (storage.foldername(name))[1] = auth.uid()::text
      or ((storage.foldername(name))[1] = 'stamps' and can_manage_stamps())
    )
  );

-- A file is visible to its owner, to anyone who may see a stamp, and to anyone who may see a sign-off that uses it.
-- (objects.name is written in full because stamps and sign_offs have columns that could be mistaken for it.)
drop policy if exists "signatures view" on storage.objects;
create policy "signatures view" on storage.objects for select to authenticated
  using (
    bucket_id = 'signatures' and (
      (storage.foldername(objects.name))[1] = auth.uid()::text
      or exists (select 1 from public.stamps st where st.path = objects.name)
      or exists (select 1 from public.sign_offs so where so.signature_path = objects.name or so.stamp_path = objects.name)
    )
  );
-- No update or delete policy: images are never changed or removed, because past sign-offs depend on them.

-- 6. Recording a signature -----------------------------------------------------------------------------------------------
-- The caller must be the person who actually made the decision (for leave, travel and requisitions) and the image must be theirs.
-- The decision itself is read from the row, never taken from the screen.
create or replace function record_sign_off(
  p_type text, p_id text, p_step text, p_method text, p_sig_path text,
  p_stamp uuid default null, p_hash text default null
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
  return new_id;
end $$;

revoke all on function record_sign_off(text, text, text, text, text, uuid, text) from public;
grant execute on function record_sign_off(text, text, text, text, text, uuid, text) to authenticated;

-- A report signature can be withdrawn by the person who made it (for example because the figures changed).
-- Signatures on leave, travel and requisitions are permanent: they record a decision that was made.
create or replace function withdraw_report_sign_off(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from sign_offs where id = p_id and entity_type = 'report' and signer_id = auth.uid();
  if not found then raise exception 'There is no signature of yours to withdraw here.'; end if;
end $$;

revoke all on function withdraw_report_sign_off(uuid) from public;
grant execute on function withdraw_report_sign_off(uuid) to authenticated;

-- 7. Record signatures and stamp changes in the audit log from v26 -------------------------------------------------------
do $$
declare t text;
begin
  if to_regprocedure('audit_row_change()') is not null then
    foreach t in array array['sign_offs', 'stamps'] loop
      execute format('drop trigger if exists audit_%1$s on %1$I', t);
      execute format('create trigger audit_%1$s after insert or update or delete on %1$I for each row execute function audit_row_change()', t);
    end loop;
  end if;
end $$;
