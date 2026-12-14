// Renders the appraisal panels with sample data to check each person sees the right screen at each stage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// One bundle holds React, the server renderer and both panels, so they share a single copy of React.
async function loadAll() {
  const out = await build({
    stdin: {
      contents: `import React from "react"; import { renderToStaticMarkup } from "react-dom/server";
        import Review from "./src/components/appraisal/ReviewPanel.jsx"; import Objectives from "./src/components/appraisal/ObjectivesPanel.jsx";
        export { React, renderToStaticMarkup, Review, Objectives };`,
      resolveDir: root, loader: "jsx",
    },
    bundle: true, format: "cjs", write: false, platform: "node", jsx: "automatic", logLevel: "silent",
  });
  const file = join(mkdtempSync(join(tmpdir(), "appr-ui-")), "bundle.cjs");
  writeFileSync(file, out.outputFiles[0].text);
  return createRequire(import.meta.url)(file);
}
const { React, renderToStaticMarkup, Review, Objectives } = await loadAll();
const h = React.createElement;

const cycle = { id: "c", name: "2026 appraisal", start_date: "2026-01-01", end_date: "2026-12-31", status: "open", objectives_weight: 70, review_days: 14 };
const appraisal = { id: "a", staff_id: "s", staff_name: "Stella Staff", supervisor_id: "v", supervisor_name: "Sam Supervisor", objectives_status: "agreed", final_score: null, final_label: null, endorsed_at: null };
const objectives = [{ id: "o1", title: "Publish briefs", weight: 60, measure: "Briefs out" }, { id: "o2", title: "Run workshops", weight: 40, measure: null }];
const competencies = [{ id: "c1", name: "Communication", description: "Clear", active: true }];
const rv = (status, extra = {}) => ({ id: "r1", appraisal_id: "a", quarter: 1, status, return_note: null, ...extra });
const base = { cycle, appraisal, objectives, competencies, notes: [], scores: [], quarterSummary: { quarters: [], annual: { score: null, quarters: 0, label: null } }, busy: false, error: "", onSave() {}, onAct() {} };
const html = (props) => renderToStaticMarkup(h(Review, { ...base, ...props }));
const selfNote = { review_id: "r1", side: "self", highlights: "I shipped three briefs", challenges: null, support: null, summary: null };
const supNote = { review_id: "r1", side: "supervisor", summary: "Strong quarter", highlights: "Great writing" };

test("a person drafting their quarter can write, score and submit; the supervisor's side is hidden", () => {
  const out = html({ review: rv("open"), role: "staff", isED: false });
  assert.match(out, /Your achievements this quarter/);
  assert.match(out, /Submit to Sam Supervisor/);
  assert.match(out, /Save draft/);
  assert.match(out, /Hidden until your supervisor completes the review/);
  assert.doesNotMatch(out, /Complete review/);
});

test("a returned review shows the supervisor's note to the person", () => {
  assert.match(html({ review: rv("open", { return_note: "Add evidence for objective 1" }), role: "staff", isED: false }), /Add evidence for objective 1/);
});

test("a person cannot submit a quarter before objectives are agreed", () => {
  const out = html({ review: rv("open"), role: "staff", isED: false, appraisal: { ...appraisal, objectives_status: "draft" } });
  assert.match(out, /must be agreed by your supervisor/);
  assert.doesNotMatch(out, /Submit to/);
});

test("the supervisor reads the submitted review and can complete or send it back", () => {
  const out = html({ review: rv("submitted"), role: "supervisor", isED: false, notes: [selfNote], scores: [{ review_id: "r1", side: "self", objective_id: "o1", score: 4, note: "On time" }] });
  assert.match(out, /I shipped three briefs/);
  assert.match(out, /Complete review/);
  assert.match(out, /Send back/);
  assert.match(out, /Your assessment/);
  assert.match(out, /Exceeds expectations/);
  assert.match(out, /On time/);
});

test("the supervisor sees nothing of a draft that has not been submitted", () => {
  const out = html({ review: rv("open"), role: "supervisor", isED: false });
  assert.match(out, /Not submitted yet/);
  assert.doesNotMatch(out, /Complete review/);
});

