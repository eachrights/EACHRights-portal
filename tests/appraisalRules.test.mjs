import { test } from "node:test";
import assert from "node:assert/strict";
import { loadSrc } from "./load.mjs";

const A = await loadSrc("lib/appraisal.js");
const cycle = { start_date: "2026-01-01", end_date: "2026-12-31", review_days: 14 };

test("quarters are counted from the cycle start, so any 12 months works", () => {
  assert.deepEqual(A.quarterSpan(cycle, 1), { start: "2026-01-01", end: "2026-03-31" });
  assert.deepEqual(A.quarterSpan(cycle, 4), { start: "2026-10-01", end: "2026-12-31" });
  const july = { start_date: "2026-07-01", end_date: "2027-06-30" };
  assert.deepEqual(A.quarterSpan(july, 2), { start: "2026-10-01", end: "2026-12-31" });
  assert.deepEqual(A.quarterSpan(july, 4), { start: "2027-04-01", end: "2027-06-30" });
});

test("a review is due after its quarter plus the review window; the annual after the cycle", () => {
  assert.equal(A.dueDate(cycle, 1), "2026-04-14");
  assert.equal(A.dueDate(cycle, 5), "2027-01-14");
  assert.equal(A.overdue({ quarter: 1, status: "open" }, cycle, "2026-04-15"), true);
  assert.equal(A.overdue({ quarter: 1, status: "open" }, cycle, "2026-04-14"), false);
  assert.equal(A.overdue({ quarter: 1, status: "reviewed" }, cycle, "2026-12-01"), false);   // only unfinished work is overdue
});

test("the running quarter", () => {
  assert.equal(A.currentQuarter(cycle, "2025-12-31"), 0);
  assert.equal(A.currentQuarter(cycle, "2026-03-31"), 1);
  assert.equal(A.currentQuarter(cycle, "2026-04-01"), 2);
  assert.equal(A.currentQuarter(cycle, "2026-12-06"), 4);
  assert.equal(A.currentQuarter(cycle, "2027-01-02"), 5);
});

test("a quarter's score weights objectives and averages competencies, like the database", () => {
  const objectives = [{ id: "o1", weight: 60 }, { id: "o2", weight: 40 }];
  const competencies = [{ id: "c1" }, { id: "c2" }];
  const scores = [
    { side: "supervisor", objective_id: "o1", score: 4 }, { side: "supervisor", objective_id: "o2", score: 5 },
    { side: "supervisor", competency_id: "c1", score: 3 }, { side: "supervisor", competency_id: "c2", score: 3 },
    { side: "self", objective_id: "o1", score: 5 },                           // the person's own scores never count
  ];
  assert.equal(A.reviewScore({ objectives, competencies, scores, objectivesWeight: 70 }), 3.98);      // 4.4 x 70% + 3 x 30%
  assert.equal(A.reviewScore({ objectives, competencies, scores, objectivesWeight: 100 }), 4.4);
  assert.equal(A.reviewScore({ objectives, competencies, scores: [], objectivesWeight: 70 }), null);
  assert.equal(A.reviewScore({ objectives, competencies, scores: scores.filter((s) => s.competency_id == null), objectivesWeight: 70 }), 4.4);
});

test("the annual score averages the quarters that have been scored, and maps to a rating", () => {
  assert.deepEqual(A.annualScore([4, 2.3, null, null]), { score: 3.15, quarters: 2, label: "Meets expectations" });
  assert.deepEqual(A.annualScore([null, null]), { score: null, quarters: 0, label: null });
  for (const [s, l] of [[4.5, "Outstanding"], [4.49, "Exceeds expectations"], [3.5, "Exceeds expectations"], [2.5, "Meets expectations"], [1.5, "Needs improvement"], [1.49, "Unsatisfactory"]]) assert.equal(A.labelFor(s), l, String(s));
});

test("weights are totalled and the moderated rating wins", () => {
  assert.equal(A.totalWeight([{ weight: 60 }, { weight: "40" }]), 100);
  assert.equal(A.finalRating({ final_label: "Meets expectations", moderated_label: "Exceeds expectations" }), "Exceeds expectations");
  assert.equal(A.finalRating({ final_label: "Meets expectations", moderated_label: null }), "Meets expectations");
  assert.equal(A.finalRating(null), null);
});
