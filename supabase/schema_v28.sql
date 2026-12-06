-- Step: evidence required per indicator, and repeating groups that feed an indicator. Run once after v27.

-- 1. An indicator can require evidence on every value entered for it.
alter table indicators add column if not exists evidence_required boolean not null default false;

-- 2. A form can feed an indicator from a number question (its value) or from a repeating group (its number of entries).
create or replace function submission_value(a jsonb, field text) returns text
language sql immutable as $$
  select case when jsonb_typeof(a -> field) = 'array' then jsonb_array_length(a -> field)::text else a ->> field end;
$$;

create or replace function resync_submission_value() returns trigger
language plpgsql security definer set search_path = public as $$
declare f forms%rowtype; raw text;
begin
  if new.status <> 'approved' or new.answers is not distinct from old.answers then return new; end if;
  select * into f from forms where id = new.form_id;
  if f.indicator_id is null or f.value_field_id is null then return new; end if;
  raw := submission_value(new.answers, f.value_field_id);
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

create or replace function sync_submission_to_indicator() returns trigger
language plpgsql security definer set search_path = public as $$
declare f forms%rowtype; raw text;
begin
  select * into f from forms where id = new.form_id;
  if f.indicator_id is null or f.value_field_id is null then return new; end if;
  if new.status = 'approved' and old.status is distinct from 'approved' then
    raw := submission_value(new.answers, f.value_field_id);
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
