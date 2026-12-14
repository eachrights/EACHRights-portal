// Builds the Secretariat update from a small in-memory database to check the numbers and the layout.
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
      if (k === "gte") rows = rows.filter((r) => String(r[col]) >= v);
      if (k === "lte") rows = rows.filter((r) => String(r[col]) <= v);
      if (k === "range") rows = rows.slice(v, w + 1);
    }
    return { data: rows, error: null };
  };
  export const supabase = { from(table) {
    const ops = [];
    const q = { select: () => q, order: () => q, eq: (c, v) => (ops.push(["eq", c, v]), q), in: (c, v) => (ops.push(["in", c, v]), q),
      gte: (c, v) => (ops.push(["gte", c, v]), q), lte: (c, v) => (ops.push(["lte", c, v]), q), range: (a, b) => (ops.push(["range", "", a, b]), q),
      then: (ok, bad) => Promise.resolve(run(table, ops)).then(ok, bad) };
    return q;
  } };
`;
async function load() {
  const out = await build({
    entryPoints: [join(root, "src/lib/secretariat.js")], bundle: true, format: "esm", write: false, platform: "node", logLevel: "silent",
    plugins: [{ name: "mock", setup(b) {
      b.onResolve({ filter: /supabaseClient$/ }, () => ({ path: "mock", namespace: "mock" }));
      b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: mock, loader: "js" }));
    } }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
}

const ms = (project_id, period, status) => ({ id: `${project_id}${period}${status}${Math.random()}`, project_id, period, slot: "required", milestone: `Milestone ${period} ${status}`, status, indicator_id: null, status_note: status === "achieved" ? "done" : null });
globalThis.__DB = {
  projects: [
    { id: "a", code: "ED-01", name: "Education project", donor: "Oxfam", programme: "Education Justice", theme: "Education", start_date: "2026-01-01", end_date: "2026-12-31", currency: "DKK", donor_id: null, reporting_frequency: "biannual", country: "Kenya" },
    { id: "b", code: "HE-01", name: "Strengthening Grant", donor: "Amplify Change", programme: "", theme: "Health SRHR", start_date: "2026-01-01", end_date: "2027-06-30", currency: "GBP", donor_id: null, reporting_frequency: "biannual", country: "Kenya" },
    { id: "z", code: "OLD", name: "Finished long ago", programme: "", theme: "", start_date: "2020-01-01", end_date: "2021-12-31", currency: "KES" },
  ],
  indicators: [{ id: "i1", project_id: "a", code: "1.1", name: "Duty bearers engaged", unit: "people", target: 20, aggregation: "sum" }],
  indicator_values: [{ id: "v1", indicator_id: "i1", period: "2026-03-01", value: 25, status: "approved" }, { id: "v2", indicator_id: "i1", period: "2025-03-01", value: 99, status: "approved" }],
  milestones: [
    ms("a", 1, "achieved"), ms("a", 1, "achieved"), ms("a", 1, "achieved"), ms("a", 1, "not_achieved"),     // 3 of 4 = 75%: on track
    ms("b", 1, "achieved"), ms("b", 1, "pending"), ms("b", 1, "pending"), ms("b", 2, "pending"),           // P1 ended: 1 of 3 = 33%: delayed; P2 not due
  ],
  budget_lines: [{ id: "l1", project_id: "a", section: "staff_costs", amounts: [50000, 50000] }, { id: "l2", project_id: "b", section: "staff_costs", amounts: [10000, 10000, 10000] }],
  budget_actuals: [{ id: "x1", project_id: "a", amount: 58000, spent_on: "2026-09-30" }, { id: "x2", project_id: "a", amount: 9000, spent_on: "2026-12-15" }],
  risks: [{ id: "r1", project_id: "a", ref_no: "R-1", title: "Funding withdrawn", likelihood: 4, impact: 5, status: "occurred", mitigation: "Diversify", owner_id: "u1" }],
  learning_log: [], profiles: [{ id: "u1", full_name: "Executive Director" }],
};

test("builds the update in the board's order with the board's status rule and spending against time", async () => {
  const { secretariatReport } = await load();
  const r = await secretariatReport({ from: "2026-01-01", to: "2026-11-30" }, { canSeeCosts: true, donors: [] });
  assert.equal(r.kind, "narrative");
  assert.deepEqual(r.sections.map((s) => s.title.split(" ")[0]), ["1.", "2.", "3.1", "3.2", "4.", "5.", "6.", "7."]);   // Education, then Health (the board's order)
  const dash = r.sections[1].tables[0].rows;
  const edu = dash.find((x) => x[0] === "Education Justice"), health = dash.find((x) => x[0] === "Health Justice");
  assert.equal(edu[1], "On track");                // 3 of 4 achieved = 75%
  assert.equal(edu[2], "3 of 4 (75%)");
  assert.equal(health[1], "Delayed");              // theme "Health SRHR" was mapped to Health Justice; 1 of 3 due = 33%
  assert.equal(health[2], "1 of 3 (33%)");
  assert.equal(edu[3], 58);                        // spent counted only up to the as-at date (30 Nov), not the 15 Dec entry
  assert.equal(edu[4], 92);                        // 11 of 12 months
  assert.equal(r.kpis.find((k) => k.label === "On track").value, 1);
  assert.equal(r.kpis.find((k) => k.label === "Delayed").value, 1);
  const finance = r.sections[0].blocks.find((b) => b.id === "finance").text;
  assert.match(finance, /58% of the budget/);
  assert.match(finance, /92% of project time/);
});

test("projects outside the reporting period are left out; indicator data is limited to the period", async () => {
  const { secretariatReport } = await load();
  const r = await secretariatReport({ from: "2026-01-01", to: "2026-11-30" }, { canSeeCosts: true });
  assert.ok(!r.sections[0].tables[0].rows.some((x) => x[0].startsWith("OLD")));
  const table = r.sections[2].tables[0].rows;       // Education programme indicators
  assert.equal(table[0][5], 25);                     // the 2025 value is not counted
  assert.equal(table[0][6], 125);
});

test("people without cost access get no money in the update", async () => {
  const { secretariatReport } = await load();
  const r = await secretariatReport({ from: "2026-01-01", to: "2026-11-30" }, { canSeeCosts: false });
  assert.ok(!r.sections[0].blocks.some((b) => b.id === "finance"));
  assert.ok(!r.sections[1].tables[0].columns.some((c) => /budget|spent|planned/i.test(c.h)));
  assert.ok(!JSON.stringify(r).includes("58000"));
});

test("challenges list missed milestones and serious risks; places the portal does not hold are blank for people to write", async () => {
  const { secretariatReport } = await load();
  const r = await secretariatReport({ from: "2026-01-01", to: "2026-11-30" }, { canSeeCosts: true });
  const edu = r.sections[2].blocks.find((b) => b.id === "challenge").text;
  assert.match(edu, /was not achieved/);
  assert.match(edu, /Funding withdrawn/);
  const upr = r.sections.find((s) => s.id === "upr");
  assert.ok(upr.blocks.every((b) => b.text === ""));
  assert.equal(r.sections.find((s) => s.id === "risks").tables[0].rows[0][3], "Critical");
});

test("an end date before the start date is refused", async () => {
  const { secretariatReport } = await load();
  await assert.rejects(secretariatReport({ from: "2026-05-01", to: "2026-01-01" }, { canSeeCosts: true }), /before the start/);
});
