import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { freshDb, setUser, refusal, ids } from "./sqlHarness.mjs";

let db, req;
const decide = (action, note) => db.query("select decide_requisition($1, $2, $3) as r", [req, action, note ?? null]);
const statusNow = async () => (await db.query("select status, rejected_stage from requisitions where id = $1", [req])).rows[0];

before(async () => { db = await freshDb(); });
beforeEach(async () => {
  await db.exec("delete from requisitions");
  req = (await db.query("insert into requisitions (user_id) values ($1) returning id", [ids.requester])).rows[0].id;
});

test("happy path: Finance clears first, then the executive director approves", async () => {
  await setUser(db, ids.finance, "finance");
  assert.equal((await decide("finance_approve")).rows[0].r, "finance_approved");
  await setUser(db, ids.director, "executive_director");
  assert.equal((await decide("approve")).rows[0].r, "approved");
  assert.equal((await statusNow()).status, "approved");
});

test("the executive director cannot approve before Finance has cleared it", async () => {
  await setUser(db, ids.director, "executive_director");
  assert.match(await refusal(db, "select decide_requisition($1, 'approve', null)", [req]), /Finance has not cleared/);
  assert.equal((await statusNow()).status, "pending");
});

test("Finance cannot give the final approval", async () => {
  await setUser(db, ids.finance, "finance");
  await decide("finance_approve");
  assert.match(await refusal(db, "select decide_requisition($1, 'approve', null)", [req]), /not allowed to give final approval/);
  assert.equal((await statusNow()).status, "finance_approved");
});

test("only Finance can do the first step, and only once", async () => {
  await setUser(db, ids.director, "executive_director");
  assert.match(await refusal(db, "select decide_requisition($1, 'finance_approve', null)", [req]), /not allowed to review a requisition first/);
  await setUser(db, ids.finance, "finance");
  await decide("finance_approve");
  assert.match(await refusal(db, "select decide_requisition($1, 'finance_approve', null)", [req]), /not waiting for Finance/);
});

test("nobody can decide their own requisition, whatever their role", async () => {
  await setUser(db, ids.requester, "finance");
  assert.match(await refusal(db, "select decide_requisition($1, 'finance_approve', null)", [req]), /own requisition/);
  await setUser(db, ids.requester, "executive_director");
  assert.match(await refusal(db, "select decide_requisition($1, 'reject', 'no')", [req]), /own requisition/);
});

test("a rejection needs a reason (blank counts as none)", async () => {
  await setUser(db, ids.finance, "finance");
  assert.match(await refusal(db, "select decide_requisition($1, 'reject', null)", [req]), /reason/);
  assert.match(await refusal(db, "select decide_requisition($1, 'reject', '   ')", [req]), /reason/);
  assert.equal((await statusNow()).status, "pending");
});

test("Finance rejects at its own step and the stage is recorded", async () => {
  await setUser(db, ids.finance, "finance");
  await decide("reject", "Over budget");
  assert.deepEqual(await statusNow(), { status: "rejected", rejected_stage: "finance" });
});

test("the executive director rejects only after Finance, and the stage is recorded", async () => {
  await setUser(db, ids.director, "executive_director");
  assert.match(await refusal(db, "select decide_requisition($1, 'reject', 'Not now')", [req]), /cannot reject this requisition at its current step/);
  await setUser(db, ids.finance, "finance");
  await decide("finance_approve");
  await setUser(db, ids.director, "executive_director");
  await decide("reject", "Not now");
  assert.deepEqual(await statusNow(), { status: "rejected", rejected_stage: "executive_director" });
});

test("Finance cannot reject once it has passed the requisition on", async () => {
  await setUser(db, ids.finance, "finance");
  await decide("finance_approve");
  assert.match(await refusal(db, "select decide_requisition($1, 'reject', 'Changed my mind')", [req]), /cannot reject this requisition at its current step/);
});

test("approved and rejected requisitions are final", async () => {
  await setUser(db, ids.finance, "finance");
  await decide("finance_approve");
  await setUser(db, ids.director, "executive_director");
  await decide("approve");
  assert.ok(await refusal(db, "select decide_requisition($1, 'approve', null)", [req]));
  assert.ok(await refusal(db, "select decide_requisition($1, 'reject', 'late')", [req]));
  assert.equal((await statusNow()).status, "approved");
});

test("other roles and unknown actions are refused", async () => {
  await setUser(db, ids.manager, "project_manager");
  assert.ok(await refusal(db, "select decide_requisition($1, 'finance_approve', null)", [req]));
  assert.ok(await refusal(db, "select decide_requisition($1, 'approve', null)", [req]));
  assert.match(await refusal(db, "select decide_requisition($1, 'reject', 'x')", [req]), /cannot reject/);
  await setUser(db, ids.finance, "finance");
  assert.match(await refusal(db, "select decide_requisition($1, 'banana', null)", [req]), /Unknown action/);
});
