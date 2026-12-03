-- Step: link everything. Run after v5.

-- Indicators: link to a framework item, plus how and how often they are measured
alter table indicators
  add column framework_node_id uuid references framework_nodes(id) on delete set null,
  add column frequency text not null default 'quarterly' check (frequency in ('monthly','quarterly','biannual','annual','one-off')),
  add column data_source text,
  add column disaggregation text,
  add column aggregation text not null default 'sum' check (aggregation in ('sum','latest','average'));
-- Indicators that already exist keep the old behaviour (latest approved value)
update indicators set aggregation = 'latest';

-- Forms: optionally feed an indicator from one number question
alter table forms
  add column indicator_id uuid references indicators(id) on delete set null,
  add column value_field_id text;

-- Indicator values remember which submission they came from
alter table indicator_values
  add column source_submission_id uuid references form_submissions(id) on delete cascade;
create unique index indicator_values_source_idx on indicator_values(source_submission_id)
  where source_submission_id is not null;

-- Approving a submission adds its value to the linked indicator; un-approving removes it
create or replace function sync_submission_to_indicator() returns trigger
language plpgsql security definer set search_path = public as $$
declare f forms%rowtype; raw text;
begin
  select * into f from forms where id = new.form_id;
  if f.indicator_id is null or f.value_field_id is null then return new; end if;
  if new.status = 'approved' and old.status is distinct from 'approved' then
    raw := new.answers ->> f.value_field_id;
    if raw ~ '^-?[0-9]+(\.[0-9]+)?$' then
      insert into indicator_values (indicator_id, period, value, status, entered_by, source_submission_id)
      values (f.indicator_id, date_trunc('month', new.created_at)::date, raw::numeric, 'approved', new.submitted_by, new.id)
      on conflict do nothing;
    end if;
  elsif old.status = 'approved' and new.status <> 'approved' then
    delete from indicator_values where source_submission_id = new.id;
  end if;
  return new;
end $$;

create trigger form_submission_to_indicator
  after update of status on form_submissions
  for each row execute function sync_submission_to_indicator();
