import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { freshDb, setUser, refusal, ids } from "./sqlHarness.mjs";

let db, project, other, indicator;
const q = (sql, params) => db.query(sql, params);
const lock = (p = project, start = "2026-01-01", end = "2026-06-30", note = null) =>
  q("select lock_period($1, $2, $3, 'Period 1', $4) as id", [p, start, end, note]);
const addValue = (period, status = "approved") =>
  q("insert into indicator_values (indicator_id, period, value, status) values ($1, $2, 5, $3) returning id", [indicator, period, status]);
const addSubmission = (day, status = "approved", p = project) =>
  q("insert into form_submissions (project_id, status, created_at) values ($1, $2, $3) returning id", [p, status, `${day}T10:00:00Z`]);

before(async () => { db = await freshDb(); });
beforeEach(async () => {
  await db.exec("delete from reporting_periods; delete from projects;");
  project = (await q("insert into projects default values returning id")).rows[0].id;
  other = (await q("insert into projects default values returning id")).rows[0].id;
  indicator = (await q("insert into indicators (project_id) values ($1) returning id", [project])).rows[0].id;
  await setUser(db, ids.manager, "me_manager");
});

// --- who may lock and unlock ---------------------------------------------------------------------------------
test("the M&E manager and the executive director can sign off a period", async () => {
  await lock();
  await setUser(db, ids.director, "executive_director");
  await lock(project, "2026-07-01", "2026-12-31");
  assert.equal((await q("select count(*)::int as n from reporting_periods where status = 'locked'")).rows[0].n, 2);
});

test("other roles cannot sign off a period", async () => {
  for (const role of ["project_manager", "it_admin", "finance", "me_officer"]) {
    await setUser(db, ids.it, role);
    assert.match(await refusal(db, "select lock_period($1, '2026-01-01', '2026-06-30')", [project]), /Only the M&E manager or the executive director/, role);
  }
});

test("only the executive director or IT can unlock, and a reason is required", async () => {
  const id = (await lock()).rows[0].id;
  assert.match(await refusal(db, "select unlock_period($1, 'oops')", [id]), /Only the executive director or IT/); // the M&E manager locked it but cannot unlock it
  await setUser(db, ids.it, "it_admin");
  assert.match(await refusal(db, "select unlock_period($1, null)", [id]), /reason/);
  assert.match(await refusal(db, "select unlock_period($1, '   ')", [id]), /reason/);
  assert.equal(await refusal(db, "select unlock_period($1, 'Donor asked for a correction')", [id]), null);
  assert.match(await refusal(db, "select unlock_period($1, 'again')", [id]), /not locked/);
});

test("bad dates are refused", async () => {
  assert.match(await refusal(db, "select lock_period($1, '2026-06-30', '2026-01-01')", [project]), /ends before it starts/);
});

// --- signing off is refused while work is still waiting -------------------------------------------------------
test("a period cannot be locked while a value is waiting for review or for correction", async () => {
  await addValue("2026-03-15", "submitted");
  assert.match(await refusal(db, "select lock_period($1, '2026-01-01', '2026-06-30')", [project]), /1 indicator value\(s\)/);
  await q("update indicator_values set status = 'returned'");
  assert.match(await refusal(db, "select lock_period($1, '2026-01-01', '2026-06-30')", [project]), /1 indicator value\(s\)/);
});

test("a period cannot be locked while a form submission is waiting", async () => {
  await addSubmission("2026-02-02", "submitted");
  assert.match(await refusal(db, "select lock_period($1, '2026-01-01', '2026-06-30')", [project]), /1 form submission\(s\)/);
});

test("approved and rejected items, and waiting items outside the period or in another project, do not block", async () => {
  await addValue("2026-03-15", "approved");
  await addValue("2026-04-01", "rejected");
  await addValue("2026-07-01", "submitted");            // next period
  await addSubmission("2026-02-02", "approved");
  await addSubmission("2026-02-03", "rejected");
  await addSubmission("2026-02-04", "submitted", other); // other project
  assert.equal(await refusal(db, "select lock_period($1, '2026-01-01', '2026-06-30')", [project]), null);
});