test("once completed the person reads the feedback and can acknowledge it", () => {
  const out = html({ review: rv("reviewed"), role: "staff", isED: false, notes: [selfNote, supNote], scores: [{ review_id: "r1", side: "supervisor", objective_id: "o1", score: 5 }] });
  assert.match(out, /Strong quarter/);
  assert.match(out, /Acknowledge this review/);
  assert.doesNotMatch(out, /Hidden until/);
});

test("an acknowledged review is read-only and shows the person's comment", () => {
  const out = html({ review: rv("acknowledged", { ack_comment: "Thanks, noted" }), role: "staff", isED: false, notes: [selfNote, supNote] });
  assert.match(out, /Thanks, noted/);
  assert.doesNotMatch(out, /Save draft|Acknowledge this review/);
});

test("the annual review shows the quarters and the calculated score; the executive director can endorse, others cannot", () => {
  const annual = rv("reviewed", { quarter: 5 });
  const quarterSummary = { quarters: [{ q: 1, status: "acknowledged", score: 4 }, { q: 2, status: "reviewed", score: 2.3 }, { q: 3, status: "open", score: null }, { q: 4, status: "open", score: null }], annual: { score: 3.15, quarters: 2, label: "Meets expectations" } };
  const ap = { ...appraisal, final_score: 3.15, final_label: "Meets expectations" };
  const ed = html({ review: annual, role: "viewer", isED: true, appraisal: ap, quarterSummary, notes: [{ ...selfNote, summary: "My year" }, { ...supNote }] });
  assert.match(ed, /average of 2 quarters/);
  assert.match(ed, /3\.15/);
  assert.match(ed, /Endorse the annual appraisal/);
  assert.match(ed, /Reopen this review/);
  const sup = html({ review: annual, role: "supervisor", isED: false, appraisal: ap, quarterSummary, notes: [supNote] });
  assert.doesNotMatch(sup, /Endorse the annual appraisal|Reopen this review/);
  const staff = html({ review: annual, role: "staff", isED: false, appraisal: ap, quarterSummary, notes: [supNote] });
  assert.match(staff, /Waiting for the executive director to endorse/);
  assert.doesNotMatch(staff, /Acknowledge this review/);
  const endorsed = html({ review: annual, role: "staff", isED: false, appraisal: { ...ap, endorsed_at: "2027-01-10", moderated_label: "Exceeds expectations", ed_comment: "Well done" }, quarterSummary, notes: [supNote] });
  assert.match(endorsed, /Acknowledge this review/);
  assert.match(endorsed, /Rating: Exceeds expectations/);
  assert.match(endorsed, /Well done/);
});

test("a closed cycle makes everything read-only", () => {
  const out = html({ review: rv("open"), role: "staff", isED: false, cycle: { ...cycle, status: "closed" } });
  assert.doesNotMatch(out, /Save draft|Submit to/);
});

test("objectives: the person edits while drafting, the supervisor agrees; weights must reach 100", () => {
  const props = { appraisal: { ...appraisal, objectives_status: "draft" }, cycle, objectives, busy: false, error: "", onSave() {}, onDelete() {}, onAct() {} };
  const staff = renderToStaticMarkup(h(Objectives, { ...props, role: "staff" }));
  assert.match(staff, /Add objective/);
  assert.match(staff, /Send to Sam Supervisor to agree/);
  const short = renderToStaticMarkup(h(Objectives, { ...props, role: "staff", objectives: [objectives[0]] }));
  assert.match(short, /Weights must add up to 100 first/);
  const sup = renderToStaticMarkup(h(Objectives, { ...props, role: "supervisor", appraisal: { ...props.appraisal, objectives_status: "submitted" } }));
  assert.match(sup, /Agree these objectives/);
  assert.match(sup, /Send back with a note/);
  const locked = renderToStaticMarkup(h(Objectives, { ...props, role: "staff", appraisal: { ...props.appraisal, objectives_status: "submitted" } }));
  assert.doesNotMatch(locked, /Add objective|Delete/);
  assert.match(locked, /Waiting for Sam Supervisor/);
  const sentBack = renderToStaticMarkup(h(Objectives, { ...props, role: "staff", appraisal: { ...props.appraisal, objectives_note: "Make 2 measurable" } }));
  assert.match(sentBack, /Make 2 measurable/);
});
