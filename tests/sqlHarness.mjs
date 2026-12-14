// Runs the real rule functions from supabase/*.sql in an in-memory Postgres (PGlite), so the tests check the SQL
// that ships, not a copy of it. Only the surroundings are stubbed: who is signed in, their role, and a few tables.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "supabase");

// Pulls one `create or replace function <name>(...) ... $$ ... $$;` block out of a migration file.
export function extractFunction(file, name) {
  const sql = readFileSync(join(dir, file), "utf8");
  const start = sql.search(new RegExp(`create or replace function ${name}\\s*\\(`));
  if (start < 0) throw new Error(`${name} not found in ${file}`);
  const open = sql.indexOf("$$", start);
  const close = sql.indexOf("$$", open + 2);
  return sql.slice(start, sql.indexOf(";", close) + 1);
}

// Pulls the part of a migration between `-- [[name]]` and `-- [[/name]]` (schema_v53.sql marks its tables, seed and functions this way).
export function extractSection(file, name) {
  const sql = readFileSync(join(dir, file), "utf8");
  const a = sql.indexOf(`-- [[${name}]]`), b = sql.indexOf(`-- [[/${name}]]`);
  if (a < 0 || b < 0) throw new Error(`section ${name} not found in ${file}`);
  return sql.slice(a, b);
}

// Pulls one `create trigger <name> ... ;` statement.
export function extractTrigger(file, name) {
  const sql = readFileSync(join(dir, file), "utf8");
  const m = sql.match(new RegExp(`create trigger ${name}[^;]*;`));
  if (!m) throw new Error(`trigger ${name} not found in ${file}`);
  return m[0];
}

// A fresh database with the stubs and the real functions loaded.
export async function freshDb() {
  const db = new PGlite();
  await db.exec(`
    create schema auth;
    -- The migrations grant to Supabase's roles; they have to exist for those statements to run.
    create role anon; create role authenticated;
    -- Who is "signed in" and their role are set per test with setUser().
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function my_role() returns text language sql stable as $$ select split_part(nullif(current_setting('test.role', true), ''), ',', 1) $$;
    -- A person can hold several roles: setUser(db, id, "finance,me_manager") gives both (schema_v39).
    create function my_roles() returns text[] language sql stable as $$
      select case when nullif(current_setting('test.role', true), '') is null then '{}'::text[] else string_to_array(current_setting('test.role', true), ',') end $$;
    create function can_see_project(p uuid) returns boolean language sql stable as $$ select true $$;

    create table profiles (id uuid primary key, full_name text, can_assign_roles boolean not null default false, role text default 'project_officer', roles text[] not null default '{project_officer}');
    create table projects (id uuid primary key default gen_random_uuid());
    create table indicators (id uuid primary key default gen_random_uuid(), project_id uuid references projects(id) on delete cascade);
    create table indicator_values (
      id uuid primary key default gen_random_uuid(), indicator_id uuid references indicators(id) on delete cascade,
      period date not null, value numeric not null default 0, status text not null default 'submitted');
    create table form_submissions (
      id uuid primary key default gen_random_uuid(), project_id uuid references projects(id) on delete set null,
      status text not null default 'submitted', created_at timestamptz not null default now());
    create table requisitions (
      id uuid primary key default gen_random_uuid(), user_id uuid, status text not null default 'pending',
      rejected_stage text, finance_id uuid, finance_decided_at timestamptz, finance_note text,
      approver_id uuid, decided_at timestamptz, decision_note text);
  `);
  // reporting_periods is created by schema_v31 itself; copy its table definition rather than restating it.
  const v31 = readFileSync(join(dir, "schema_v31.sql"), "utf8");
  await db.exec(v31.match(/create table if not exists reporting_periods \([\s\S]*?\n\);/)[0]);
  // The editable permission table (schema_v53): the real tables, the real starting content and the real helper functions that read it.
  // can_lock_periods(), can_unlock_periods() and the other can_*() helpers come from this section.
  for (const section of ["tables", "seed", "functions"]) await db.exec(extractSection("schema_v53.sql", section));
  // Roles that can be created (schema_v54): the role table, the check on who may be given a role, and the functions that manage roles.
  for (const section of ["roles", "profile-rules"]) await db.exec(extractSection("schema_v54.sql", section));
  await db.exec(`
    create trigger profiles_validate_roles before insert or update of role, roles on profiles for each row execute function validate_profile_roles();
    alter table role_permissions drop constraint role_permissions_role_check;
    alter table role_permissions add constraint role_permissions_role_fkey foreign key (role) references app_roles(key) on delete cascade;`);
  await db.exec(extractSection("schema_v54.sql", "role-functions"));
  // Extra permissions for one person (schema_v55): the table, and has_permission() counting it.
  for (const section of ["person-table", "person-functions"]) await db.exec(extractSection("schema_v55.sql", section));
  for (const [file, name] of [
    ["schema_v53.sql", "decide_requisition"], ["schema_v31.sql", "period_is_locked"],
  ]) await db.exec(extractFunction(file, name));
  for (const name of ["lock_period", "unlock_period", "guard_locked_value", "guard_locked_submission"]) await db.exec(extractFunction("schema_v31.sql", name));
  await db.exec(extractTrigger("schema_v31.sql", "indicator_values_guard_lock"));
  await db.exec(extractTrigger("schema_v31.sql", "form_submissions_guard_lock"));
  return db;
}

// Act as this person with this role (or several, separated by commas) for the next statements.
export async function setUser(db, id, role) {
  await db.exec(`select set_config('test.uid', '${id}', false), set_config('test.role', '${role}', false)`);
}

// Runs a statement and returns the error message if the database refused it, or null if it worked.
export async function refusal(db, sql, params) {
  try { await db.query(sql, params); return null; } catch (e) { return e.message; }
}

export const ids = {
  requester: "00000000-0000-0000-0000-000000000001",
  finance: "00000000-0000-0000-0000-000000000002",
  director: "00000000-0000-0000-0000-000000000003",
  manager: "00000000-0000-0000-0000-000000000004",
  it: "00000000-0000-0000-0000-000000000005",
};
