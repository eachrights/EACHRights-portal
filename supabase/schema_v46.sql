-- Step: supporting documents on requisitions (quotation, invoice, contract, approval email...). Run once after v45.
-- Files reuse the private "evidence" bucket and the evidence_files table from schema_v27.sql;
-- this only lets a file belong to a requisition. Finance and the executive director can already read
-- every evidence file (is_reviewer()), so they see the documents while they check and approve.

alter table evidence_files
  add column if not exists requisition_id uuid references requisitions(id) on delete cascade;
create index if not exists evidence_files_requisition_idx on evidence_files(requisition_id);

-- The payee on the voucher (often not the person who prepared it, for example a consultant). Staff can set it on their own
-- pending requisition through the existing "requisition own edit" policy.
alter table requisitions add column if not exists payee text;

-- Entries Finance makes on the voucher before the executive director approves: payee, budget code, cheque details and
-- the two account signatories.
alter table requisitions
  add column if not exists voucher_code text,
  add column if not exists cheque_no text,
  add column if not exists cheque_date date,
  add column if not exists account_no text,
  add column if not exists signatory_1 text,
  add column if not exists signatory_2 text;

drop function if exists set_requisition_cheque(uuid, text, date, text);
create or replace function set_requisition_voucher(
  p_id uuid, p_payee text, p_code text, p_cheque_no text, p_cheque_date date, p_account_no text, p_sig1 text, p_sig2 text
) returns void language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype;
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if not ('finance' = any(my_roles())) then raise exception 'Only Finance can fill in the voucher.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot change your own requisition.'; end if;
  if r.status not in ('pending', 'finance_approved') then raise exception 'The voucher can only be filled in before the requisition is decided.'; end if;
  update requisitions
     set payee = nullif(trim(coalesce(p_payee, '')), ''), voucher_code = nullif(trim(coalesce(p_code, '')), ''),
         cheque_no = nullif(trim(coalesce(p_cheque_no, '')), ''), cheque_date = p_cheque_date,
         account_no = nullif(trim(coalesce(p_account_no, '')), ''),
         signatory_1 = nullif(trim(coalesce(p_sig1, '')), ''), signatory_2 = nullif(trim(coalesce(p_sig2, '')), '')
   where id = p_id;
end $$;
revoke all on function set_requisition_voucher(uuid, text, text, text, date, text, text, text) from public, anon;
grant execute on function set_requisition_voucher(uuid, text, text, text, date, text, text, text) to authenticated;
