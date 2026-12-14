// The editable permission table (schema_v53.sql): the real tables, seed and functions are loaded into an in-memory Postgres.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { freshDb, setUser, refusal, extractSection, ids } from "./sqlHarness.mjs";
import { loadSrc } from "./load.mjs";

const migration = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "supabase", "schema_v53.sql"), "utf8");
let db, roles;
before(async () => { db = await freshDb(); roles = await loadSrc("roles.js"); });
// Every test starts from the starting rules, as on a freshly migrated project.
beforeEach(async () => { await db.exec("delete from role_permissions"); await db.exec(extractSection("schema_v53.sql", "seed")); });

const has = async (permission) => (await db.query("select has_permission($1) as ok", [permission])).rows[0].ok;
const set = (role, permission, granted) => db.query("select set_role_permission($1, $2, $3)", [role, permission, granted]);
const fnOk = async (name) => (await db.query(`select ${name}() as ok`)).rows[0].ok;

test("the table starts with exactly today's rules, and every permission is listed", async () => {
  const rows = (await db.query("select role, permission from role_permissions")).rows;
  const expected = Object.entries(roles.DEFAULT_GRANTS).flatMap(([permission, rs]) => rs.map((role) => `${role}:${permission}`)).sort();
  assert.deepEqual(rows.map((r) => `${r.role}:${r.permission}`).sort(), expected);
  const listed = (await db.query("select key from permissions order by sort")).rows.map((r) => r.key);
  assert.deepEqual(listed, roles.PERMISSIONS.map(([key]) => key));
  assert.equal(roles.PERMISSIONS.length, Object.keys(roles.DEFAULT_GRANTS).length);
});

test("every SQL helper function gives each role the same answer the screens' starting rules give", async () => {
  const pairs = [...migration.matchAll(/create or replace function (\w+)\(\) returns boolean[^$]*\$\$\s*select has_permission\('(\w+)'\);/g)].map((m) => ({ fn: m[1], key: m[2] }));
  assert.ok(pairs.length >= 27, `found only ${pairs.length} helper functions`);
  for (const { fn, key } of pairs) {
    assert.ok(roles.can[key], `${fn}() reads permission ${key}, which roles.js does not know`);
    for (const role of roles.ROLES) {
      await setUser(db, ids.finance, role);
      assert.equal(await fnOk(fn), roles.can[key](role), `${fn}() for ${role}`);
    }
  }
});

test("a person holding several roles has the permissions of all of them", async () => {
  await setUser(db, ids.finance, "finance,me_manager");
  assert.equal(await has("lockPeriods"), true);   // from M&E manager
  assert.equal(await has("viewFinance"), true);   // from Finance
  assert.equal(await has("manageRoles"), false);
  await setUser(db, ids.finance, "");
  assert.equal(await has("viewFinance"), false);  // no roles, no permissions
});

test("IT and the executive director can switch a permission on and off for a role", async () => {
  await setUser(db, ids.director, "executive_director");
  await set("communications", "viewData", true);
  await setUser(db, ids.finance, "communications");
  assert.equal(await has("viewData"), true);
  assert.equal(await fnOk("can_view_data"), true);
  await setUser(db, ids.director, "executive_director");
  await set("communications", "viewData", false);
  await setUser(db, ids.finance, "communications");
  assert.equal(await fnOk("can_view_data"), false);
  await setUser(db, ids.it, "it_admin");
  await set("communications", "viewData", true);
  assert.equal((await db.query("select count(*)::int n from role_permissions where role = 'communications'")).rows[0].n, 1);
});

test("switching a permission on twice, or off when it is already off, does no harm", async () => {
  await setUser(db, ids.director, "executive_director");
  await set("finance", "viewData", true); await set("finance", "viewData", true);
  assert.equal((await db.query("select count(*)::int n from role_permissions where role = 'finance' and permission = 'viewData'")).rows[0].n, 1);
  await set("finance", "viewData", false); await set("finance", "viewData", false);
  assert.equal((await db.query("select count(*)::int n from role_permissions where role = 'finance' and permission = 'viewData'")).rows[0].n, 0);
});

test("other roles cannot edit the table, even a role that can assign roles", async () => {
  for (const role of ["finance", "me_manager", "project_manager", "communications"]) {
    await setUser(db, ids.finance, role);
    assert.match(await refusal(db, "select set_role_permission('communications', 'viewData', true)"), /not allowed to change what roles can do/, role);
  }
  const before = (await db.query("select count(*)::int n from role_permissions")).rows[0].n;
  assert.equal(before, Object.values(roles.DEFAULT_GRANTS).flat().length);
});

test("a role can be given the power to edit the table", async () => {
  await setUser(db, ids.director, "executive_director");
  await set("me_manager", "manageRoles", true);
  await setUser(db, ids.manager, "me_manager");
  await set("communications", "viewData", true);
  assert.equal((await db.query("select count(*)::int n from role_permissions where role = 'communications'")).rows[0].n, 1);
});