// --- what a lock blocks ---------------------------------------------------------------------------------------
test("values in a locked period cannot be added, changed or deleted", async () => {
  const v = (await addValue("2026-03-15")).rows[0].id;
  await lock();
  assert.match(await refusal(db, "insert into indicator_values (indicator_id, period, value) values ($1, '2026-02-01', 1)", [indicator]), /locked/);
  assert.match(await refusal(db, "update indicator_values set value = 99 where id = $1", [v]), /locked/);
  assert.match(await refusal(db, "update indicator_values set status = 'rejected' where id = $1", [v]), /locked/); // reviewing counts as changing
  assert.match(await refusal(db, "delete from indicator_values where id = $1", [v]), /locked/);
  assert.equal((await q("select value::int as v from indicator_values where id = $1", [v])).rows[0].v, 5);
});

test("a value cannot be moved out of a locked period, or into one", async () => {
  const inside = (await addValue("2026-03-15")).rows[0].id;
  const outside = (await addValue("2026-08-15")).rows[0].id;
  await lock();
  assert.match(await refusal(db, "update indicator_values set period = '2026-08-20' where id = $1", [inside]), /locked/);
  assert.match(await refusal(db, "update indicator_values set period = '2026-03-20' where id = $1", [outside]), /locked/);
});

test("the first and last day of a period are locked; the days either side are not", async () => {
  await lock();
  for (const day of ["2026-01-01", "2026-06-30"]) {
    assert.match(await refusal(db, "insert into indicator_values (indicator_id, period, value) values ($1, $2, 1)", [indicator, day]), /locked/, day);
  }
  for (const day of ["2025-12-31", "2026-07-01"]) {
    assert.equal(await refusal(db, "insert into indicator_values (indicator_id, period, value) values ($1, $2, 1)", [indicator, day]), null, day);
  }
});

test("a lock on one project does not affect another", async () => {
  const otherIndicator = (await q("insert into indicators (project_id) values ($1) returning id", [other])).rows[0].id;
  await lock();
  assert.equal(await refusal(db, "insert into indicator_values (indicator_id, period, value) values ($1, '2026-03-15', 1)", [otherIndicator]), null);
  assert.equal(await refusal(db, "insert into form_submissions (project_id, created_at) values ($1, '2026-03-15T10:00:00Z')", [other]), null);
});

test("form submissions in a locked period cannot be added, changed or deleted", async () => {
  const s = (await addSubmission("2026-03-15")).rows[0].id;
  await lock();
  assert.match(await refusal(db, "insert into form_submissions (project_id, created_at) values ($1, '2026-03-16T10:00:00Z')", [project]), /locked/);
  assert.match(await refusal(db, "update form_submissions set status = 'rejected' where id = $1", [s]), /locked/);
  assert.match(await refusal(db, "delete from form_submissions where id = $1", [s]), /locked/);
});

test("deleting a whole project still works when it has a locked period", async () => {
  await addValue("2026-03-15");
  await addSubmission("2026-03-15");
  await lock();
  assert.equal(await refusal(db, "delete from projects where id = $1", [project]), null);
});

// --- unlocking and locking again -----------------------------------------------------------------------------
test("after an unlock the period can be edited again, and locking it again clears the unlock record", async () => {
  const v = (await addValue("2026-03-15")).rows[0].id;
  const id = (await lock()).rows[0].id;
  await setUser(db, ids.director, "executive_director");
  await q("select unlock_period($1, 'Correction requested')", [id]);
  assert.equal(await refusal(db, "update indicator_values set value = 7 where id = $1", [v]), null);

  await lock();   // same project and start date: the same row is locked again
  const row = (await q("select id, status, unlock_reason, unlocked_at from reporting_periods")).rows;
  assert.equal(row.length, 1);
  assert.equal(row[0].id, id);
  assert.equal(row[0].status, "locked");
  assert.equal(row[0].unlock_reason, null);
  assert.equal(row[0].unlocked_at, null);
  assert.match(await refusal(db, "update indicator_values set value = 8 where id = $1", [v]), /locked/);
});

test("period_is_locked ignores open periods and empty arguments", async () => {
  const id = (await lock()).rows[0].id;
  assert.equal((await q("select period_is_locked($1, '2026-03-15') as l", [project])).rows[0].l, true);
  assert.equal((await q("select period_is_locked(null, '2026-03-15') as l")).rows[0].l, false);
  assert.equal((await q("select period_is_locked($1, null) as l", [project])).rows[0].l, false);
  await setUser(db, ids.director, "executive_director");
  await q("select unlock_period($1, 'test')", [id]);
  assert.equal((await q("select period_is_locked($1, '2026-03-15') as l", [project])).rows[0].l, false);
});
