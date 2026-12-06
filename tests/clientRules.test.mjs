// The parts of the approval and period rules that the screens work out for themselves (the database has the last word).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadSrc } from "./load.mjs";

const { findLock } = await loadSrc("lib/lockLookup.js");
const { listPeriods, periodMonthsFor, inPeriod } = await loadSrc("lib/periods.js");
const { summarise } = await loadSrc("lib/budgetCheck.js");

// --- the screens' view of locked periods ----------------------------------------------------------------------
const locks = [{ project_id: "p1", period_start: "2026-01-01", period_end: "2026-06-30" }];

test("findLock matches inside the period, including its first and last day", () => {
  for (const day of ["2026-01-01", "2026-03-15", "2026-06-30", "2026-06-30T23:59:00Z"]) assert.ok(findLock(locks, "p1", day), day);
});
test("findLock does not match outside the period, another project, or empty input", () => {
  for (const day of ["2025-12-31", "2026-07-01"]) assert.equal(findLock(locks, "p1", day), null, day);
  assert.equal(findLock(locks, "p2", "2026-03-15"), null);
  assert.equal(findLock(locks, null, "2026-03-15"), null);
  assert.equal(findLock(locks, "p1", ""), null);
  assert.equal(findLock([], "p1", "2026-03-15"), null);
});

// --- reporting periods ----------------------------------------------------------------------------------------
test("the donor's period length wins, then the project's frequency, then six months", () => {
  const donors = [{ id: "d1", period_months: 3 }];
  assert.equal(periodMonthsFor({ donor_id: "d1", reporting_frequency: "annual" }, donors), 3);
  assert.equal(periodMonthsFor({ donor_id: "d2", reporting_frequency: "annual" }, donors), 12);
  assert.equal(periodMonthsFor({}, donors), 6);
});

test("periods run back to back from the start date and stop at the project's end date", () => {
  const ps = listPeriods({ start_date: "2026-01-01", end_date: "2027-03-31" }, 6);
  assert.deepEqual(ps.map((p) => [p.start, p.end]), [["2026-01-01", "2026-06-30"], ["2026-07-01", "2026-12-31"], ["2027-01-01", "2027-03-31"]]);
});

test("a period that starts mid-month ends the day before the same date in the last month", () => {
  const ps = listPeriods({ start_date: "2026-03-15", end_date: "2027-03-14" }, 6);
  assert.deepEqual(ps.map((p) => [p.start, p.end]), [["2026-03-15", "2026-09-14"], ["2026-09-15", "2027-03-14"]]);
});

test("no start date means no periods", () => assert.deepEqual(listPeriods({}, 6), []));

test("inPeriod includes both ends", () => {
  const p = { start: "2026-01-01", end: "2026-06-30" };
  assert.ok(inPeriod("2026-01-01", p) && inPeriod("2026-06-30", p));
  assert.ok(!inPeriod("2025-12-31", p) && !inPeriod("2026-07-01", p) && !inPeriod("", p));
});

// --- the budget panel Finance and the executive director see before they decide -------------------------------
test("summarise shows what is left and warns only when the requisition would go over", () => {
  const ok = summarise({ has_project: true, has_budget: true, budget: 1000, spent: 400, cleared: 100, this_total: 500 });
  assert.deepEqual([ok.project.left, ok.project.after, ok.project.over], [500, 0, false]);
  const over = summarise({ has_project: true, has_budget: true, budget: 1000, spent: 400, cleared: 100, this_total: 500.01 });
  assert.deepEqual([over.project.after, over.project.over, over.project.overBy], [-0.01, true, 0.01]);
});

test("summarise ignores floating-point slivers and shows nothing without a project or budget", () => {
  const s = summarise({ has_project: true, has_budget: true, budget: 0.3, spent: 0.1, cleared: 0.1, this_total: 0.1 });
  assert.equal(s.project.over, false);
  assert.equal(summarise({ has_project: false }), null);
  assert.equal(summarise({ has_project: true, has_budget: false }), null);
  assert.equal(summarise(null), null);
});

test("summarise checks the chosen budget line separately", () => {
  const d = { has_project: true, has_budget: true, budget: 1000, spent: 0, cleared: 0, this_total: 300, line_id: "l1",
    lines: [{ id: "l1", budget: 200, approved: 0, cleared: 0 }, { id: "l2", budget: 5000, approved: 0, cleared: 0 }] };
  const s = summarise(d);
  assert.equal(s.project.over, false);
  assert.deepEqual([s.line.after, s.line.over], [-100, true]);
  assert.equal(summarise({ ...d, line_id: null }).line, null);
});
