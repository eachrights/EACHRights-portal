-- Step: breakdowns from form submissions, and a currency on requisitions. Run once after v36.
-- (Needs v26 for indicator breakdowns, v28 for repeating groups feeding indicators, and v36 for the budget check.)
--
-- PART 1. A form that feeds an indicator can also fill in the indicator's breakdown.
--   forms.breakdown_map says where each breakdown comes from. Keys are the indicator's breakdown keys:
--     "sex":        {"field": "<question id inside the repeating group>"}      one entry in the group = one person
--     "sex_x_age":  {"fields": ["<sex question id>", "<age question id>"]}     the grid, same repeating group
--     "location":   {"numbers": {"Kilifi North": "<number question id>", ...}} one number question per group
--   Entries with no answer are counted as "Not stated", answers that match no group as "Not in list", and in the
--   numbers case whatever the numbers do not cover is "Not stated". A breakdown whose parts cannot add up to the value
--   (for example numbers that add up to more than the total) is left out, never guessed.
--   The sums always equal the value, so the check from v26 still holds.
--
-- PART 2. Requisitions carry a currency. When it differs from the project's currency, an exchange rate (how many
--   project-currency units one unit of the requisition's currency is worth) is required. Finance can correct the rate
--   while the requisition waits for Finance. Everything that counts spending (the budget check, the travel request or
--   expense claims created on approval, reports) uses the amount converted to the project's currency.
--   Requisitions made before this step have no currency and keep being treated as the project's currency.

-- ---------------------------------------------------------------------------------------------------------------------
-- PART 1: breakdowns from forms
-- ---------------------------------------------------------------------------------------------------------------------
alter table forms add column if not exists breakdown_map jsonb not null default '{}'::jsonb;

-- Which listed group does this answer belong to? Blank = 'Not stated'; no match = 'Not in list'. Case and spaces are ignored.
create or replace function breakdown_match(txt text, opts jsonb) returns text
language sql immutable as $$
  select case
    when nullif(btrim(coalesce(txt, '')), '') is null then 'Not stated'
    else coalesce((select o from jsonb_array_elements_text(opts) o where lower(btrim(o)) = lower(btrim(txt)) limit 1), 'Not in list')
  end;
$$;

-- The breakdown a submission produces for the indicator its form feeds (null when there is nothing to record).
create or replace function submission_breakdown(a jsonb, f forms) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  cfg jsonb; d jsonb; m jsonb; k text; g jsonb; res jsonb := '{}'::jsonb;
  raw text; val numeric; entries jsonb; rw jsonb; lbl text; lbl2 text; total numeric; n numeric; o text; fid text;
  src_a jsonb; src_b jsonb; part int; marg jsonb; cell record; bad boolean;
