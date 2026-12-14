-- schema_v51.sql — a programme lead can edit their own programme's results. Run once after v50.
--
-- The lead named on a programme (Projects, Programmes) can now, for that programme only:
--   * add, edit and delete its programme outcomes and programme indicators, and
--   * link its projects' outcomes and indicators to them (and unlink), without being able to edit the projects' frameworks.
-- Everything else is unchanged. A lead still cannot edit a project's own results framework, the programme's name, goal or
-- lead (IT and the executive director do that), or any other programme. Change the lead and these rights move with it.
-- Safe to run again.

create or replace function is_programme_lead(p uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from programmes where id = p and lead_id = auth.uid());
$$;
revoke execute on function is_programme_lead(uuid) from public, anon;
grant execute on function is_programme_lead(uuid) to authenticated;

-- Programme outcomes and indicators: results editors, or the lead of that programme.
drop policy if exists "programme outcomes write" on programme_outcomes;
create policy "programme outcomes write" on programme_outcomes for all
  using (can_edit_frameworks() or is_programme_lead(programme_id))
  with check (can_edit_frameworks() or is_programme_lead(programme_id));

drop policy if exists "programme indicators write" on programme_indicators;
create policy "programme indicators write" on programme_indicators for all
  using (can_edit_frameworks() or is_programme_lead(programme_id))
  with check (can_edit_frameworks() or is_programme_lead(programme_id));

-- Linking changes one column on a project's own rows, which a lead cannot otherwise edit, so it goes through these two
-- functions. Each changes only that column, and only for a project the person can see and either may edit frameworks for
-- or is the lead of the project's programme. The checks from v48 and v49 (same programme, same unit) still apply.
create or replace function set_outcome_programme_link(p_node uuid, p_outcome uuid) returns void
language plpgsql security definer set search_path = public as $$
declare proj uuid; prog uuid;
begin
  select n.project_id, pr.programme_id into proj, prog
    from framework_nodes n join projects pr on pr.id = n.project_id where n.id = p_node;
  if proj is null then raise exception 'That result was not found.'; end if;
  if not (can_see_project(proj) and (can_edit_frameworks() or is_programme_lead(prog))) then
    raise exception 'You cannot link this project''s results to the programme.';
  end if;
  update framework_nodes set programme_outcome_id = p_outcome where id = p_node;
end $$;
revoke execute on function set_outcome_programme_link(uuid, uuid) from public, anon;
grant execute on function set_outcome_programme_link(uuid, uuid) to authenticated;

create or replace function set_indicator_programme_link(p_ind uuid, p_pi uuid) returns void
language plpgsql security definer set search_path = public as $$
declare proj uuid; prog uuid;
begin
  select i.project_id, pr.programme_id into proj, prog
    from indicators i join projects pr on pr.id = i.project_id where i.id = p_ind;
  if proj is null then raise exception 'That indicator was not found.'; end if;
  if not (can_see_project(proj) and (can_edit_frameworks() or is_programme_lead(prog))) then
    raise exception 'You cannot link this project''s indicators to the programme.';
  end if;
  update indicators set programme_indicator_id = p_pi where id = p_ind;
end $$;
revoke execute on function set_indicator_programme_link(uuid, uuid) from public, anon;
grant execute on function set_indicator_programme_link(uuid, uuid) to authenticated;
