-- Step: framework becomes "Results": impact > outcome > output > activity > input.
-- Goal is renamed Impact, and Input is a new level under Activity. Run in the SQL Editor after schema_v11.sql.

-- 1. Allow the new levels, rename existing goals to impact -----------------------------------
alter table framework_nodes drop constraint if exists framework_nodes_level_check;
alter table framework_nodes drop constraint if exists goal_has_no_parent;
update framework_nodes set level = 'impact' where level = 'goal';
alter table framework_nodes add constraint framework_nodes_level_check
  check (level in ('impact','outcome','output','activity','input'));
alter table framework_nodes add constraint impact_has_no_parent
  check ((level = 'impact') = (parent_id is null));

-- 2. Keep saved templates and version snapshots readable (they store the level as text) -------
update framework_templates set structure = replace(structure::text, '"level": "goal"', '"level": "impact"')::jsonb
  where structure::text like '%"level": "goal"%';
-- Version snapshots are frozen records and are left as they were; the app reads "goal" as "impact".

-- 3. Templates that still say "goal" are accepted when applied ---------------------------------
create or replace function apply_framework_structure(p_project uuid, p_structure jsonb, p_replace boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n jsonb; i jsonb; new_id uuid; ids jsonb := '{}'::jsonb; n_nodes int := 0; n_inds int := 0; lib_id uuid; donor uuid;
begin
  if not can_edit_frameworks() then raise exception 'Not allowed to change frameworks'; end if;
  if not exists (select 1 from projects where id = p_project) then raise exception 'Project not found'; end if;
  if p_replace then
    delete from framework_nodes where project_id = p_project;
  elsif exists (select 1 from framework_nodes where project_id = p_project) then
    raise exception 'This project already has a framework. Choose replace, or start from an empty project.';
  end if;
  select donor_id into donor from projects where id = p_project;

  for n in select * from jsonb_array_elements(coalesce(p_structure->'nodes', '[]'::jsonb)) loop
    insert into framework_nodes (project_id, parent_id, level, code, title, assumptions, means_of_verification)
    values (p_project,
            case when n->>'parent' is null then null else (ids->>(n->>'parent'))::uuid end,
            case when n->>'level' = 'goal' then 'impact' else n->>'level' end,
            n->>'code', n->>'title', nullif(n->>'assumptions',''), nullif(n->>'means_of_verification',''))
    returning id into new_id;
    ids := ids || jsonb_build_object(n->>'key', new_id);
    n_nodes := n_nodes + 1;

    for i in select * from jsonb_array_elements(coalesce(n->'indicators', '[]'::jsonb)) loop
      lib_id := null;
      if donor is not null and nullif(i->>'code','') is not null then
        select id into lib_id from donor_indicators where donor_id = donor and code = i->>'code';
      end if;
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