begin
  if f.indicator_id is null or f.value_field_id is null or f.breakdown_map is null or f.breakdown_map = '{}'::jsonb then return null; end if;
  select disagg_config into cfg from indicators where id = f.indicator_id;
  if cfg is null or jsonb_array_length(cfg) = 0 then return null; end if;
  raw := submission_value(a, f.value_field_id);
  if raw is null or raw !~ '^-?[0-9]+(\.[0-9]+)?$' then return null; end if;
  val := raw::numeric;
  entries := a -> f.value_field_id;

  for d in select * from jsonb_array_elements(cfg) loop
    k := d ->> 'key';
    m := f.breakdown_map -> k;
    if m is null or jsonb_typeof(m) <> 'object' then continue; end if;
    g := '{}'::jsonb;

    if m ? 'numbers' then
      total := 0; bad := false;
      for o in select jsonb_array_elements_text(d -> 'options') loop
        fid := m -> 'numbers' ->> o;
        if fid is null then continue; end if;
        if (a ->> fid) ~ '^[0-9]+(\.[0-9]+)?$' then
          n := (a ->> fid)::numeric;
          if n > 0 then g := g || jsonb_build_object(o, n); total := total + n; end if;
        elsif nullif(btrim(coalesce(a ->> fid, '')), '') is not null then
          bad := true;
        end if;
      end loop;
      if bad or total > val then continue; end if;
      if val - total > 0 then g := g || jsonb_build_object('Not stated', val - total); end if;

    elsif m ? 'field' and jsonb_typeof(entries) = 'array' then
      for rw in select * from jsonb_array_elements(entries) loop
        lbl := breakdown_match(rw ->> (m ->> 'field'), d -> 'options');
        g := jsonb_set(g, array[lbl], to_jsonb(coalesce((g ->> lbl)::numeric, 0) + 1));
      end loop;

    elsif m ? 'fields' and jsonb_typeof(entries) = 'array' and jsonb_typeof(d -> 'cross') = 'array' then
      select x into src_a from jsonb_array_elements(cfg) x where x ->> 'key' = d -> 'cross' ->> 0;
      select x into src_b from jsonb_array_elements(cfg) x where x ->> 'key' = d -> 'cross' ->> 1;
      if src_a is null or src_b is null then continue; end if;
      for rw in select * from jsonb_array_elements(entries) loop
        lbl := breakdown_match(rw ->> (m -> 'fields' ->> 0), src_a -> 'options')
            || ' | ' || breakdown_match(rw ->> (m -> 'fields' ->> 1), src_b -> 'options');
        g := jsonb_set(g, array[lbl], to_jsonb(coalesce((g ->> lbl)::numeric, 0) + 1));
      end loop;
    end if;

    if g <> '{}'::jsonb then
      select coalesce(sum(e.value::numeric), 0) into total from jsonb_each_text(g) e;
      if total = val then res := res || jsonb_build_object(k, g); end if;
    end if;
  end loop;

  -- A filled grid also gives the plain lists it is made from, so reports can use either.
  for d in select * from jsonb_array_elements(cfg) loop
    if jsonb_typeof(d -> 'cross') = 'array' and res ? (d ->> 'key') then
      for part in 0..1 loop
        k := d -> 'cross' ->> part;
        if not (res ? k) then
          marg := '{}'::jsonb;
          for cell in select e.key, e.value::numeric as n from jsonb_each_text(res -> (d ->> 'key')) e loop
            lbl2 := split_part(cell.key, ' | ', part + 1);
            marg := jsonb_set(marg, array[lbl2], to_jsonb(coalesce((marg ->> lbl2)::numeric, 0) + cell.n));
          end loop;
          res := res || jsonb_build_object(k, marg);
        end if;
      end loop;
    end if;
  end loop;

  if res = '{}'::jsonb then return null; end if;
  return res;
end $$;
revoke all on function submission_breakdown(jsonb, forms) from public, anon;
grant execute on function submission_breakdown(jsonb, forms) to authenticated;

-- Approving a submission creates the indicator value; now it carries the breakdown too.
create or replace function sync_submission_to_indicator() returns trigger
language plpgsql security definer set search_path = public as $$
declare f forms%rowtype; raw text;
begin
  select * into f from forms where id = new.form_id;
  if f.indicator_id is null or f.value_field_id is null then return new; end if;
  if new.status = 'approved' and old.status is distinct from 'approved' then
    raw := submission_value(new.answers, f.value_field_id);
    if raw ~ '^-?[0-9]+(\.[0-9]+)?$' then
      insert into indicator_values (indicator_id, period, value, breakdown, status, entered_by, source_submission_id)
      values (f.indicator_id, date_trunc('month', new.created_at)::date, raw::numeric, submission_breakdown(new.answers, f), 'approved', new.submitted_by, new.id)
      on conflict do nothing;
    end if;
  elsif old.status = 'approved' and new.status <> 'approved' then
    delete from indicator_values where source_submission_id = new.id;
  end if;
  return new;
end $$;

