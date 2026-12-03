-- Step: donor-template frameworks, assumptions and means of verification, indicator reference sheets,
-- and framework version history with sign-off. Run in the SQL Editor after schema_v10.sql.

-- 1. Who may sign off a framework change ---------------------------------------------------
-- Editing stays with can_edit_frameworks(). Signing off is narrower, and nobody signs off their own submission.
create or replace function can_signoff_frameworks() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('me_manager','executive_director'), false);
$$;

-- 2. Assumptions and means of verification on every framework item and indicator ------------
alter table framework_nodes
  add column if not exists assumptions text,
  add column if not exists means_of_verification text;
alter table indicators
  add column if not exists means_of_verification text,
  add column if not exists assumptions text;

-- 3. Donor rules: some donors only accept indicators from their own library -------------------
alter table donors add column if not exists library_only boolean not null default false;
update donors set library_only = true where name = 'AmplifyChange';   -- own-prefix (OX) codes stay allowed

-- Indicators remember which library entry they came from (the code already exists since v9)
alter table indicators add column if not exists donor_indicator_id uuid references donor_indicators(id) on delete set null;

-- Framework editors (not only IT) may now add indicators and edit their details, because the library rule below
-- keeps them to the donor's list. Deleting indicators stays with IT, since it deletes their data.
drop policy if exists "indicators editor insert" on indicators;
create policy "indicators editor insert" on indicators for insert with check (can_edit_frameworks());
drop policy if exists "indicators editor update" on indicators;
create policy "indicators editor update" on indicators for update using (can_edit_frameworks()) with check (can_edit_frameworks());

-- Library rule: where the donor only accepts its own indicators, non-admins must use a library code
-- (or the donor's own-indicator prefix). IT admins can always set up anything.
create or replace function enforce_donor_library() returns trigger language plpgsql security definer set search_path = public as $$
declare d donors%rowtype;
begin
  if is_admin() then return new; end if;
  select dn.* into d from projects p join donors dn on dn.id = p.donor_id where p.id = new.project_id;
  if not found or not d.library_only then return new; end if;
  if tg_op = 'UPDATE' and new.code is not distinct from old.code then return new; end if;   -- unchanged code: allow other edits
  if new.code is null or new.code = '' then
    raise exception '% only accepts indicators from its library. Pick one from the library instead of writing your own.', d.name;
  end if;
  if exists (select 1 from donor_indicators where donor_id = d.id and code = new.code) then return new; end if;
  if d.own_code_prefix is not null and new.code like d.own_code_prefix || '%' then return new; end if;
  raise exception 'The code % is not in %''s indicator library.', new.code, d.name;
end $$;
drop trigger if exists indicators_donor_library on indicators;
create trigger indicators_donor_library before insert or update of code, project_id on indicators
  for each row execute function enforce_donor_library();

-- 4. Indicator reference sheets (one per indicator) -------------------------------------------
create table if not exists indicator_reference_sheets (
  indicator_id uuid primary key references indicators(id) on delete cascade,
  definition text,                -- precise meaning, including key terms
  rationale text,                 -- why this indicator, what it tells us
  numerator text,
  denominator text,
  calculation text,               -- formula or counting rule
  unit_of_measure text,
  data_source text,
  collection_method text,
  collected_by text,              -- role or person responsible
  reporting_frequency text,
  disaggregation text,
  baseline_note text,             -- how and when the baseline was set
  target_note text,               -- how the target was set
  quality_notes text,             -- known limitations, data quality checks
  interpretation text,            -- direction of change, how to read results
  updated_by uuid references profiles(id),
  updated_at timestamptz not null default now()
);
alter table indicator_reference_sheets enable row level security;
drop policy if exists "sheets read" on indicator_reference_sheets;
create policy "sheets read" on indicator_reference_sheets for select using (auth.uid() is not null);
drop policy if exists "sheets write" on indicator_reference_sheets;
create policy "sheets write" on indicator_reference_sheets for all
  using (can_edit_frameworks()) with check (can_edit_frameworks());
grant select, insert, update, delete on indicator_reference_sheets to authenticated;

create or replace function touch_reference_sheet() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists reference_sheet_touch on indicator_reference_sheets;
create trigger reference_sheet_touch before insert or update on indicator_reference_sheets
  for each row execute function touch_reference_sheet();

-- 5. Framework templates (a donor's logframe structure that new projects start from) -----------
create table if not exists framework_templates (
  id uuid primary key default gen_random_uuid(),
  donor_id uuid references donors(id) on delete set null,
  name text not null,
  description text,
  -- {"nodes":[{"key":"1","parent":null,"level":"goal","code":"G1","title":"...","assumptions":"...","means_of_verification":"...",
  --            "indicators":[{"code":"MB1.1a","name":"...","unit":"...","target":null}]}]}
  structure jsonb not null,
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);
alter table framework_templates enable row level security;
drop policy if exists "templates read" on framework_templates;
create policy "templates read" on framework_templates for select using (auth.uid() is not null);
drop policy if exists "templates write" on framework_templates;
create policy "templates write" on framework_templates for all
  using (can_edit_frameworks()) with check (can_edit_frameworks());
grant select, insert, update, delete on framework_templates to authenticated;

-- 6. Version history with sign-off -----------------------------------------------------------
-- A version is a frozen copy (snapshot) of the framework and its indicators. Versions are created and
-- decided only through the two functions below, so nobody can edit history or sign off their own change.
create table if not exists framework_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  version_no int not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','superseded')),
  change_summary text not null,
  snapshot jsonb not null,
  submitted_by uuid references profiles(id) default auth.uid(),
  submitted_at timestamptz not null default now(),
  decided_by uuid references profiles(id),
  decided_at timestamptz,
  decision_note text,
  unique (project_id, version_no)
);
create index if not exists framework_versions_project_idx on framework_versions(project_id, version_no desc);
-- only one version can wait for sign-off at a time
create unique index if not exists framework_versions_one_pending on framework_versions(project_id) where status = 'pending';

alter table framework_versions enable row level security;
drop policy if exists "versions read" on framework_versions;
create policy "versions read" on framework_versions for select using (auth.uid() is not null);
-- no insert/update/delete policies: history is changed only by the functions below
grant select on framework_versions to authenticated;

-- Current state of a project's framework, as plain data. Callable by anyone who can read frameworks.
create or replace function framework_snapshot(p_project uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'nodes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', n.id, 'parent_id', n.parent_id, 'level', n.level, 'code', n.code, 'title', n.title,
        'assumptions', n.assumptions, 'means_of_verification', n.means_of_verification) order by n.code, n.created_at)
      from framework_nodes n where n.project_id = p_project), '[]'::jsonb),
    'indicators', coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'code', i.code, 'name', i.name, 'unit', i.unit, 'baseline', i.baseline, 'target', i.target,
        'framework_node_id', i.framework_node_id, 'frequency', i.frequency, 'aggregation', i.aggregation,
        'data_source', i.data_source, 'disaggregation', i.disaggregation,
        'means_of_verification', i.means_of_verification, 'assumptions', i.assumptions,
        'definition', s.definition, 'calculation', s.calculation) order by i.code, i.name)
      from indicators i left join indicator_reference_sheets s on s.indicator_id = i.id
      where i.project_id = p_project), '[]'::jsonb)
  );
