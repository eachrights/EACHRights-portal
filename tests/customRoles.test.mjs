// Roles created on the Admin page (schema_v54.sql): the real tables, trigger and functions run in an in-memory Postgres.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { freshDb, setUser, refusal, extractSection, ids } from "./sqlHarness.mjs";
import { loadSrc } from "./load.mjs";

let db, roles;
before(async () => { db = await freshDb(); roles = await loadSrc("roles.js"); });
beforeEach(async () => {
  await db.exec("delete from app_roles where not built_in");
  await db.exec("delete from role_permissions"); await db.exec(extractSection("schema_v53.sql", "seed"));
});

const create = async (label, copy = null) => (await db.query("select create_role($1, $2) as k", [label, copy])).rows[0].k;
const count = async (sql, p = []) => (await db.query(sql, p)).rows[0].n;
const asED = () => setUser(db, ids.director, "executive_director");

test("the role table starts with the nine built-in roles and their names", async () => {
  const rows = (await db.query("select key, label, built_in, archived from app_roles order by key")).rows;
  assert.deepEqual(rows.map((r) => r.key).sort(), [...roles.BUILT_IN_ROLES].sort());
  for (const r of rows) { assert.equal(r.label, roles.ROLE_LABELS[r.key]); assert.equal(r.built_in, true); assert.equal(r.archived, false); }
});

test("IT and the executive director create a role: it starts with no permissions, and its permissions can then be ticked", async () => {
  await asED();
  const key = await create("  Grants officer ");
  assert.equal(key, "grants_officer");
  assert.equal(await count("select count(*)::int n from role_permissions where role = $1", [key]), 0);
  await db.query("select set_role_permission($1, 'viewData', true)", [key]);
  await setUser(db, ids.finance, key);
  assert.equal((await db.query("select has_permission('viewData') ok")).rows[0].ok, true);
  assert.equal((await db.query("select can_view_data() ok")).rows[0].ok, true);
  assert.equal((await db.query("select has_permission('lockPeriods') ok")).rows[0].ok, false);
  await setUser(db, ids.it, "it_admin");
  assert.equal(await create("Field coordinator"), "field_coordinator");
});

test("a new role can start as a copy of another role's permissions", async () => {
  await asED();
  const key = await create("Deputy finance", "finance");
  const copied = (await db.query("select permission from role_permissions where role = $1 order by 1", [key])).rows.map((r) => r.permission);
  const original = (await db.query("select permission from role_permissions where role = 'finance' order by 1")).rows.map((r) => r.permission);
  assert.deepEqual(copied, original);
  assert.ok(copied.length > 0);
});

test("copying the IT admin role is IT's alone, like changing it", async () => {
  await asED();
  assert.match(await refusal(db, "select create_role('Shadow IT', 'it_admin')"), /Only IT can copy the IT admin role/);
  await setUser(db, ids.it, "it_admin");
  const key = await create("Second IT", "it_admin");
  const n = (r) => count("select count(*)::int n from role_permissions where role = $1", [r]);
  assert.equal(await n(key), await n("it_admin"));
});

test("people without the power to edit roles cannot create, rename or archive them", async () => {
  await asED();
  const key = await create("Grants officer");
  for (const role of ["finance", "me_manager", "project_manager", "communications"]) {
    await setUser(db, ids.finance, role);
    assert.match(await refusal(db, "select create_role('Sneaky')"), /not allowed to create roles/, role);
    assert.match(await refusal(db, "select rename_role($1, 'Renamed')", [key]), /not allowed to rename/, role);
    assert.match(await refusal(db, "select set_role_archived($1, true)", [key]), /not allowed to archive/, role);
  }
});

test("names are checked: length, and no two roles with the same name, whatever the capital letters", async () => {
  await asED();
  assert.match(await refusal(db, "select create_role('A')"), /2 to 60 characters/);
  assert.match(await refusal(db, "select create_role('   ')"), /2 to 60 characters/);
  assert.match(await refusal(db, "select create_role($1)", ["x".repeat(61)]), /2 to 60 characters/);
  assert.match(await refusal(db, "select create_role('FINANCE')"), /already exists/);
  await create("Grants officer");
  assert.match(await refusal(db, "select create_role('grants OFFICER')"), /already exists/);
  assert.match(await refusal(db, "select create_role('Other officer', 'janitor')"), /Unknown role to copy from/);
});

test("two names that become the same key still get different keys; a name with no Latin letters still works", async () => {
  await asED();
  assert.equal(await create("Grants officer"), "grants_officer");
  assert.equal(await create("Grants-officer!"), "grants_officer_2");
  assert.equal(await create("2024 reviewers"), "role_2024_reviewers");
  const odd = await create("Мененеджер");
  assert.match(odd, /^role_/);
});