-- Correcting the answers of an approved submission refreshes the value and its breakdown together.
create or replace function resync_submission_value() returns trigger
language plpgsql security definer set search_path = public as $$
declare f forms%rowtype; raw text;
begin
  if new.status <> 'approved' or new.answers is not distinct from old.answers then return new; end if;
  select * into f from forms where id = new.form_id;
  if f.indicator_id is null or f.value_field_id is null then return new; end if;
  raw := submission_value(new.answers, f.value_field_id);
  if raw ~ '^-?[0-9]+(\.[0-9]+)?$' then
    update indicator_values set value = raw::numeric, breakdown = submission_breakdown(new.answers, f) where source_submission_id = new.id;
    if not found then
      insert into indicator_values (indicator_id, period, value, breakdown, status, entered_by, source_submission_id)
      values (f.indicator_id, date_trunc('month', new.created_at)::date, raw::numeric, submission_breakdown(new.answers, f), 'approved', new.submitted_by, new.id);
    end if;
  else
    delete from indicator_values where source_submission_id = new.id;
  end if;
  return new;
end $$;

-- After adding or changing a form's breakdown settings, apply them to submissions that were already approved.
-- Values in a locked period are left alone (and counted as skipped), because a locked period cannot change.
create or replace function refresh_form_breakdowns(p_form uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f forms%rowtype; s record; done int := 0; skipped int := 0;
begin
  if not can_manage_forms() then raise exception 'Only people who manage forms can do this.'; end if;
  select * into f from forms where id = p_form;
  if not found then raise exception 'Form not found.'; end if;
  if f.indicator_id is null or f.value_field_id is null then raise exception 'This form does not feed an indicator.'; end if;
  for s in select id, answers from form_submissions where form_id = p_form and status = 'approved' loop
    begin
      update indicator_values set breakdown = submission_breakdown(s.answers, f) where source_submission_id = s.id;
      done := done + 1;
    exception when others then
      skipped := skipped + 1;
    end;
  end loop;
  return jsonb_build_object('updated', done, 'skipped', skipped);
end $$;
revoke all on function refresh_form_breakdowns(uuid) from public, anon;
grant execute on function refresh_form_breakdowns(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- PART 2: currency on requisitions
-- ---------------------------------------------------------------------------------------------------------------------
alter table requisitions add column if not exists currency text;
alter table requisitions add column if not exists exchange_rate numeric(18,6) check (exchange_rate is null or exchange_rate > 0);

-- Only the currency code of a project, so a requester who cannot open the project can still be checked against it.
create or replace function project_currency(p uuid) returns text
language sql stable security definer set search_path = public as $$ select currency from projects where id = p $$;
revoke all on function project_currency(uuid) from public, anon;
grant execute on function project_currency(uuid) to authenticated;

drop function if exists save_requisition(uuid, uuid, text, text, date, date, jsonb);
create or replace function save_requisition(
  p_id uuid, p_project uuid, p_purpose text, p_destination text, p_depart date, p_return date, p_lines jsonb,
  p_currency text default null, p_rate numeric default null
) returns uuid language plpgsql as $$
declare rid uuid := p_id; dest text := nullif(trim(coalesce(p_destination, '')), '');
        pcur text; cur text; rate numeric;
begin
  if coalesce(trim(p_purpose), '') = '' then raise exception 'Say what the requisition is for.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one cost line.';
  end if;
  if dest is null then p_depart := null; p_return := null;
  elsif p_depart is null or p_return is null then raise exception 'A trip needs both a departure and a return date.';
  elsif p_return < p_depart then raise exception 'The return date is before the departure date.';
  end if;

  pcur := upper(nullif(trim(coalesce(project_currency(p_project), '')), ''));
  cur := upper(nullif(trim(coalesce(p_currency, '')), ''));
  if cur is not null and cur !~ '^[A-Z]{3}$' then raise exception 'Use a three-letter currency code, for example KES or USD.'; end if;
  if cur is null then cur := pcur; end if;
  if pcur is not null and cur is not null and cur <> pcur then
    if p_rate is null or p_rate <= 0 then
      raise exception 'This requisition is in % but the project budget is in %. Enter the exchange rate: how many % one % is worth.', cur, pcur, pcur, cur;
    end if;
    rate := p_rate;
  else
    rate := null;
  end if;

  if rid is null then
    insert into requisitions (project_id, purpose, destination, depart_date, return_date, currency, exchange_rate)
    values (p_project, trim(p_purpose), dest, p_depart, p_return, cur, rate) returning id into rid;
  else
    update requisitions set project_id = p_project, purpose = trim(p_purpose), destination = dest,
           depart_date = p_depart, return_date = p_return, currency = cur, exchange_rate = rate
     where id = rid and user_id = auth.uid() and status = 'pending';
    if not found then raise exception 'This requisition can no longer be changed.'; end if;
    delete from requisition_lines where requisition_id = rid;
  end if;

  insert into requisition_lines (requisition_id, kind, description, quantity, unit_cost)
  select rid, l.kind, nullif(trim(coalesce(l.description, '')), ''), coalesce(l.quantity, 1), l.unit_cost
    from jsonb_to_recordset(p_lines) as l(kind text, description text, quantity numeric, unit_cost numeric);
  return rid;
end $$;
revoke all on function save_requisition(uuid, uuid, text, text, date, date, jsonb, text, numeric) from public, anon;
grant execute on function save_requisition(uuid, uuid, text, text, date, date, jsonb, text, numeric) to authenticated;

-- Finance checks or corrects the exchange rate while the requisition waits for Finance.
create or replace function set_requisition_rate(p_id uuid, p_rate numeric) returns void
language plpgsql security definer set search_path = public as $$
declare r requisitions%rowtype; pcur text;
begin
  select * into r from requisitions where id = p_id for update;
  if not found then raise exception 'Requisition not found.'; end if;
  if my_role() is distinct from 'finance' then raise exception 'Only Finance can change the exchange rate.'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot change your own requisition.'; end if;
  if r.status <> 'pending' then raise exception 'The rate can only be changed while the requisition is waiting for Finance.'; end if;
  pcur := upper(nullif(trim(coalesce(project_currency(r.project_id), '')), ''));
  if pcur is null or r.currency is null or upper(r.currency) = pcur then raise exception 'This requisition is in the project''s currency, so it has no exchange rate.'; end if;
  if p_rate is null or p_rate <= 0 then raise exception 'The exchange rate must be more than zero.'; end if;
  update requisitions set exchange_rate = p_rate where id = p_id;
end $$;
revoke all on function set_requisition_rate(uuid, numeric) from public, anon;
grant execute on function set_requisition_rate(uuid, numeric) to authenticated;

-- Approval records the trip or the expenses in the PROJECT's currency, so dashboards and project costs stay comparable.
create or replace function requisition_approved() returns trigger
language plpgsql security definer set search_path = public as $$
declare total numeric; tid uuid; fx numeric := coalesce(new.exchange_rate, 1);
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    if new.destination is not null then
      if new.travel_request_id is null then
        select coalesce(sum(amount), 0) * fx into total from requisition_lines where requisition_id = new.id;
        insert into travel_requests (user_id, project_id, destination, purpose, depart_date, return_date, est_cost, status, approver_id, decided_at)
        values (new.user_id, new.project_id, new.destination, new.purpose, new.depart_date, new.return_date, round(total, 2), 'approved', new.approver_id, coalesce(new.decided_at, now()))
        returning id into tid;
        update requisitions set travel_request_id = tid where id = new.id;
      end if;
    else
      insert into expense_claims (user_id, project_id, category, amount, expense_date, description, status, approver_id, decided_at)
      select new.user_id, new.project_id,
             case l.kind when 'transport' then 'transport' when 'accommodation' then 'accommodation' when 'meals' then 'meals' when 'supplies' then 'supplies' else 'other' end,
             round(l.amount * fx, 2), coalesce(new.decided_at, now())::date,
             left(new.purpose || coalesce(': ' || l.description, '')
                  || case when new.exchange_rate is not null then ' [' || new.currency || ' ' || l.amount || ' at ' || new.exchange_rate || ']' else '' end, 300),
             'approved', new.approver_id, coalesce(new.decided_at, now())
        from requisition_lines l where l.requisition_id = new.id and l.amount > 0;
    end if;
  end if;
  return null;
end $$;

-- The budget check, with every requisition converted to the project's currency.
create or replace function requisition_budget_check(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r requisitions%rowtype; proj projects%rowtype;
  orig_total numeric; this_total numeric; budget numeric; spent numeric; cleared numeric; waiting_n int; waiting_total numeric; lines jsonb;
  rate_missing boolean;
begin
  select * into r from requisitions where id = p_id;
  if not found then raise exception 'Requisition not found.'; end if;
  if my_role() not in ('finance', 'executive_director') then raise exception 'Only Finance and the executive director can see the budget check.'; end if;
  if r.status not in ('pending', 'finance_approved') then raise exception 'This requisition has already been decided.'; end if;

  select coalesce(sum(amount), 0) into orig_total from requisition_lines where requisition_id = p_id;
  this_total := round(orig_total * coalesce(r.exchange_rate, 1), 2);
  if r.project_id is null then return jsonb_build_object('has_project', false, 'this_total', orig_total, 'original_currency', r.currency); end if;
  select * into proj from projects where id = r.project_id;
  rate_missing := r.currency is not null and upper(r.currency) <> upper(proj.currency) and r.exchange_rate is null;

  select coalesce(sum(x), 0) into budget from budget_lines b cross join lateral unnest(b.amounts) as x where b.project_id = r.project_id;
  select coalesce((select sum(est_cost) from travel_requests where project_id = r.project_id and status = 'approved'), 0)
       + coalesce((select sum(amount) from expense_claims where project_id = r.project_id and status = 'approved'), 0) into spent;
  select coalesce(sum(l.amount * coalesce(q.exchange_rate, 1)), 0) into cleared
    from requisitions q join requisition_lines l on l.requisition_id = q.id
   where q.project_id = r.project_id and q.status = 'finance_approved' and q.id <> p_id;
  select count(distinct q.id), coalesce(sum(l.amount * coalesce(q.exchange_rate, 1)), 0) into waiting_n, waiting_total
    from requisitions q join requisition_lines l on l.requisition_id = q.id
   where q.project_id = r.project_id and q.status = 'pending' and q.id <> p_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'section', b.section, 'activity', b.activity, 'line', b.line,
      'budget', (select coalesce(sum(x), 0) from unnest(b.amounts) as x),
      'approved', coalesce((select sum(l.amount * coalesce(q.exchange_rate, 1)) from requisitions q join requisition_lines l on l.requisition_id = q.id where q.budget_line_id = b.id and q.status = 'approved'), 0),
      'cleared', coalesce((select sum(l.amount * coalesce(q.exchange_rate, 1)) from requisitions q join requisition_lines l on l.requisition_id = q.id where q.budget_line_id = b.id and q.status = 'finance_approved' and q.id <> p_id), 0)
    ) order by b.sort, b.line), '[]'::jsonb) into lines
    from budget_lines b where b.project_id = r.project_id;

  return jsonb_build_object(
    'has_project', true, 'project_code', proj.code, 'currency', proj.currency,
    'has_budget', jsonb_array_length(lines) > 0,
    'budget', budget, 'spent', spent, 'cleared', cleared, 'waiting_n', waiting_n, 'waiting_total', waiting_total,
    'this_total', this_total, 'original_total', orig_total, 'original_currency', r.currency, 'rate', r.exchange_rate,
    'rate_missing', rate_missing, 'line_id', r.budget_line_id, 'lines', lines);
end $$;
revoke all on function requisition_budget_check(uuid) from public, anon;
grant execute on function requisition_budget_check(uuid) to authenticated;
