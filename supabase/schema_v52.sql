-- schema_v52.sql — a new role: Programme manager. Run once after v51.
--
-- Adds 'programme_manager' to the roles a person can hold. It is chosen like any other role when inviting staff or changing a
-- person's roles (Admin). Both role constraints are re-created: profiles.roles (the list) and profiles.role (the main role,
-- which is always the first of the list), because either one would otherwise refuse the new name.
-- The role gives standard staff access plus a place at the top of the list when a programme lead is chosen. What a programme
-- lead can see and edit comes from being named lead of a programme (schema_v50, v51), not from this role. Safe to run again.

alter table profiles drop constraint if exists profiles_role_check;
alter table profiles add constraint profiles_role_check check (role in
  ('project_manager','programme_manager','project_officer','communications','executive_director','me_officer','me_manager','it_admin','finance'));

alter table profiles drop constraint if exists profiles_roles_check;
alter table profiles add constraint profiles_roles_check check (
  cardinality(roles) >= 1
  and roles <@ array['project_manager','programme_manager','project_officer','communications','executive_director','me_officer','me_manager','it_admin','finance']::text[]
);
