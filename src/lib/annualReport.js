import { supabase } from "../supabaseClient";
import { currentValue } from "./indicators";
import { fetchAll } from "./reports.js";

export const FOCUS_AREAS = [
  [1, "ECOSOC rights advocacy", "To contribute to the existence and full operationalisation of progressive standards, policies and regulatory frameworks on ECOSOC rights."],
  [2, "Capacity development and system strengthening", "To enhance the efficiency and effectiveness of CSO partners through knowledge and capacity strengthening."],
  [3, "Research and knowledge management", "To generate, document and disseminate knowledge, data and evidence to inform advocacy and learning."],
  [4, "Partnership development", "To contribute to joint learning, programme synergies and scaling of impact through strategic collaborations."],
  [5, "Institutional development", "To strengthen the operational and programmatic capacity of EACHRights for sustainability."],
];

export const COUNTRIES = ["Kenya", "Uganda", "Tanzania"];
// A project may name several countries in one box, for example "Kenya, Uganda".
const inCountry = (p, c) => String(p.country || "").toLowerCase().includes(c.toLowerCase());

const num = (n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
const block = (id, text, placeholder, heading) => ({ id, text, placeholder, heading });

export async function annualReport(f) {
  if (!f.from || !f.to) throw new Error("Choose the start and end dates of the reporting year.");
  const [projects, inds, values, focus] = await Promise.all([
    fetchAll(() => supabase.from("projects").select("id, code, name, donor, partners, country, start_date, end_date").order("code")),
    fetchAll(() => supabase.from("indicators").select("id, project_id, name, unit, target, aggregation").order("id")),
    fetchAll(() => supabase.from("indicator_values").select("id, indicator_id, period, value, status").eq("status", "approved").gte("period", f.from).lte("period", f.to).order("id")),
    fetchAll(() => supabase.from("indicator_focus").select("indicator_id, focus_area").order("indicator_id")).catch(() => { throw new Error("Run supabase/schema_v58.sql in Supabase first."); }),
  ]);
  const period = projects.filter((p) => (!p.start_date || p.start_date <= f.to) && (!p.end_date || p.end_date >= f.from));
  const active = f.country ? period.filter((p) => inCountry(p, f.country)) : period;
  const byId = Object.fromEntries(active.map((p) => [p.id, p]));
  const area = Object.fromEntries(focus.map((x) => [x.indicator_id, x.focus_area]));
  const rows = inds.filter((i) => byId[i.project_id]).map((i) => {
    const cur = currentValue(i, values.filter((v) => v.indicator_id === i.id));
    const pct = i.target && cur != null ? Math.round((cur / i.target) * 100) : null;
    const status = cur == null ? "Not reported" : pct == null ? "Progressing" : pct >= 100 ? "Delivered" : "Partly delivered";
    return { i, cur, status, area: area[i.id] || 0, project: byId[i.project_id].code || byId[i.project_id].name };
  });
  const inArea = (n) => rows.filter((r) => r.area === n);
  const summary = (list) => (list.length ? `${list.filter((r) => r.cur != null).length} of ${list.length} indicators have approved data; ${list.filter((r) => r.status === "Delivered").length} met their target.` : "No indicators assigned.");
  const overall = (list) => (!list.some((r) => r.cur != null) ? "Not reported" : list.every((r) => r.status === "Delivered") ? "Delivered" : "Partly delivered");
  const donors = [...new Set(active.map((p) => p.donor).filter(Boolean))];
  const sec = (id, title, blocks, tables = []) => ({ id, title, blocks, tables });

  const progressTable = { name: "Progress by focus area", columns: [{ h: "Focus area" }, { h: "Evidence" }, { h: "Status" }], rows: FOCUS_AREAS.map(([n, name]) => [name, summary(inArea(n)), overall(inArea(n))]) };

  const sections = [
    sec("chair", "Message from the Chairperson", [block("chair", "", "The Chairperson's message.")]),
    sec("director", "Message from the Executive Director", [block("director", "", "The Executive Director's message.")]),
    sec("about", "About EACHRights", [
      block("about", "The East African Centre for Human Rights was established in May 2010 and registered as a Trust in Kenya in November 2010. It promotes, protects and enhances economic, social and cultural rights for vulnerable and marginalised groups in Kenya, Uganda and Tanzania."),
      block("vision", "A society that respects and upholds human rights and human dignity.", "", "Vision"),
      block("mission", "To promote and protect economic, social and cultural rights in Africa through advocacy, partnerships, capacity building and knowledge management.", "", "Mission"),
    ]),
    sec("glance", "The year at a glance", [block("headline", "", "Headline achievements for the year.")], [
      { name: "Focus areas", columns: [{ h: "Focus area" }, { h: "Strategic objective" }, { h: "Evidence this year" }], rows: FOCUS_AREAS.map(([n, name, goal]) => [`${n}. ${name}`, goal, summary(inArea(n))]) },
      { name: "Results by country", columns: [{ h: "Country" }, { h: "Projects", kind: "num" }, { h: "Evidence" }], rows: (f.country ? [f.country] : [...COUNTRIES, ""]).map((c) => {
        const list = period.filter((p) => (c ? inCountry(p, c) : !COUNTRIES.some((k) => inCountry(p, k))));
        const ids = new Set(list.map((p) => p.id));
        return [c || "Country not recorded", list.length, summary(rows.filter((r) => ids.has(r.i.project_id)))];
      }).filter((row) => row[0] !== "Country not recorded" || row[1]) },
      { name: "Projects in the period", columns: [{ h: "Code" }, { h: "Project" }, { h: "Funder" }], rows: active.map((p) => [p.code || "", p.name, p.donor || ""]) },
    ]),
    ...FOCUS_AREAS.map(([n, name, goal]) => sec(`fa${n}`, `Focus Area ${n}: ${name}`, [
      block(`fa${n}-objective`, `Strategic objective: ${goal}`),
      block(`fa${n}-changed`, "", "Dates, places and numbers.", "What changed"),
      block(`fa${n}-why`, "", "Who benefits, and how?", "Why it matters"),
      block(`fa${n}-ours`, "", "Our role and partners.", "Our contribution"),
      block(`fa${n}-evidence`, "", "Links, reports or media coverage.", "Evidence"),
    ], [{ name: "Results", columns: [{ h: "Project" }, { h: "Indicator" }, { h: "Achieved", kind: "num" }, { h: "Target", kind: "num" }, { h: "Status" }], rows: inArea(n).map((r) => [r.project, r.i.name, r.cur ?? "", r.i.target ?? "", r.status]) }])),
    sec("progress", "Progress by focus area", [], [progressTable]),
    sec("forward", "Key takeaways and looking ahead", [block("takeaways", "", "What did the year teach us?", "Key takeaways"), block("ahead", "", "Priorities for next year.", "Looking ahead")]),
    sec("thanks", "With thanks", [block("thanks", donors.length ? `We thank our funders: ${donors.join(", ")}.` : "", "Thank funders, partners and communities.")]),
  ];

  return {
    kind: "narrative",
    title: `EACHRights Annual Report ${f.to.slice(0, 4)}${f.country ? `: ${f.country}` : ""}`,
    filters: [["Period", `${f.from} to ${f.to}`], ["Country", f.country || "All countries"], ["Coverage", `${active.length} projects you can open`]],
    kpis: [{ label: "Projects", value: active.length }, { label: "Indicators", value: rows.length }, { label: "With approved data", value: rows.filter((r) => r.cur != null).length }, { label: "Targets met", value: rows.filter((r) => r.status === "Delivered").length }, { label: "Not yet assigned", value: inArea(0).length }],
    sections,
    assign: rows.map((r) => ({ id: r.i.id, label: `${r.project} · ${r.i.name}`, area: r.area })).sort((a, b) => a.area - b.area || a.label.localeCompare(b.label)),
  };
}

const key = (f) => `${f.from}|${f.to}${f.country ? `|${f.country}` : ""}`;

export async function setFocusArea(indicatorId, area) {
  const q = supabase.from("indicator_focus");
  const { error } = area ? await q.upsert({ indicator_id: indicatorId, focus_area: area }) : await q.delete().eq("indicator_id", indicatorId);
  return error ? error.message : null;
}

export async function loadAnnualDraft(f, sections) {
  const { data } = await supabase.from("annual_report_drafts").select("content, updated_at").eq("range_key", key(f)).maybeSingle();
  if (!data) return { sections, savedAt: null };
  return { savedAt: data.updated_at, sections: sections.map((s) => ({ ...s, blocks: s.blocks.map((b) => (b.id in data.content ? { ...b, text: data.content[b.id] } : b)) })) };
}

export async function saveAnnualDraft(f, generated, sections) {
  const original = Object.fromEntries(generated.flatMap((s) => s.blocks.map((b) => [b.id, b.text])));
  const content = Object.fromEntries(sections.flatMap((s) => s.blocks).filter((b) => b.text !== original[b.id]).map((b) => [b.id, b.text]));
  const { error } = await supabase.from("annual_report_drafts").upsert({ range_key: key(f), content, updated_at: new Date().toISOString() });
  return error ? error.message : null;
}
