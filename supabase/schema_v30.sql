-- Step: make sure signed-in people can read the audit log, and audit evidence files. Run once after v29.
-- (Who may actually see entries is still decided by the "audit read" policy from v26: IT, the executive director and M&E managers.)
grant select on audit_log to authenticated;
grant usage, select on sequence audit_log_id_seq to authenticated;

drop policy if exists "audit read" on audit_log;
create policy "audit read" on audit_log for select
  using (my_role() in ('it_admin', 'executive_director', 'me_manager'));

-- Audit uploads of evidence files too, if v27 has been run.
do $$
begin
  if to_regclass('public.evidence_files') is not null and to_regprocedure('audit_row_change()') is not null then
    drop trigger if exists audit_evidence_files on evidence_files;
    create trigger audit_evidence_files after insert or update or delete on evidence_files
      for each row execute function audit_row_change();
  end if;
end $$;
