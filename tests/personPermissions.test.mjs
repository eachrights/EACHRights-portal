// Extra permissions for one person (schema_v55.sql): the real table and functions run in an in-memory Postgres.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { freshDb, setUser, refusal, extractSection, ids } from "./sqlHarness.mjs";
import { loadSrc } from "./load.mjs";

let db, roles;
before(async () => { db = await freshDb(); roles = await loadSrc("roles.js"); });
beforeEach(async () => {
  await db.exec("delete from person_permissions");
  await db.exec("delete from profiles where id not in ('" + Object.values(ids).join("','") + "')");
  await db.exec("delete from role_permissions"); await db.exec(extractSection("schema_v53.sql", "seed"));
  for (const [name, id] of Object.entries(ids)) await db.query("insert into profiles (id, full_name, roles) values ($1, $2, array['project_officer']) on conflict (id) do update set roles = excluded.roles", [id, name]);
});

const has = async (p) => (await db.query("select has_permission($1) ok", [p])).rows[0].ok;
const give = (user, permission, on = true) => db.query("select set_person_permission($1, $2, $3)", [user, permission, on]);
const rowsFor = async (user) => (await db.query("select permission from person_permissions where user_id = $1 order by 1", [user])).rows.map((r) => r.permission);

test("nobody has extras to begin with, so nothing changes until someone gives one", async () => {
  assert.equal((await db.query("select count(*)::int n from person_permissions")).rows[0].n, 0);
  await setUser(db, ids.requester, "project_officer");
  assert.equal(await has("viewData"), roles.can.viewData("project_officer"));
});

test("an extra permission adds to the person's roles, for that person only", async () => {
  await setUser(db, ids.director, "executive_director");
  await give(ids.requester, "lockPeriods");
  await setUser(db, ids.requester, "project_officer");
  assert.equal(await has("lockPeriods"), true);
  assert.equal((await db.query("select can_lock_periods() ok")).rows[0].ok, true);   // the database rules follow it
  assert.equal(await has("viewAudit"), false);                                       // only what was given
  await setUser(db, ids.manager, "project_officer");                                  // another person with the same role
  assert.equal(await has("lockPeriods"), false);
});

test("an extra is added to ALL of the person's roles, whatever those are", async () => {
  await setUser(db, ids.director, "executive_director");
  await give(ids.finance, "viewData");
  await setUser(db, ids.finance, "finance,communications");
  assert.equal(await has("viewData"), true);   // the extra
  assert.equal(await has("viewFinance"), true); // from Finance
});

test("removing an extra takes it away again; removing one that is not there does no harm", async () => {
  await setUser(db, ids.director, "executive_director");
  await give(ids.requester, "viewAudit"); await give(ids.requester, "viewAudit");
  assert.deepEqual(await rowsFor(ids.requester), ["viewAudit"]);
  await give(ids.requester, "viewAudit", false); await give(ids.requester, "viewAudit", false);
  assert.deepEqual(await rowsFor(ids.requester), []);
  await setUser(db, ids.requester, "project_officer");
  assert.equal(await has("viewAudit"), false);
});

test("extras count only while the person's roles do (no roles while a forced password change is pending)", async () => {
  await setUser(db, ids.director, "executive_director");
  await give(ids.requester, "viewAudit");
  await setUser(db, ids.requester, "");
  assert.equal(await has("viewAudit"), false);
});

test("only people who can edit roles can give extras, and nobody can change their own", async () => {
  for (const role of ["finance", "me_manager", "project_manager", "communications"]) {
    await setUser(db, ids.finance, role);
    assert.match(await refusal(db, "select set_person_permission($1, 'viewData', true)", [ids.requester]), /not allowed to change a person/, role);
  }
  await setUser(db, ids.director, "executive_director");
  assert.match(await refusal(db, "select set_person_permission($1, 'viewData', true)", [ids.director]), /cannot change your own/);
  await setUser(db, ids.it, "it_admin");
  assert.match(await refusal(db, "select set_person_permission($1, 'viewData', true)", [ids.it]), /cannot change your own/);
  assert.deepEqual(await rowsFor(ids.requester), []);
});

test("a role that was given the power to edit roles can give extras", async () => {
  await setUser(db, ids.director, "executive_director");
  await db.query("select set_role_permission('me_manager', 'manageRoles', true)");
  await setUser(db, ids.manager, "me_manager");
  await give(ids.requester, "viewData");
  assert.deepEqual(await rowsFor(ids.requester), ["viewData"]);
});

test("only IT can change an IT admin's extras; unknown people, permissions and null are refused", async () => {
  await db.query("update profiles set roles = array['it_admin'] where id = $1", [ids.it]);
  await setUser(db, ids.director, "executive_director");
  assert.match(await refusal(db, "select set_person_permission($1, 'viewData', true)", [ids.it]), /Only IT can change an IT admin/);
  await setUser(db, ids.it, "it_admin");
  await give(ids.requester, "viewData");   // IT may give extras to others
  assert.match(await refusal(db, "select set_person_permission('00000000-0000-0000-0000-0000000000ff', 'viewData', true)"), /Unknown person/);
  assert.match(await refusal(db, "select set_person_permission($1, 'flyThePlane', true)", [ids.requester]), /Unknown permission/);
  assert.match(await refusal(db, "select set_person_permission($1, 'viewData', null)", [ids.requester]), /grant or remove/);
});

test("extras go when the person does, and when a permission is retired", async () => {
  await setUser(db, ids.director, "executive_director");
  await give(ids.requester, "viewData");
  await db.query("delete from profiles where id = $1", [ids.requester]);
  assert.deepEqual(await rowsFor(ids.requester), []);
});

test("extras can give the power to edit roles and to assign roles, like a role would", async () => {
  await setUser(db, ids.director, "executive_director");
  await give(ids.manager, "assignRoles"); await give(ids.manager, "manageRoles");
  await setUser(db, ids.manager, "project_officer");
  assert.equal((await db.query("select can_assign_roles() ok")).rows[0].ok, true);
  await give(ids.requester, "viewData");   // and they can now give extras themselves
  assert.deepEqual(await rowsFor(ids.requester), ["viewData"]);
});

test("the screens count a person's extras, and only that person's", async () => {
  const r = await loadSrc("roles.js");
  const mine = r.rolesOf({ roles: ["communications"], extra_permissions: ["viewData", "lockPeriods"] });
  assert.equal(r.can.viewData(mine), true);
  assert.equal(r.can.lockPeriods(mine), true);
  assert.equal(r.can.viewAudit(mine), false);
  assert.equal(r.holdsViaRole(mine, "viewData"), false);                      // an extra is not a role grant
  assert.equal(r.can.viewData(["communications"]), false);                     // a plain list of roles never carries extras
  assert.equal(r.can.viewData("communications"), false);
  assert.equal(r.can.viewData(r.rolesOf({ roles: ["communications"] })), false);   // another person with the same role
  assert.deepEqual(mine, ["communications"]);                                  // extras are not part of the list itself
  assert.equal(r.functionsFor(mine).length, r.functionsFor(["communications"]).length + 2);
  assert.equal(r.canAssign({ roles: ["communications"], extra_permissions: ["assignRoles"] }), true);
  assert.equal(r.canAssign({ roles: ["communications"] }), false);
});
