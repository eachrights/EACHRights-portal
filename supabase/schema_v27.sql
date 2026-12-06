-- Step: evidence files (photos, documents) on form submissions and indicator values. Run once after v26.

-- 1. A private storage bucket. Files are served only through short-lived signed links.
insert into storage.buckets (id, name, public, file_size_limit)
values ('evidence', 'evidence', false, 10485760)  -- 10 MB per file
on conflict (id) do update set public = false, file_size_limit = 10485760;

-- 2. One row per uploaded file, so the portal knows which project, form, submission or indicator value it proves.
create table if not exists evidence_files (
  id uuid primary key default gen_random_uuid(),
  path text not null unique,                       -- location in the bucket: <uploader id>/<year>/<random>-<name>
  name text not null,
  size integer,
  mime text,
  project_id uuid references projects(id) on delete set null,
  form_id uuid references forms(id) on delete cascade,
  submission_id uuid references form_submissions(id) on delete cascade,
  indicator_value_id uuid references indicator_values(id) on delete cascade,
  uploaded_by uuid not null default auth.uid() references profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists evidence_files_submission_idx on evidence_files(submission_id);
create index if not exists evidence_files_value_idx on evidence_files(indicator_value_id);
create index if not exists evidence_files_form_idx on evidence_files(form_id);

alter table evidence_files enable row level security;

drop policy if exists "evidence read" on evidence_files;
create policy "evidence read" on evidence_files for select
  using (uploaded_by = auth.uid() or is_reviewer() or (project_id is not null and can_see_project(project_id)));

drop policy if exists "evidence insert" on evidence_files;
create policy "evidence insert" on evidence_files for insert with check (uploaded_by = auth.uid());

-- Linking a file to its submission or value after it was saved: the uploader, approvers and form managers.
drop policy if exists "evidence update" on evidence_files;
create policy "evidence update" on evidence_files for update
  using (uploaded_by = auth.uid() or can_approve_indicators() or can_manage_forms())
  with check (uploaded_by = auth.uid() or can_approve_indicators() or can_manage_forms());

drop policy if exists "evidence delete" on evidence_files;
create policy "evidence delete" on evidence_files for delete
  using (uploaded_by = auth.uid() or can_approve_indicators() or can_manage_forms());

grant select, insert, update, delete on evidence_files to authenticated;

-- 3. Who may touch the files themselves (storage.objects).
drop policy if exists "evidence upload" on storage.objects;
create policy "evidence upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'evidence' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "evidence view" on storage.objects;
create policy "evidence view" on storage.objects for select to authenticated
  using (
    bucket_id = 'evidence' and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (select 1 from evidence_files ef where ef.path = name)   -- evidence_files' own policy decides who sees the row
    )
  );

drop policy if exists "evidence remove" on storage.objects;
create policy "evidence remove" on storage.objects for delete to authenticated
  using (
    bucket_id = 'evidence' and (
      (storage.foldername(name))[1] = auth.uid()::text or can_approve_indicators() or can_manage_forms()
    )
  );

-- 4. Record uploads in the audit log from v26.
do $$
begin
  if to_regprocedure('audit_row_change()') is not null then
    drop trigger if exists audit_evidence_files on evidence_files;
    create trigger audit_evidence_files after insert or update or delete on evidence_files
      for each row execute function audit_row_change();
  end if;
end $$;
