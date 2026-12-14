// Builds the programme report and the programme scorecard from a small in-memory database to check the numbers and the layout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mock = `
  export const DB = globalThis.__DB;
  const run = (table, ops) => {
    let rows = (DB[table] || []).slice();
    for (const [k, col, v, w] of ops) {
      if (k === "eq") rows = rows.filter((r) => r[col] === v);
      if (k === "in") rows = rows.filter((r) => v.includes(r[col]));
      if (k === "not") rows = rows.filter((r) => r[col] != null);
      if (k === "gte") rows = rows.filter((r) => String(r[col]) >= v);
      if (k === "lte") rows = rows.filter((r) => String(r[col]) <= v);
      if (k === "range") rows = rows.slice(v, w + 1);
    }
    return { data: rows, error: null };
  };
  export const supabase = { from(table) {
    const ops = [];
    const q = { select: () => q, order: () => q, eq: (c, v) => (ops.push(["eq", c, v]), q), in: (c, v) => (ops.push(["in", c, v]), q),
      not: (c) => (ops.push(["not", c]), q), gte: (c, v) => (ops.push(["gte", c, v]), q), lte: (c, v) => (ops.push(["lte", c, v]), q),
      range: (a, b) => (ops.push(["range", "", a, b]), q), then: (ok, bad) => Promise.resolve(run(table, ops)).then(ok, bad) };
    return q;
  } };
`;
async function load() {
  const out = await build({
    entryPoints: [join(root, "src/lib/programmeReport.js")], bundle: true, format: "esm", write: false, platform: "node", logLevel: "silent",
    plugins: [{ name: "mock", setup(b) {
      b.onResolve({ filter: /supabaseClient$/ }, () => ({ path: "mock", namespace: "mock" }));
      b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: mock, loader: "js" }));
    } }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
}

const seed = () => {
  globalThis.__DB = {
    programmes: [{ id: "g1", name: "Education Justice", lead_id: "u1", goal: "Every child learns.", sort_order: 1 }, { id: "g2", name: "Gender Justice", lead_id: null, sort_order: 2 }],
    programme_outcomes: [{ id: "o1", programme_id: "g1", code: "O1", title: "More children in school", sort_order: 1 }],
    programme_indicators: [{ id: "pi1", programme_id: "g1", programme_outcome_id: "o1", code: "PI1", name: "Children reached", unit: "people", rollup: "sum", target: null, sort_order: 1 }],
    programme_members: [{ programme_id: "g1", user_id: "u2", role: "manager" }],
    profiles: [{ id: "u1", full_name: "Amina Otieno" }, { id: "u2", full_name: "Peter Mwangi" }],
    projects: [
      { id: "a", code: "EJ-01", name: "Education in ASAL", programme_id: "g1", currency: "KES", start_date: "2026-01-01", end_date: "2026-12-31", status: "active", manager_id: "u2" },
      { id: "b", code: "EJ-02", name: "Budget tracking", programme_id: "g1", currency: "KES", start_date: "2026-01-01", end_date: "2026-12-31", status: "active" },
      { id: "c", code: "GJ-01", name: "Ending FGM", programme_id: "g2", currency: "KES", start_date: "2026-01-01", end_date: "2026-12-31", status: "active" },
    ],
    framework_nodes: [{ id: "n1", project_id: "a", level: "outcome", code: "1", title: "Access", programme_outcome_id: "o1" }],
    indicators: [
      { id: "i1", project_id: "a", code: "1.1", name: "Children enrolled", unit: "people", target: 100, aggregation: "sum", programme_indicator_id: "pi1" },
      { id: "i2", project_id: "b", code: "1.1", name: "Children reached", unit: "people", target: 50, aggregation: "sum", programme_indicator_id: "pi1" },
    ],
    indicator_values: [
      { id: "v1", indicator_id: "i1", period: "2026-03-31", value: 80, status: "approved" },
      { id: "v2", indicator_id: "i2", period: "2026-03-31", value: 20, status: "approved" },
      { id: "v3", indicator_id: "i2", period: "2026-04-30", value: 5, status: "submitted" },
    ],
    milestones: [{ id: "m1", project_id: "a", period: 1, slot: "required", milestone: "Training done", status: "achieved" }],
    budget_lines: [{ id: "l1", project_id: "a", section: "project_activities", amounts: [1000, 1000] }],
    budget_actuals: [{ id: "x1", project_id: "a", amount: 500, spent_on: "2026-03-01" }],
    risks: [], learning_log: [],
  };
};
const kpi = (r, label) => r.kpis.find((k) => k.label === label)?.value;
const table = (r, name) => (r.sections ? r.sections.flatMap((s) => s.tables) : r.tables).find((t) => t.name === name);

test("the programme report adds up the programme's projects and indicators", async () => {
  seed();
  const { programmeReport } = await load();
  const r = await programmeReport({ programmeId: "g1" }, { canSeeCosts: true, donors: [] });
  assert.equal(r.kind, "narrative");
  assert.equal(r.title, "Programme report: Education Justice");
  assert.equal(kpi(r, "Projects"), 2);
  assert.equal(kpi(r, "Average achievement"), "60%");            // (80% + 40%) / 2
  assert.equal(kpi(r, "Milestones achieved"), "1 of 1");
  assert.equal(kpi(r, "Board status"), "On track");
  const pi = table(r, "Programme indicators").rows[0];
  assert.deepEqual([pi[3], pi[4], pi[5], pi[7]], [100, 150, 67, "2 of 2"]);   // 80 + 20 against 100 + 50; the submitted value is left out
  assert.equal(table(r, "Programme outcomes").rows[0][4], 1);     // one project outcome contributes
  assert.equal(table(r, "Budget by project").rows[0][5], 25);     // 500 of 2000 spent
  assert.deepEqual(table(r, "Team").rows.map((x) => x[1]), ["Lead", "Manager"]);
  assert.ok(r.sections.some((s) => s.title.endsWith("Challenges and the way forward") && s.blocks.every((b) => b.text === "")));
});

test("a programme report leaves the budget out for people who cannot see costs", async () => {
  seed();
  const { programmeReport } = await load();
  const r = await programmeReport({ programmeId: "g1" }, { canSeeCosts: false, donors: [] });
  assert.equal(r.kpis.some((k) => k.label === "Budget spent"), false);
  assert.equal(r.sections.some((s) => s.id === "budget"), false);
});

test("a programme report needs a programme", async () => {
  seed();
  const { programmeReport } = await load();
  await assert.rejects(() => programmeReport({}, { canSeeCosts: true }), /Choose a programme/);
  await assert.rejects(() => programmeReport({ programmeId: "none" }, { canSeeCosts: true }), /Choose a programme/);
});

test("the scorecard has one row per programme, and one programme when one is chosen", async () => {
  seed();
  const { programmeScorecard } = await load();
  const all = await programmeScorecard({}, { canSeeCosts: true, donors: [] });
  assert.deepEqual(table(all, "Programmes").rows.map((x) => x[0]), ["Education Justice", "Gender Justice"]);
  assert.equal(table(all, "Projects by programme").rows.length, 3);
  const one = await programmeScorecard({ programmeId: "g1" }, { canSeeCosts: false, donors: [] });
  assert.equal(table(one, "Programmes").rows.length, 1);
  assert.equal(table(one, "Programmes").columns.some((c) => c.h === "% budget spent"), false);
  assert.equal(table(one, "Programmes").rows[0][4], 60);          // achievement
});
