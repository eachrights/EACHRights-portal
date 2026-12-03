import { BANDS, bandColor, summarise } from "./dashboardData";
import { BUDGET_SECTIONS } from "./donorImport";
import { ORG_NAME } from "../config";

const money = (n, cur = "") => (cur ? cur + " " : "") + Number(n || 0).toLocaleString("en-GB", { maximumFractionDigits: 0 });
const fmtDate = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

// One slide model feeds both the in-app slideshow and the PowerPoint file, so they always match.
// Slide types: title | summary | bars | columns | closing
export function buildDeck(data, projects, scopeLabel) {
  const all = summarise(projects);
  const slides = [{ type: "title", title: scopeLabel === "All projects" ? "Programme results" : scopeLabel, subtitle: `${ORG_NAME} · ${fmtDate(data.generated)}` }];

  const kpis = [
    { label: "Projects", value: String(all.projects) },
    { label: "Indicators", value: String(all.indicators) },
    { label: "Average achievement", value: all.achievement == null ? "–" : all.achievement + "%" },
    { label: "Waiting for approval", value: String(data.pendingApprovals) },
  ];
  slides.push({ type: "summary", title: "Where we stand", kpis, bands: BANDS.map((b) => ({ label: b.label, value: all.bands[b.key], color: b.color })), note: "Achievement is the approved value as a share of the indicator target, capped at 100% per indicator." });

  if (projects.length > 1) {
    slides.push({ type: "bars", title: "Achievement by project", rows: projects.map((p) => ({ label: p.code, value: p.achievement, color: bandColor(p.achievement == null ? "no_data" : p.achievement >= 75 ? "on_track" : p.achievement >= 40 ? "at_risk" : "behind") })), note: "Average of each project's indicators against target." });
  }

  projects.forEach((p) => {
    const rows = p.indicators.filter((x) => x.target).slice(0, 8).map((x) => ({ label: x.code ? x.code : x.name, value: x.pct == null ? null : Math.min(100, x.pct), color: bandColor(x.band) }));
    if (rows.length) slides.push({ type: "bars", title: `${p.code}: indicator progress`, subtitle: p.name, rows, note: p.indicators.length > rows.length ? `Showing ${rows.length} of ${p.indicators.length} indicators.` : "Approved values against targets." });
  });

  if (data.canSeeCosts) {
    const withBudget = projects.filter((p) => p.planned > 0);
    if (withBudget.length) {
      const n = Math.max(...withBudget.map((p) => p.budgetByPeriod.length));
      const cur = withBudget.length === 1 ? withBudget[0].currency : "";
      slides.push({ type: "columns", title: "Planned budget by reporting period", labels: Array.from({ length: n }, (_, i) => "P" + (i + 1)), series: [{ name: "Planned", color: "#066f38", values: Array.from({ length: n }, (_, i) => withBudget.reduce((s, p) => s + (p.budgetByPeriod[i] || 0), 0)) }], note: `Total planned: ${money(withBudget.reduce((s, p) => s + p.planned, 0), cur)}.` });
      const sec = {};
      withBudget.forEach((p) => Object.entries(p.budgetBySection).forEach(([k, v]) => { sec[k] = (sec[k] || 0) + v; }));
      const keys = Object.keys(BUDGET_SECTIONS).filter((k) => sec[k]);
      if (keys.length) slides.push({ type: "bars", title: "Planned budget by section", unit: "", max: Math.max(...keys.map((k) => sec[k])), rows: keys.map((k) => ({ label: BUDGET_SECTIONS[k], value: Math.round(sec[k]), color: "#066f38" })), note: "Amounts are in each donor's budget currency." });
    }
    const spend = projects.filter((p) => p.travel + p.expenses > 0);
    if (spend.length) slides.push({ type: "columns", title: "Approved travel and expenses", labels: spend.map((p) => p.code), series: [{ name: "Travel", color: "#053f22", values: spend.map((p) => p.travel) }, { name: "Expenses", color: "#84b82f", values: spend.map((p) => p.expenses) }], note: "Approved requests and claims only." });
  }

  const behind = projects.flatMap((p) => p.indicators.filter((x) => x.band === "behind" || x.band === "no_data").map((x) => `${p.code} ${x.code || x.name}: ${x.band === "no_data" ? "no approved data yet" : x.pct + "% of target"}`));
  slides.push({ type: "closing", title: "Needs attention", items: behind.length ? behind.slice(0, 8).concat(behind.length > 8 ? [`…and ${behind.length - 8} more`] : []) : ["All indicators with data are at or above 40% of target."], note: data.pendingApprovals ? `${data.pendingApprovals} indicator value(s) are waiting for approval.` : "" });
  return slides;
}
