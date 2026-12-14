// The board's milestone status rule and the spending-against-time arithmetic (src/lib/boardRules.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadSrc } from "./load.mjs";

const B = await loadSrc("lib/boardRules.js");
const project = { start_date: "2026-01-01", end_date: "2026-12-31" };
const ms = (period, status = "pending", slot = "required") => ({ period, status, slot });
const many = (n, period, status, slot) => Array.from({ length: n }, () => ms(period, status, slot));

test("70% or more of due milestones is on track, 50-69% at risk, below 50% delayed", () => {
  const at = (done, total) => B.milestoneProgress([...many(done, 1, "achieved"), ...many(total - done, 1, "not_achieved")], project, 6, "2026-12-06");
  assert.equal(at(7, 10).status, "on_track");
  assert.equal(at(7, 10).pct, 70);
  assert.equal(at(69, 100).status, "at_risk");       // 69% is just under the line
  assert.equal(at(5, 10).status, "at_risk");
  assert.equal(at(49, 100).status, "delayed");       // 49% is just under the line
  assert.equal(at(0, 4).status, "delayed");
  assert.equal(at(10, 10).status, "on_track");
});

test("a pending milestone whose period has ended counts as not achieved; one still running does not count yet", () => {
  const r = B.milestoneProgress([ms(1, "achieved"), ms(1, "pending"), ms(2, "pending")], project, 6, "2026-12-06"); // period 2 ends 31 Dec
  assert.deepEqual([r.due, r.achieved, r.overdue, r.upcoming, r.pct], [2, 1, 1, 1, 50]);
  assert.equal(r.status, "at_risk");
  const after = B.milestoneProgress([ms(1, "achieved"), ms(1, "pending"), ms(2, "pending")], project, 6, "2027-01-02");
  assert.deepEqual([after.due, after.overdue, after.pct], [3, 2, 33]);
});

test("optional milestones are not counted; nothing due means no status", () => {
  assert.equal(B.milestoneProgress([ms(1, "achieved", "optional"), ms(1, "not_achieved", "optional")], project, 6, "2026-12-06").status, "none");
  assert.equal(B.milestoneProgress([], project, 6).pct, null);
  assert.equal(B.milestoneProgress([ms(2, "pending")], project, 6, "2026-07-01").status, "none");
});

test("a milestone marked achieved early counts even though its period has not ended", () => {
  const r = B.milestoneProgress([ms(2, "achieved"), ms(1, "achieved")], project, 6, "2026-07-01");
  assert.deepEqual([r.due, r.achieved, r.pct, r.status], [2, 2, 100, "on_track"]);
});

test("a programme pools its projects' milestones before applying the rule", () => {
  const a = B.milestoneProgress([...many(9, 1, "achieved"), ...many(1, 1, "not_achieved")], project, 6, "2026-12-06"); // 9 of 10
  const b = B.milestoneProgress(many(2, 1, "not_achieved"), project, 6, "2026-12-06");                                   // 0 of 2
  const p = B.pooledProgress([a, b]);
  assert.deepEqual([p.due, p.achieved, p.pct, p.status], [12, 9, 75, "on_track"]);
});

test("time elapsed is worked out as at a day and never passes 100%", () => {
  assert.deepEqual(B.timeElapsed("2026-01-01", "2026-12-31", "2026-11-30"), { pct: 92, months: 11, totalMonths: 12 });
  assert.equal(B.timeElapsed("2026-01-01", "2026-12-31", "2025-06-01").pct, 0);
  assert.equal(B.timeElapsed("2026-01-01", "2026-12-31", "2028-01-01").pct, 100);
  assert.equal(B.timeElapsed("", "2026-12-31"), null);
});

test("spent against time: ahead, in line or behind", () => {
  const pos = (spent, asOf) => B.spendPosition({ planned: 100000, spent, start: "2026-01-01", end: "2026-12-31", asOf });
  const s = pos(58000, "2026-09-30");
  assert.equal(s.pctSpent, 58);
  assert.equal(s.time.pct, 75);
  assert.equal(s.gap, -17);
  assert.equal(s.pace, "behind");
  assert.equal(pos(95000, "2026-09-30").pace, "ahead");
  assert.equal(pos(70000, "2026-09-30").pace, "in_line");
  assert.equal(B.spendPosition({ planned: 0, spent: 5, start: "2026-01-01", end: "2026-12-31" }).pctSpent, null);
});

test("planned to date adds whole periods and part of the running one", () => {
  assert.equal(B.plannedToDate([100, 100], project, 6, "2026-09-30"), 150);
  assert.equal(B.plannedToDate([100, 100], project, 6, "2026-06-30"), 100);
  assert.equal(B.plannedToDate([100, 100], project, 6, "2027-03-01"), 200);
  assert.equal(B.plannedToDate([100, 100], project, 6, "2025-12-01"), 0);
});

test("a date belongs to the right reporting period", () => {
  assert.equal(B.periodOf(project, 6, "2026-01-01"), 1);
  assert.equal(B.periodOf(project, 6, "2026-06-30"), 1);
  assert.equal(B.periodOf(project, 6, "2026-07-01"), 2);
  assert.equal(B.periodOf(project, 6, "2025-11-01"), 1);
});

test("spending can be totalled for a range of dates, with corrections taking away", () => {
  const rows = [{ spent_on: "2026-03-01", amount: "1000" }, { spent_on: "2026-05-01", amount: 500.5 }, { spent_on: "2026-05-02", amount: -100 }];
  assert.equal(B.spentBetween(rows), 1400.5);
  assert.equal(B.spentBetween(rows, { to: "2026-03-31" }), 1000);
  assert.equal(B.spentBetween(rows, { from: "2026-04-01" }), 400.5);
});