$$;
grant execute on function framework_snapshot(uuid) to authenticated;

-- Submit the framework as it stands now for sign-off.
create or replace function submit_framework_version(p_project uuid, p_summary text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_no int; v_id uuid;
begin
  if not can_edit_frameworks() then raise exception 'Not allowed to submit framework changes'; end if;
  if coalesce(trim(p_summary), '') = '' then raise exception 'Describe what changed and why'; end if;
  if exists (select 1 from framework_versions where project_id = p_project and status = 'pending') then
    raise exception 'A version is already waiting for sign-off. Ask for it to be decided or withdrawn first.';
  end if;
  select coalesce(max(version_no), 0) + 1 into v_no from framework_versions where project_id = p_project;
  insert into framework_versions (project_id, version_no, change_summary, snapshot)
  values (p_project, v_no, trim(p_summary), framework_snapshot(p_project))
  returning id into v_id;
  return v_id;
end $$;
grant execute on function submit_framework_version(uuid, text) to authenticated;

-- Approve or reject. The signer cannot be the person who submitted it.
create or replace function decide_framework_version(p_version uuid, p_approve boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v framework_versions%rowtype;
begin
  if not can_signoff_frameworks() then raise exception 'Not allowed to sign off framework versions'; end if;
  select * into v from framework_versions where id = p_version for update;
  if not found then raise exception 'Version not found'; end if;
  if v.status <> 'pending' then raise exception 'This version has already been decided'; end if;
  if v.submitted_by = auth.uid() then raise exception 'You cannot sign off a version you submitted yourself'; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Give a reason when rejecting'; end if;
  if p_approve then
    update framework_versions set status = 'superseded'
      where project_id = v.project_id and status = 'approved';
  end if;
  update framework_versions set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(p_note), '')
  where id = p_version;
end $$;
grant execute on function decide_framework_version(uuid, boolean, text) to authenticated;

-- The submitter can withdraw their own pending version.
create or replace function withdraw_framework_version(p_version uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from framework_versions
  where id = p_version and status = 'pending' and submitted_by = auth.uid();
  if not found then raise exception 'Only the person who submitted a pending version can withdraw it'; end if;
end $$;
grant execute on function withdraw_framework_version(uuid) to authenticated;

-- 7. Apply a framework template to a project (atomic) -----------------------------------------
-- p_structure = framework_templates.structure. Indicators are matched to the donor's library by code.
create or replace function apply_framework_structure(p_project uuid, p_structure jsonb, p_replace boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n jsonb; i jsonb; new_id uuid; ids jsonb := '{}'::jsonb; n_nodes int := 0; n_inds int := 0; lib_id uuid; donor uuid;
begin
  if not can_edit_frameworks() then raise exception 'Not allowed to change frameworks'; end if;
  if not exists (select 1 from projects where id = p_project) then raise exception 'Project not found'; end if;
  if p_replace then
    delete from framework_nodes where project_id = p_project;   -- indicators stay, just unlinked
  elsif exists (select 1 from framework_nodes where project_id = p_project) then
    raise exception 'This project already has a framework. Choose replace, or start from an empty project.';
  end if;
  select donor_id into donor from projects where id = p_project;

  -- nodes arrive parents-first
  for n in select * from jsonb_array_elements(coalesce(p_structure->'nodes', '[]'::jsonb)) loop
    insert into framework_nodes (project_id, parent_id, level, code, title, assumptions, means_of_verification)
    values (p_project,
            case when n->>'parent' is null then null else (ids->>(n->>'parent'))::uuid end,
            n->>'level', n->>'code', n->>'title', nullif(n->>'assumptions',''), nullif(n->>'means_of_verification',''))
    returning id into new_id;
    ids := ids || jsonb_build_object(n->>'key', new_id);
    n_nodes := n_nodes + 1;

    for i in select * from jsonb_array_elements(coalesce(n->'indicators', '[]'::jsonb)) loop
      lib_id := null;
      if donor is not null and nullif(i->>'code','') is not null then
        select id into lib_id from donor_indicators where donor_id = donor and code = i->>'code';
      end if;
      -- reuse an existing project indicator with the same code, otherwise create it
      update indicators set framework_node_id = new_id,
             means_of_verification = coalesce(nullif(i->>'means_of_verification',''), means_of_verification)
        where project_id = p_project and code is not null and code = i->>'code';
      if not found then
        insert into indicators (project_id, framework_node_id, code, name, unit, baseline, target, means_of_verification, donor_indicator_id)
        values (p_project, new_id, nullif(i->>'code',''), i->>'name', nullif(i->>'unit',''),
                nullif(i->>'baseline','')::numeric, nullif(i->>'target','')::numeric,
                nullif(i->>'means_of_verification',''), lib_id);
      end if;
      n_inds := n_inds + 1;
    end loop;
  end loop;
  return jsonb_build_object('nodes', n_nodes, 'indicators', n_inds);
end $$;
grant execute on function apply_framework_structure(uuid, jsonb, boolean) to authenticated;

-- 8. Indicator matrix import: one row per indicator with a linked result, a text baseline and milestones per period ----
-- p_items = [{"code":"PL1.2","definition":"...","type":"Core","node_id":"<uuid or null>","baseline":"text",
--             "milestones":[{"period":1,"milestone":"..."}]}]
-- Re-importing replaces that indicator's milestones; indicator values already entered are kept.
create or replace function import_indicator_matrix(p_project uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare it jsonb; ms jsonb; ind_id uuid; lib_id uuid; donor uuid; n_i int := 0; n_m int := 0; v_code text; base text; basenum numeric;
begin
  if not can_edit_frameworks() then raise exception 'Not allowed to change indicators'; end if;
  if not exists (select 1 from projects where id = p_project) then raise exception 'Project not found'; end if;
  select donor_id into donor from projects where id = p_project;

  for it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_code := nullif(trim(it->>'code'), '');
    if v_code is null then raise exception 'Every indicator row needs an indicator code'; end if;
    lib_id := null;
    if donor is not null then select id into lib_id from donor_indicators where donor_id = donor and donor_indicators.code = v_code; end if;
    base := nullif(trim(it->>'baseline'), '');
    basenum := case when base ~ '^-?[0-9]+(\.[0-9]+)?$' then base::numeric end;

    select id into ind_id from indicators where project_id = p_project and indicators.code = v_code limit 1;
    if ind_id is null then
      insert into indicators (project_id, code, name, framework_node_id, baseline, donor_indicator_id)
      values (p_project, v_code, v_code || ': ' || (it->>'definition'), nullif(it->>'node_id','')::uuid, basenum, lib_id)
      returning id into ind_id;
    else
      update indicators set framework_node_id = coalesce(nullif(it->>'node_id','')::uuid, framework_node_id),
             baseline = coalesce(basenum, baseline), donor_indicator_id = coalesce(donor_indicator_id, lib_id)
      where id = ind_id;
    end if;
    n_i := n_i + 1;

    insert into indicator_reference_sheets (indicator_id, definition, baseline_note)
    values (ind_id, it->>'definition', base)
    on conflict (indicator_id) do update
      set baseline_note = coalesce(excluded.baseline_note, indicator_reference_sheets.baseline_note),
          definition = coalesce(indicator_reference_sheets.definition, excluded.definition);

    delete from milestones where project_id = p_project and indicator_id = ind_id;
    for ms in select * from jsonb_array_elements(coalesce(it->'milestones', '[]'::jsonb)) loop
      insert into milestones (project_id, indicator_id, indicator_code, period, slot, milestone, sort)
      values (p_project, ind_id, v_code, (ms->>'period')::int, 'required', ms->>'milestone', (ms->>'period')::int);
      n_m := n_m + 1;
    end loop;
  end loop;
  return jsonb_build_object('indicators', n_i, 'milestones', n_m);
end $$;
grant execute on function import_indicator_matrix(uuid, jsonb) to authenticated;
