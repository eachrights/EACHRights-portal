-- Step: edit form submissions from the Data table. Run once after v20.

-- A person may correct their own submission while it is still waiting for review.
-- Approvers keep their existing "submissions decide" policy, so they can edit any row.
drop policy if exists "submissions own edit" on form_submissions;
create policy "submissions own edit" on form_submissions for update
  using (submitted_by = auth.uid() and status = 'submitted')
  with check (submitted_by = auth.uid() and status = 'submitted');

-- When the answers of an APPROVED submission change, refresh the indicator value it created.
create or replace function resync_submission_value() returns trigger
language plpgsql security definer set search_path = public as $$
declare f forms%rowtype; raw text;
begin
  if new.status <> 'approved' or new.answers is not distinct from old.answers then return new; end if;
  select * into f from forms where id = new.form_id;
  if f.indicator_id is null or f.value_field_id is null then return new; end if;
  raw := new.answers ->> f.value_field_id;
  if raw ~ '^-?[0-9]+(\.[0-9]+)?$' then
    update indicator_values set value = raw::numeric where source_submission_id = new.id;
    if not found then
      insert into indicator_values (indicator_id, period, value, status, entered_by, source_submission_id)
      values (f.indicator_id, date_trunc('month', new.created_at)::date, raw::numeric, 'approved', new.submitted_by, new.id);
    end if;
  else
    delete from indicator_values where source_submission_id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists form_submission_answers_resync on form_submissions;
create trigger form_submission_answers_resync
  after update of answers on form_submissions
  for each row execute function resync_submission_value();
