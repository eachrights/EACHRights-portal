import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { freshDb, setUser, refusal, ids } from "./sqlHarness.mjs";
import { loadSrc } from "./load.mjs";

let db, req;
before(async () => { db = await freshDb(); });
beforeEach(async () => {
  await db.exec("delete from requisitions");
  req = (await db.query("insert into requisitions (user_id) values ($1) returning id", [ids.requester])).rows[0].id;
});

test("a person holding Finance and another role can do the Finance step", async () => {
  await setUser(db, ids.finance, "project_officer,finance");
  assert.equal((await db.query("select decide_requisition($1, 'finance_approve', null) as r", [req])).rows[0].r, "finance_approved");
});

test("Finance plus executive director: both steps open, but never on their own requisition", async () => {
  await setUser(db, ids.director, "finance,executive_director");
  await db.query("select decide_requisition($1, 'finance_approve', null)", [req]);
  assert.equal((await db.query("select decide_requisition($1, 'approve', null) as r", [req])).rows[0].r, "approved");
  const mine = (await db.query("insert into requisitions (user_id) values ($1) returning id", [ids.director])).rows[0].id;
  assert.match(await refusal(db, "select decide_requisition($1, 'finance_approve', null)", [mine]), /own requisition/);
});

test("roles that do not include Finance still cannot do the Finance step", async () => {
  await setUser(db, ids.manager, "project_manager,me_manager");
  assert.match(await refusal(db, "select decide_requisition($1, 'finance_approve', null)", [req]), /not allowed to review a requisition first/);
});

test("permissions combine: any one role that allows it is enough", async () => {
  await setUser(db, ids.manager, "finance,me_manager");
  assert.equal((await db.query("select can_lock_periods() as ok")).rows[0].ok, true);
  await setUser(db, ids.manager, "finance,project_manager");
  assert.equal((await db.query("select can_lock_periods() as ok")).rows[0].ok, false);
  await setUser(db, ids.manager, "project_manager,it_admin");
  assert.equal((await db.query("select can_unlock_periods() as ok")).rows[0].ok, true);
});

test("the screens' rules combine the same way", async () => {
  const { can, rolesOf, hasAnyRole, labelsFor, functionsFor } = await loadSrc("roles.js");
  assert.equal(can.lockPeriods(["finance", "me_manager"]), true);
  assert.equal(can.lockPeriods(["finance", "project_manager"]), false);
  assert.equal(can.viewFinance(["project_officer", "finance"]), true);
  assert.equal(can.viewFinance("project_officer"), false);           // a single role name still works
  assert.deepEqual(rolesOf({ role: "finance" }), ["finance"]);       // a profile loaded before the migration
  assert.deepEqual(rolesOf({ role: "finance", roles: ["me_officer", "finance"] }), ["me_officer", "finance"]);
  assert.equal(hasAnyRole(["a", "b"], "b"), true);
  assert.equal(labelsFor(["finance", "me_officer"]), "Finance, M&E officer");
  assert.ok(functionsFor(["finance", "me_manager"]).length > functionsFor(["finance"]).length);
});
