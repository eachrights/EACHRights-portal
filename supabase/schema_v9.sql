-- Step: donor-specific project plans (workplan, budget lines, milestones) and the donor import.
-- Run in the SQL Editor after schema_v8.sql.

-- 1. Donors and their indicator libraries ------------------------------------------------
create table if not exists donors (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  period_months int not null default 6,      -- length of one reporting period
  currency text not null default 'GBP',      -- currency the donor budgets in
  min_indicators int,
  max_indicators int,
  min_core int,                              -- minimum number of "core" indicators
  own_code_prefix text                       -- prefix for the grantee's own indicators
);
create table if not exists donor_indicators (
  id uuid primary key default gen_random_uuid(),
  donor_id uuid not null references donors(id) on delete cascade,
  code text not null,
  group_name text,
  definition text not null,
  is_core boolean not null default false,
  unique (donor_id, code)
);

alter table projects add column if not exists donor_id uuid references donors(id) on delete set null;
alter table indicators add column if not exists code text;

-- 2. Plan tables ------------------------------------------------------------------------
create table if not exists workplan_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  section text not null check (section in ('activity','me','os')),
  activity text,
  ref text,
  description text not null,
  person text,
  organisation text,
  periods int[] not null default '{}',        -- periods in which the sub-activity takes place
  reallocated int[] not null default '{}',    -- periods marked "Reallocated"
  risk text,
  mitigation text,
  sort int not null default 0
);
create table if not exists budget_lines (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  section text not null check (section in ('project_activities','staff_costs','monitoring','org_strengthening','indirect')),
  activity text,
  line text not null,
  organisation text,
  country text,
  amounts numeric[] not null default '{}',    -- one amount per period, in the donor's currency
  notes text,
  sort int not null default 0
);
create table if not exists milestones (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  indicator_id uuid references indicators(id) on delete set null,
  indicator_code text not null,
  period int not null,
  slot text not null check (slot in ('required','optional')),
  milestone text not null,
  means_of_verification text,
  sort int not null default 0
);
create index if not exists workplan_items_project_idx on workplan_items(project_id);
create index if not exists budget_lines_project_idx on budget_lines(project_id);
create index if not exists milestones_project_idx on milestones(project_id);

-- 3. Access -------------------------------------------------------------------------------
alter table donors enable row level security;
alter table donor_indicators enable row level security;
alter table workplan_items enable row level security;
alter table budget_lines enable row level security;
alter table milestones enable row level security;

drop policy if exists "donors read" on donors;
create policy "donors read" on donors for select using (auth.uid() is not null);
drop policy if exists "donors admin write" on donors;
create policy "donors admin write" on donors for all using (is_admin()) with check (is_admin());
drop policy if exists "donor indicators read" on donor_indicators;
create policy "donor indicators read" on donor_indicators for select using (auth.uid() is not null);
drop policy if exists "donor indicators admin write" on donor_indicators;
create policy "donor indicators admin write" on donor_indicators for all using (is_admin()) with check (is_admin());

drop policy if exists "workplan read" on workplan_items;
create policy "workplan read" on workplan_items for select using (auth.uid() is not null);
drop policy if exists "workplan write" on workplan_items;
create policy "workplan write" on workplan_items for all using (can_edit_frameworks()) with check (can_edit_frameworks());

drop policy if exists "milestones read" on milestones;
create policy "milestones read" on milestones for select using (auth.uid() is not null);
drop policy if exists "milestones write" on milestones;
create policy "milestones write" on milestones for all using (can_edit_frameworks()) with check (can_edit_frameworks());

-- Budget lines are visible only to roles that can see project costs.
drop policy if exists "budget read" on budget_lines;
create policy "budget read" on budget_lines for select using (can_view_costs() or can_edit_frameworks());
drop policy if exists "budget write" on budget_lines;
create policy "budget write" on budget_lines for all using (can_edit_frameworks()) with check (can_edit_frameworks());

grant select on donors, donor_indicators to authenticated;
grant insert, update, delete on donors, donor_indicators to authenticated;
grant select, insert, update, delete on workplan_items, budget_lines, milestones to authenticated;