test("nobody can be locked out: IT and the executive director keep the two permissions that open the Admin page and this table", async () => {
  for (const [actor, as] of [[ids.it, "it_admin"], [ids.director, "executive_director"]]) {
    await setUser(db, actor, as);
    for (const role of ["it_admin", "executive_director"]) {
      for (const permission of ["manageRoles", "assignRoles"]) {
        if (role === "it_admin" && as !== "it_admin") continue;
        assert.match(await refusal(db, "select set_role_permission($1, $2, false)", [role, permission]), /always keep this permission/, `${as} removing ${permission} from ${role}`);
      }
    }
  }
  await setUser(db, ids.it, "it_admin");
  assert.equal(await has("manageRoles"), true);
  assert.equal(await has("assignRoles"), true);
});

test("the protected permissions are still ordinary for every other permission and role", async () => {
  await setUser(db, ids.it, "it_admin");
  await set("executive_director", "viewAudit", false);   // fine: not one of the two protected permissions
  await set("it_admin", "viewData", false);              // fine: IT may change its own role's other permissions
  await set("executive_director", "manageRoles", true);  // granting is always fine
  assert.equal((await db.query("select count(*)::int n from role_permissions where role = 'executive_director' and permission = 'viewAudit'")).rows[0].n, 0);
});

test("only IT can change what the IT admin role can do", async () => {
  await setUser(db, ids.director, "executive_director");
  assert.match(await refusal(db, "select set_role_permission('it_admin', 'viewData', false)"), /Only IT can change what the IT admin role can do/);
  await setUser(db, ids.it, "it_admin");
  await set("it_admin", "viewData", false);
  assert.equal((await db.query("select count(*)::int n from role_permissions where role = 'it_admin' and permission = 'viewData'")).rows[0].n, 0);
});

test("unknown roles and permissions are refused", async () => {
  await setUser(db, ids.director, "executive_director");
  assert.match(await refusal(db, "select set_role_permission('janitor', 'viewData', true)"), /Unknown role/);
  assert.match(await refusal(db, "select set_role_permission('finance', 'flyThePlane', true)"), /Unknown permission/);
  assert.match(await refusal(db, "select set_role_permission('finance', 'viewData', null)"), /grant or remove/);
  assert.match(await refusal(db, "insert into role_permissions (role, permission) values ('janitor', 'viewData')"), /violates foreign key constraint/);
});

test("the Finance and executive-director steps of a requisition follow the table", async () => {
  const req = async () => (await db.query("insert into requisitions (user_id) values ($1) returning id", [ids.requester])).rows[0].id;
  // Communications has no part in requisitions today.
  await setUser(db, ids.manager, "communications");
  let r = await req();
  assert.match(await refusal(db, "select decide_requisition($1, 'finance_approve', null)", [r]), /not allowed to review/);
  // Give the first step to Communications, and take it from Finance.
  await setUser(db, ids.director, "executive_director");
  await set("communications", "reviewRequisitions", true);
  await set("finance", "reviewRequisitions", false);
  await setUser(db, ids.manager, "communications");
  assert.equal((await db.query("select decide_requisition($1, 'finance_approve', null) as r", [r])).rows[0].r, "finance_approved");
  await setUser(db, ids.finance, "finance");
  r = await req();
  assert.match(await refusal(db, "select decide_requisition($1, 'finance_approve', null)", [r]), /not allowed to review/);
  // The order is unchanged: final approval is still refused until the first step is done, whoever holds it.
  await setUser(db, ids.director, "executive_director");
  assert.match(await refusal(db, "select decide_requisition($1, 'approve', null)", [r]), /Finance has not cleared/);
  // And nobody decides their own requisition, whatever they hold.
  await setUser(db, ids.manager, "communications");
  const mine = (await db.query("insert into requisitions (user_id) values ($1) returning id", [ids.manager])).rows[0].id;
  assert.match(await refusal(db, "select decide_requisition($1, 'finance_approve', null)", [mine]), /own requisition/);
});

test("the screens read the loaded table, and fall back to the starting rules when it is not there", async () => {
  const { can, setPermissionTable, clearPermissionTable, permissionsAreLive, grantedRoles } = await loadSrc("roles.js");
  assert.equal(permissionsAreLive(), false);
  assert.equal(can.viewData("communications"), false);
  setPermissionTable(["viewData"], [{ role: "communications", permission: "viewData" }]);
  assert.equal(permissionsAreLive(), true);
  assert.equal(can.viewData("communications"), true);
  assert.equal(can.viewData(["finance", "communications"]), true);
  assert.equal(can.viewData("project_manager"), false);                 // the table now says only Communications holds it
  assert.deepEqual(grantedRoles("viewData"), ["communications"]);
  assert.equal(can.lockPeriods("me_manager"), true);                     // not in the loaded list of permissions: starting rule
  setPermissionTable(["viewData", "lockPeriods"], []);
  assert.equal(can.lockPeriods("me_manager"), false);                    // in the list, held by nobody: nobody
  clearPermissionTable();
  assert.equal(can.viewData("project_manager"), true);
});