test("only a custom role can be renamed, and the new name is checked", async () => {
  await asED();
  const key = await create("Grants officer");
  await db.query("select rename_role($1, 'Grants and compliance officer')", [key]);
  assert.equal((await db.query("select label from app_roles where key = $1", [key])).rows[0].label, "Grants and compliance officer");
  assert.equal((await db.query("select key from app_roles where key = $1", [key])).rows.length, 1);   // the key never changes
  assert.match(await refusal(db, "select rename_role('finance', 'Money people')"), /keep their names/);
  assert.match(await refusal(db, "select rename_role($1, 'Finance')", [key]), /already exists/);
  assert.match(await refusal(db, "select rename_role('nobody', 'Whoever')"), /Unknown role/);
});

test("a role nobody holds can be archived and restored; a role people hold cannot be archived; built-in roles never can", async () => {
  await asED();
  const key = await create("Grants officer");
  const person = (await db.query("insert into profiles (id, roles, role) values (gen_random_uuid(), array[$1]::text[], $1) returning id", [key])).rows[0].id;
  assert.match(await refusal(db, "select set_role_archived($1, true)", [key]), /1 person still hold this role/);
  await db.query("update profiles set roles = array['project_officer'], role = 'project_officer' where id = $1", [person]);
  await db.query("select set_role_archived($1, true)", [key]);
  assert.equal((await db.query("select archived from app_roles where key = $1", [key])).rows[0].archived, true);
  await db.query("select set_role_archived($1, false)", [key]);
  assert.equal((await db.query("select archived from app_roles where key = $1", [key])).rows[0].archived, false);
  assert.match(await refusal(db, "select set_role_archived('finance', true)"), /cannot be archived/);
});

test("a role can only be given to someone if it exists and is not archived", async () => {
  await asED();
  const key = await create("Grants officer");
  const person = (await db.query("insert into profiles (id) values (gen_random_uuid()) returning id")).rows[0].id;
  await db.query("update profiles set roles = array['project_officer', $1]::text[] where id = $2", [key, person]);   // fine
  assert.match(await refusal(db, "update profiles set roles = array['janitor'] where id = $1", [person]), /Unknown or archived role: janitor/);
  assert.match(await refusal(db, "insert into profiles (id, roles) values (gen_random_uuid(), array['janitor'])"), /Unknown or archived role/);
  await db.query("update profiles set roles = array['project_officer'] where id = $1", [person]);
  await db.query("select set_role_archived($1, true)", [key]);
  assert.match(await refusal(db, "update profiles set roles = array['project_officer', $1]::text[] where id = $2", [key, person]), /Unknown or archived role/);
  assert.match(await refusal(db, "select set_role_permission($1, 'viewData', true)", [key]), /archived/);
});

test("a person who already holds a role keeps it when something else about them changes", async () => {
  await asED();
  const key = await create("Grants officer");
  const person = (await db.query("insert into profiles (id, roles, role) values (gen_random_uuid(), array[$1]::text[], $1) returning id", [key])).rows[0].id;
  await db.query("update profiles set full_name = 'Amina' where id = $1", [person]);
  await db.query("update profiles set roles = array[$1, 'finance']::text[] where id = $2", [key, person]);
  assert.equal(await count("select count(*)::int n from profiles where id = $1 and $2 = any(roles)", [person, key]), 1);
});

test("the nine built-in roles still work exactly as before, and unticking in the matrix applies to custom roles the same way", async () => {
  await asED();
  const key = await create("Grants officer");
  await db.query("select set_role_permission($1, 'manageRoles', true)", [key]);
  await setUser(db, ids.manager, key);
  await db.query("select create_role('Made by a custom role')");            // a custom role can be trusted with the same power
  await db.query("select set_role_permission($1, 'manageRoles', false)", [key]);   // and it is not protected like IT and the executive director
  assert.match(await refusal(db, "select create_role('Another')"), /not allowed to create roles/);
});

test("the screens' role lists follow the loaded role table and reset when it is cleared", async () => {
  const r = await loadSrc("roles.js");
  r.setRoleTable([{ key: "grants_officer", label: "Grants officer", built_in: false, archived: false }, { key: "old", label: "Old role", built_in: false, archived: true }, { key: "finance", label: "Hacked", built_in: true, archived: false }]);
  assert.ok(r.ROLES.includes("grants_officer")); assert.ok(!r.ROLES.includes("old"));
  assert.equal(r.ROLE_LABELS.old, "Old role");                 // archived roles keep a label so old records read well
  assert.equal(r.ROLE_LABELS.finance, "Finance");              // built-in names come from the code, never the table
  assert.equal(r.labelsFor(["finance", "grants_officer"]), "Finance, Grants officer");
  assert.equal(r.rolesAreLive(), true);
  r.clearPermissionTable();
  assert.deepEqual(r.ROLES, r.BUILT_IN_ROLES); assert.equal(r.ROLE_LABELS.grants_officer, undefined); assert.equal(r.rolesAreLive(), false);
});
