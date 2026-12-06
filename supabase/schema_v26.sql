-- Step: disaggregated indicator values and a general audit log. Run once after v25.

-- 1. Each indicator can list the breakdowns it is reported by (sex, age group, disability, location, or your own).
--    disagg_config: [{"key":"sex","label":"Sex","options":["Female","Male","Other"]}, ...]
alter table indicators add column if not exists disagg_config jsonb not null default '[]'::jsonb;

-- 2. A value can carry one breakdown per dimension. breakdown: {"sex":{"Female":30,"Male":20},"age":{"18-24":25,"25-34":25}}
--    Every dimension must add up to the value, so the total and its breakdowns can never disagree.
alter table indicator_values add column if not exists breakdown jsonb;

create or replace function check_value_breakdown() returns trigger
language plpgsql set search_path = public as $$
declare k text; total numeric;
begin
  if new.breakdown is null or new.breakdown = '{}'::jsonb then new.breakdown := null; return new; end if;
  if jsonb_typeof(new.breakdown) <> 'object' then raise exception 'The breakdown must be a list of groups with numbers'; end if;
  for k in select jsonb_object_keys(new.breakdown) loop
    if jsonb_typeof(new.breakdown -> k) <> 'object' then raise exception 'The "%" breakdown must be a list of groups with numbers', k; end if;
    if exists (select 1 from jsonb_each(new.breakdown -> k) e where jsonb_typeof(e.value) <> 'number') then
      raise exception 'The "%" breakdown has a value that is not a number', k;
    end if;
    if exists (select 1 from jsonb_each(new.breakdown -> k) e where (e.value #>> '{}')::numeric < 0) then
      raise exception 'The "%" breakdown has a negative number', k;
    end if;
    select coalesce(sum((e.value #>> '{}')::numeric), 0) into total from jsonb_each(new.breakdown -> k) e;
    if total <> new.value then
      raise exception 'The "%" breakdown adds up to % but the value is %', k, total, new.value;
    end if;
  end loop;
  return new;
end $$;

drop trigger if exists indicator_values_check_breakdown on indicator_values;
create trigger indicator_values_check_breakdown
  before insert or update of value, breakdown on indicator_values
  for each row execute function check_value_breakdown();

-- 3. Audit log: who changed what and when. Written only by triggers; nobody can edit or delete entries from the app.
create table if not exists audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,                 -- auth.uid() of the person (null for changes made in the SQL editor or by the system)
  action text not null check (action in ('insert','update','delete')),
  table_name text not null,
  row_id text,
  changes jsonb,              -- updates: {"column":{"from":..,"to":..}} for columns that changed
  old_data jsonb,             -- deletes: the row as it was
  new_data jsonb              -- inserts: the row as created
);
create index if not exists audit_log_at_idx on audit_log (at desc);
create index if not exists audit_log_table_idx on audit_log (table_name, at desc);
create index if not exists audit_log_row_idx on audit_log (table_name, row_id);

alter table audit_log enable row level security;
drop policy if exists "audit read" on audit_log;
create policy "audit read" on audit_log for select
  using (my_role() in ('it_admin', 'executive_director', 'me_manager'));
-- No insert, update or delete policies: the app cannot write to or change the log.

create or replace function audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; diff jsonb;
begin
  if tg_op = 'INSERT' then
    n := to_jsonb(new);
    insert into audit_log (actor, action, table_name, row_id, new_data) values (auth.uid(), 'insert', tg_table_name, n ->> 'id', n);
  elsif tg_op = 'UPDATE' then
    o := to_jsonb(old); n := to_jsonb(new);
    select coalesce(jsonb_object_agg(e.key, jsonb_build_object('from', o -> e.key, 'to', e.value)), '{}'::jsonb)
      into diff from jsonb_each(n) e where n -> e.key is distinct from o -> e.key;
    if diff <> '{}'::jsonb then
      insert into audit_log (actor, action, table_name, row_id, changes) values (auth.uid(), 'update', tg_table_name, n ->> 'id', diff);
    end if;
  else
    o := to_jsonb(old);
    insert into audit_log (actor, action, table_name, row_id, old_data) values (auth.uid(), 'delete', tg_table_name, o ->> 'id', o);
  end if;
  return null;
end $$;

-- Attach it to the tables donors ask about. Add a table name here to audit more.
do $$
declare t text;
begin
  foreach t in array array['projects','framework_nodes','indicators','indicator_values','forms','form_submissions','requisitions'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists audit_%1$s on %1$I', t);
      execute format('create trigger audit_%1$s after insert or update or delete on %1$I for each row execute function audit_row_change()', t);
    end if;
  end loop;
end $$;
