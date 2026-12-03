-- Step: import a complete project backup (made by "Export backup" on the Projects page).
-- Run in the SQL Editor after schema_v15.sql. Nothing else needs to change.
--
-- p_bundle holds the project's framework, indicators (with reference sheets and approved values),
-- workplan, budget lines and milestones, linked to each other by "key" values instead of database ids,
-- so the same file can create a brand-new project or replace the contents of an existing one.
-- Everything is saved, or nothing is.
create or replace function import_project_bundle(p_project uuid, p_bundle jsonb, p_replace boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  n jsonb; i jsonb; v jsonb; new_id uuid; node_ids jsonb := '{}'::jsonb; ind_ids jsonb := '{}'::jsonb;
  n_nodes int := 0; n_inds int := 0; n_vals int := 0; n_w int := 0; n_b int := 0; n_m int := 0; n_s int := 0;
begin
  if not can_edit_frameworks() then raise exception 'Not allowed to import a project'; end if;
  if not exists (select 1 from projects where id = p_project) then raise exception 'Project not found'; end if;

  if p_replace then
    delete from milestones where project_id = p_project;
    delete from workplan_items where project_id = p_project;
    delete from budget_lines where project_id = p_project;
    delete from indicators where project_id = p_project;        -- also removes their values and reference sheets
    delete from framework_nodes where project_id = p_project;
  elsif exists (select 1 from indicators where project_id = p_project)
     or exists (select 1 from framework_nodes where project_id = p_project) then
    raise exception 'This project already has a framework or indicators. Choose replace, or import into an empty project.';
  end if;

  -- framework items (parents are listed before their children)
  for n in select * from jsonb_array_elements(coalesce(p_bundle->'nodes', '[]'::jsonb)) loop
    insert into framework_nodes (project_id, parent_id, level, code, title, description, assumptions, means_of_verification)
    values (p_project,
            case when n->>'parent' is null then null else (node_ids->>(n->>'parent'))::uuid end,
            case when n->>'level' = 'goal' then 'impact' else n->>'level' end,
            n->>'code', n->>'title', nullif(n->>'description',''), nullif(n->>'assumptions',''), nullif(n->>'means_of_verification',''))
    returning id into new_id;
    node_ids := node_ids || jsonb_build_object(n->>'key', new_id);
    n_nodes := n_nodes + 1;
  end loop;

  -- indicators, their reference sheets and approved values
  for i in select * from jsonb_array_elements(coalesce(p_bundle->'indicators', '[]'::jsonb)) loop
    insert into indicators (project_id, framework_node_id, code, name, unit, baseline, target, frequency, aggregation,
                            data_source, disaggregation, means_of_verification, assumptions)
    values (p_project,
            case when i->>'node' is null then null else (node_ids->>(i->>'node'))::uuid end,
            nullif(i->>'code',''), i->>'name', nullif(i->>'unit',''),
            nullif(i->>'baseline','')::numeric, nullif(i->>'target','')::numeric,
            coalesce(nullif(i->>'frequency',''), 'quarterly'), coalesce(nullif(i->>'aggregation',''), 'sum'),
            nullif(i->>'data_source',''), nullif(i->>'disaggregation',''),
            nullif(i->>'means_of_verification',''), nullif(i->>'assumptions',''))
    returning id into new_id;
    ind_ids := ind_ids || jsonb_build_object(i->>'key', new_id);
    n_inds := n_inds + 1;

    if i->'sheet' is not null and jsonb_typeof(i->'sheet') = 'object' then
      insert into indicator_reference_sheets (indicator_id, definition, rationale, numerator, denominator, calculation,
        unit_of_measure, data_source, collection_method, collected_by, reporting_frequency, disaggregation,
        baseline_note, target_note, quality_notes, interpretation)
      values (new_id, i->'sheet'->>'definition', i->'sheet'->>'rationale', i->'sheet'->>'numerator', i->'sheet'->>'denominator',
        i->'sheet'->>'calculation', i->'sheet'->>'unit_of_measure', i->'sheet'->>'data_source', i->'sheet'->>'collection_method',
        i->'sheet'->>'collected_by', i->'sheet'->>'reporting_frequency', i->'sheet'->>'disaggregation',
        i->'sheet'->>'baseline_note', i->'sheet'->>'target_note', i->'sheet'->>'quality_notes', i->'sheet'->>'interpretation');
      n_s := n_s + 1;
    end if;

    for v in select * from jsonb_array_elements(coalesce(i->'values', '[]'::jsonb)) loop
      insert into indicator_values (indicator_id, period, value, status, entered_by)
      values (new_id, (v->>'period')::date, (v->>'value')::numeric, 'approved',
              (select id from profiles where id = nullif(v->>'entered_by','')::uuid));
      n_vals := n_vals + 1;
    end loop;
  end loop;

  insert into workplan_items (project_id, section, activity, ref, description, person, organisation, periods, reallocated, risk, mitigation, sort)
  select p_project, w.section, w.activity, w.ref, w.description, w.person, w.organisation,
         array(select x::int from jsonb_array_elements_text(coalesce(w.periods, '[]'::jsonb)) as t(x)),
         array(select x::int from jsonb_array_elements_text(coalesce(w.reallocated, '[]'::jsonb)) as t(x)),
         w.risk, w.mitigation, coalesce(w.sort, 0)
  from jsonb_to_recordset(coalesce(p_bundle->'workplan', '[]'::jsonb))
       as w(section text, activity text, ref text, description text, person text, organisation text,
            periods jsonb, reallocated jsonb, risk text, mitigation text, sort int);
  get diagnostics n_w = row_count;

  insert into budget_lines (project_id, section, activity, line, organisation, country, amounts, notes, sort)
  select p_project, b.section, b.activity, b.line, b.organisation, b.country,
         array(select x::numeric from jsonb_array_elements_text(coalesce(b.amounts, '[]'::jsonb)) with ordinality as t(x, k) order by k),
         b.notes, coalesce(b.sort, 0)
  from jsonb_to_recordset(coalesce(p_bundle->'budget', '[]'::jsonb))
       as b(section text, activity text, line text, organisation text, country text, amounts jsonb, notes text, sort int);
  get diagnostics n_b = row_count;

  insert into milestones (project_id, indicator_id, indicator_code, period, slot, milestone, means_of_verification, sort)
  select p_project,
         case when m.indicator is null then null else (ind_ids->>m.indicator)::uuid end,
         coalesce(nullif(m.indicator_code, ''), 'General'), m.period, coalesce(nullif(m.slot, ''), 'required'),
         m.milestone, m.means_of_verification, coalesce(m.sort, m.period)
  from jsonb_to_recordset(coalesce(p_bundle->'milestones', '[]'::jsonb))
       as m(indicator text, indicator_code text, period int, slot text, milestone text, means_of_verification text, sort int);
  get diagnostics n_m = row_count;

  return jsonb_build_object('nodes', n_nodes, 'indicators', n_inds, 'values', n_vals, 'sheets', n_s,
                            'workplan', n_w, 'budget', n_b, 'milestones', n_m);
end $$;
grant execute on function import_project_bundle(uuid, jsonb, boolean) to authenticated;