-- 4. Atomic import: everything is saved, or nothing is -----------------------------------
-- p_plan = {"workplan": [...], "budget": [...], "milestones": [...]} as produced by the portal's importer.
-- Indicators are matched by code, so existing indicator values are never deleted.
create or replace function import_project_plan(p_project uuid, p_plan jsonb, p_replace boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n_w int; n_b int; n_m int;
begin
  if not can_edit_frameworks() then raise exception 'Not allowed to import a project plan'; end if;
  if not exists (select 1 from projects where id = p_project) then raise exception 'Project not found'; end if;

  if p_replace then
    delete from milestones where project_id = p_project;
    delete from workplan_items where project_id = p_project;
    delete from budget_lines where project_id = p_project;
  end if;

  insert into workplan_items (project_id, section, activity, ref, description, person, organisation, periods, reallocated, risk, mitigation, sort)
  select p_project, w.section, w.activity, w.ref, w.description, w.person, w.organisation,
         array(select v::int from jsonb_array_elements_text(coalesce(w.periods, '[]'::jsonb)) as t(v)),
         array(select v::int from jsonb_array_elements_text(coalesce(w.reallocated, '[]'::jsonb)) as t(v)),
         w.risk, w.mitigation, coalesce(w.sort, 0)
  from jsonb_to_recordset(coalesce(p_plan->'workplan', '[]'::jsonb))
       as w(section text, activity text, ref text, description text, person text, organisation text,
            periods jsonb, reallocated jsonb, risk text, mitigation text, sort int);
  get diagnostics n_w = row_count;

  insert into budget_lines (project_id, section, activity, line, organisation, country, amounts, notes, sort)
  select p_project, b.section, b.activity, b.line, b.organisation, b.country,
         array(select v::numeric from jsonb_array_elements_text(coalesce(b.amounts, '[]'::jsonb)) with ordinality as t(v, i) order by i),
         b.notes, coalesce(b.sort, 0)
  from jsonb_to_recordset(coalesce(p_plan->'budget', '[]'::jsonb))
       as b(section text, activity text, line text, organisation text, country text, amounts jsonb, notes text, sort int);
  get diagnostics n_b = row_count;

  -- one project indicator per milestone indicator code (created only if missing)
  insert into indicators (project_id, code, name)
  select p_project, i.code, i.code || ': ' || i.definition
  from (select distinct on (m.code) m.code, m.definition
        from jsonb_to_recordset(coalesce(p_plan->'milestones', '[]'::jsonb))
             as m(code text, definition text, period int, slot text, milestone text, mov text, sort int)
        order by m.code) i
  where not exists (select 1 from indicators x where x.project_id = p_project and x.code = i.code);

  insert into milestones (project_id, indicator_id, indicator_code, period, slot, milestone, means_of_verification, sort)
  select p_project,
         (select x.id from indicators x where x.project_id = p_project and x.code = m.code limit 1),
         m.code, m.period, m.slot, m.milestone, m.mov, coalesce(m.sort, 0)
  from jsonb_to_recordset(coalesce(p_plan->'milestones', '[]'::jsonb))
       as m(code text, definition text, period int, slot text, milestone text, mov text, sort int);
  get diagnostics n_m = row_count;

  return jsonb_build_object('workplan', n_w, 'budget', n_b, 'milestones', n_m);
end $$;
grant execute on function import_project_plan(uuid, jsonb, boolean) to authenticated;

-- 5. AmplifyChange: rules and indicator library (from the Project Planning Worksheet) ------
with d as (
  insert into donors (name, period_months, currency, min_indicators, max_indicators, min_core, own_code_prefix)
  values ('AmplifyChange', 6, 'GBP', 3, 5, 2, 'OX')
  on conflict (name) do update set period_months = excluded.period_months, currency = excluded.currency,
    min_indicators = excluded.min_indicators, max_indicators = excluded.max_indicators,
    min_core = excluded.min_core, own_code_prefix = excluded.own_code_prefix
  returning id
)
insert into donor_indicators (donor_id, code, group_name, definition, is_core) values
  ((select id from d), 'MB1.1a', 'MB1. Improved quality of data and analysis that allow advocates to use evidence to support their work', 'New evidence on SRHR generated and used for advocacy and policy engagement', true),
  ((select id from d), 'MB1.1b', 'MB1. Improved quality of data and analysis that allow advocates to use evidence to support their work', 'Existing evidence synthesised and used for advocacy and policy engagement', true),
  ((select id from d), 'MB1.2', 'MB1. Improved quality of data and analysis that allow advocates to use evidence to support their work', 'Improved quality, usefulness and impact of the research reported by stakeholders (e.g., advocates, policymakers, etc.)', false),
  ((select id from d), 'MB2.3', 'MB2. Increased participation and leadership of representatives from marginalised groups in networks or coalitions, such as people with disabilities, youth, minority ethnic groups, LGBTI, lower castes, refugees etc.', 'Percent of network/coalition members representing marginalised peoples', false),
  ((select id from d), 'MB2.4', 'MB2. Increased participation and leadership of representatives from marginalised groups in networks or coalitions, such as people with disabilities, youth, minority ethnic groups, LGBTI, lower castes, refugees etc.', 'Percent of leadership roles in network and coalitions held by members of marginalised groups', false),
  ((select id from d), 'MB3.1a', 'MB3. Strengthened capacity of CSOs to advocate for SRHR', 'AmplifyChange grantees strengthen their own organisational capacity', true),
  ((select id from d), 'MB3.1b', 'MB3. Strengthened capacity of CSOs to advocate for SRHR', 'AmplifyChange grantees provide support to other CSOs to strengthen their organisational capacity', true),
  ((select id from d), 'MB3.2', 'MB3. Strengthened capacity of CSOs to advocate for SRHR', 'Increased capacity to ensure the safety and security of human rights defenders and their organisations. This includes physical, psychological, and digital safety and security', false),
  ((select id from d), 'MB4.1', 'MB4. Strengthened collaboration among movement actors', 'New joint advocacy campaigns planned and implemented across AmplifyChange countries', false),
  ((select id from d), 'MB4.2', 'MB4. Strengthened collaboration among movement actors', 'Improved collaboration among activists and organizations at the grassroots level and through online platforms', false),
  ((select id from d), 'MB5.1', 'MB5. Increased engagement of potential allies across sectors and movements', 'Partnerships established with non-traditional SRHR allies (including: religious leaders, faith movements, youth groups, social justice / budget tracking / research / media organisations that don’t traditionally work in SRHR)', true),
  ((select id from d), 'MB6.1', 'MB6. Locally developed new ideas implemented, lessons learned shared', 'Lessons learnt gathered, disseminated and used by AmplifyChange grantees (including: AmplifyChange grantees generate lessons learned and use it to adapt activities; AmplifyChange grantees adapt activities based on lessons learnt from other grantees)', true),
  ((select id from d), 'PL0.1', 'PL0. Rigorous advocacy planning', 'AmplifyChange grantee undertakes rigorous advocacy planning and/or regular advocacy plan reviews (including policy mapping, audience analysis, decision-making pathways in order to structure and target advocacy activities logically) for SRHR policy change. NOTE: This is a mandatory indicator for any grantee who is working toward change in policies and laws', true),
  ((select id from d), 'PL1.1', 'PL1. Increased engagement and influence of CSOs on policy and budgetary process', 'Number and type of legislators, regulators, and other decision-makers increase engagement in SRHR', false),
  ((select id from d), 'PL1.2', 'PL1. Increased engagement and influence of CSOs on policy and budgetary process', 'Increased CSO participation in policy and budgetary processes (e.g. Joint Annual Reviews, development of health sector strategic plans, national delegations on the country''s SRHR commitments, etc.)', true),
  ((select id from d), 'PL1.3', 'PL1. Increased engagement and influence of CSOs on policy and budgetary process', 'Inclusion of CSO recommendations in policy and budgetary decisions/proposals/reviews', false),
  ((select id from d), 'PL1.4', 'PL1. Increased engagement and influence of CSOs on policy and budgetary process', 'Increased availability and/or accessibility of data on SRHR indicators disaggregated by marginalised populations released by Government HMIS', false),
  ((select id from d), 'PL2.1a', 'PL2. Changes in SRHR policies/laws/budget allocations', 'New national policy or law introduced or current national policy or law improved', true),
  ((select id from d), 'PL2.1b', 'PL2. Changes in SRHR policies/laws/budget allocations', 'Negative policy or law repealed', true),
  ((select id from d), 'PL2.1c', 'PL2. Changes in SRHR policies/laws/budget allocations', 'Maintain current law or prevent negative law from passage', true),
  ((select id from d), 'PL2.1d', 'PL2. Changes in SRHR policies/laws/budget allocations', 'Implementation of current law (including monitoring)', true),
  ((select id from d), 'PL2.1e', 'PL2. Changes in SRHR policies/laws/budget allocations', 'Budget allocation increased (including domestic resources mobilised to finance reproductive health services such as basket funding)', true),
  ((select id from d), 'AR0.1a', 'AR0. Increased access to resources and services', 'Increased number of new users of SRHR services / information / products (e.g. new users reaches by services, Comprehensive Sexuality Education, sanitary pads)', true),
  ((select id from d), 'AR0.1b', 'AR0. Increased access to resources and services', 'Improved quality of services/ information/ products (using recognised quality standard as defined in conjunction with CSO) (e.g. better quality youth friendly services)', true),
  ((select id from d), 'AR1.3', 'AR1. Expansion or improvement of SRHR services and/or information and/or products delivered by CSOs', 'Increased cost-effectiveness per quality and accessible services/ information/ products', false),
  ((select id from d), 'AR2.1', 'AR2. Strengthened multi-sector capacity and engagement (health, education, public institutions, private sector, etc.) for SRHR service delivery', 'Changes to national medical education curricula that includes in- and pre-service training on SRHR topics (e.g. family planning, abortion, post-abortion care, GBV, working with marginalised populations)', false),
  ((select id from d), 'AR2.2', 'AR2. Strengthened multi-sector capacity and engagement (health, education, public institutions, private sector, etc.) for SRHR service delivery', 'Number, type and level of institution implementing new mechanisms or practices to strengthen SRHR service, product and education delivery', false),
  ((select id from d), 'AR2.3', 'AR2. Strengthened multi-sector capacity and engagement (health, education, public institutions, private sector, etc.) for SRHR service delivery', 'Increased range (number of different types) of SRHR services/ information/ products available due to AmplifyChange grantee activity', true),
  ((select id from d), 'AR2.4', 'AR2. Strengthened multi-sector capacity and engagement (health, education, public institutions, private sector, etc.) for SRHR service delivery', 'Improved routine national data collection to reflect target population/themes', false),
  ((select id from d), 'SN1.1', 'SN1. Increased engagement among target populations to advocate for SRHR', 'Increased and more public support for SRHR, and less negative statements, from key influencers', true),
  ((select id from d), 'SN1.2', 'SN1. Increased engagement among target populations to advocate for SRHR', 'Men and boys increase their engagement to actively supporting SRHR', false),
  ((select id from d), 'SN1.3', 'SN1. Increased engagement among target populations to advocate for SRHR', 'Increased engagement amongst service providers to actively support SRHR for all populations, including the vulnerable and marginalised', true),
  ((select id from d), 'SN1.4', 'SN1. Increased engagement among target populations to advocate for SRHR', 'Changes in public opinion and action on SRHR topics NOTE: Please select this indicator ONLY if you have a sound methodology and budget to measure public opinion', false),
  ((select id from d), 'SN1.5a', 'SN1. Increased engagement among target populations to advocate for SRHR', 'Increased support from parents', false),
  ((select id from d), 'SN1.5b', 'SN1. Increased engagement among target populations to advocate for SRHR', 'Increased support from other family members', false),
  ((select id from d), 'SN1.5c', 'SN1. Increased engagement among target populations to advocate for SRHR', 'Increased support from teachers', false),
  ((select id from d), 'SN1.5d', 'SN1. Increased engagement among target populations to advocate for SRHR', 'Increased support from peers', false),
  ((select id from d), 'SN2.1', 'SN2. Increased media coverage of SRHR from a human rights perspective', 'Increased media coverage of SRHR demonstrating accurate and holistic understanding of SRHR topics from a human rights perspective. This includes media coverage that challenges discriminatory social norms and stereotypes. Note: Please select this indicator ONLY if you have a sound methodology and budget to conduct media content analysis', false),
  ((select id from d), 'IA1.1', 'IA1. Increased knowledge of SRHR as a human right amongst marginalised groups', 'Number and percentage of individuals amongst marginalised groups reached by the program have increased awareness of SRHR as a human right', true),
  ((select id from d), 'IA2.1', 'IA2. Individuals become empowered to claim their SRHR', 'Number and percentage of individuals reached by the program become empowered to claim their SRHR (e.g., reporting GBV cases, requesting services)', false),
  ((select id from d), 'IA3.1', 'IA3. Individuals increase their engagement in activism to advocate for SRHR, particularly from marginalised groups', 'Number of individuals from marginalised groups reached by the program become active in advocating for SRHR', true),
  ((select id from d), 'OX1.1', 'OX1. Other', 'Other', false),
  ((select id from d), 'OX1.2', 'OX1. Other', 'Other', false),
  ((select id from d), 'OX1.3', 'OX1. Other', 'Other', false)
on conflict (donor_id, code) do update set group_name = excluded.group_name, definition = excluded.definition, is_core = excluded.is_core;
