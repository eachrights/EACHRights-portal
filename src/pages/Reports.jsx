import { useEffect, useState } from "react";
import { useProject } from "../lib/projectContext.jsx";
import { supabase } from "../supabaseClient";
import { ORG_NAME, LOGO_SRC } from "../config";
import { indicatorReport, dataReport, requisitionReport, riskReport, downloadXlsx, indicatorDeck } from "../lib/reports.js";
import { downloadPptx, loadLogo } from "../lib/exportPptx.js";
import { narrativeReport } from "../lib/narrative.js";
import { downloadWord } from "../lib/narrativeDoc.js";
import { donorReport, saveDonorDraft } from "../lib/donorReport.js";
import { listPeriods, periodMonthsFor } from "../lib/periods.js";

// Generate a report, look at it here, then download it as Excel or print it / save it as a PDF.
const PREVIEW_ROWS = 500;
const TAGS = { "On track": "approved", "At risk": "pending", Behind: "rejected", Approved: "approved", Rejected: "rejected", "Awaiting review": "pending", "Waiting for Finance": "pending", "Waiting for executive director": "pending", "Needs correction": "pending", Locked: "approved", Low: "approved", Medium: "pending", High: "rejected", Critical: "rejected" };

const TYPES = {
  donor: { label: "Donor progress report", about: "The donor's progress report for one reporting period, built from approved data only: each indicator against this period's target and the life-of-project target, the period's milestones and activities, and boxes for the narrative. Write in the boxes, press Save draft to keep your words, then download Word.", dates: "Period", needsProject: true, needsPeriod: true, build: donorReport },
  narrative: { label: "Project narrative", about: "A written report on the whole project: summary, progress against the results framework, workplan, data and evidence, risks and budget. It is drafted from the portal's data. Edit the text, then download Word or print to PDF.", dates: "Period", needsProject: true, build: narrativeReport },
  indicators: { label: "Indicator progress", about: "How far each indicator is towards its target, with how many approved values have evidence attached.", dates: "Reporting periods", build: indicatorReport },
  data: { label: "Data collection", about: "How many submissions each form received and their status, with every submission and its answers.", dates: "Submitted", build: dataReport },
  risks: { label: "Risks and learning", about: "The risk register as it stands today (owners, ratings, reviews, mitigation), a heat map, and the lessons and adaptive-management decisions in the learning log. The dates limit the learning entries only.", dates: "Learning entries", build: riskReport },
  requisitions: { label: "Requisitions and spending", about: "Requisitions by project and status, with totals. For people who can see costs.", dates: "Raised", build: requisitionReport },
};

const show = (v, kind) => {
  if (v === "" || v == null) return "";
  if (kind === "pct") return `${v}%`;
  if (kind === "num" || kind === "money") return Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
  return String(v);
};

function ReportTable({ t }) {
  const shown = t.rows.slice(0, PREVIEW_ROWS);
  return (
    <>
      <h3>{t.name}</h3>
      {t.rows.length === 0 ? <p className="empty">Nothing to show for these choices.</p> : (
        <table className="report-table">
          <thead><tr>{t.columns.map((c) => <th key={c.h} className={c.kind === "num" || c.kind === "money" || c.kind === "pct" ? "num" : ""}>{c.h}</th>)}</tr></thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i}>
                {t.columns.map((c, ci) => (
                  <td key={ci} className={c.kind === "num" || c.kind === "money" || c.kind === "pct" ? "num" : ""}>
                    {c.kind === "status" ? <span className={"tag " + (TAGS[r[ci]] || "")}>{r[ci]}</span> : show(r[ci], c.kind)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {t.rows.length > PREVIEW_ROWS && <p><small>Showing the first {PREVIEW_ROWS} of {t.rows.length} rows. The Excel download has all of them.</small></p>}
    </>
  );
}

// The written report: every block of text can be edited before it is downloaded or printed.
function NarrativeBody({ sections, setSections }) {
  const edit = (si, bi, text) => setSections(sections.map((s, i) => (i !== si ? s : { ...s, blocks: s.blocks.map((b, j) => (j !== bi ? b : { ...b, text })) })));
  return sections.map((s, si) => (
    <div key={s.id} className="narr-section">
      <h3 className="narr-title">{s.title}</h3>
      {s.blocks.map((b, bi) => (
        <div key={b.id} className="narr-block">
          {b.heading && <h4 className={b.text.trim() ? "" : "no-print"}>{b.heading}{b.save && <small className="narr-save no-print"> · your words, kept with the draft</small>}</h4>}
          <textarea
            className="edit-text no-print" value={b.text} placeholder={b.placeholder || ""}
            rows={Math.min(24, Math.max(3, Math.ceil(b.text.length / 100) + (b.text.match(/\n/g) || []).length))}
            onChange={(e) => edit(si, bi, e.target.value)}
          />
          {b.text.trim() && <div className="print-text">{b.text}</div>}
          {b.hint && <small className="no-print narr-hint">{b.hint}</small>}
        </div>
      ))}
      {s.tables.filter((tb) => tb.rows.length).map((tb) => <ReportTable key={tb.name} t={tb} />)}
    </div>
  ));
}

export default function Reports({ profile, canSeeCosts }) {
  const { projectId, setProjectId } = useProject();
  const [type, setType] = useState("narrative");
  const [projects, setProjects] = useState([]);
  const [donors, setDonors] = useState([]);
  const [forms, setForms] = useState([]);
  const [saved, setSaved] = useState(null);   // message after saving a donor draft
  const [f, setF] = useState({ projectId: "", formId: "", status: "", from: "", to: "", period: "" });
  useEffect(() => { setF((x) => ({ ...x, projectId: projectId || "", formId: "", period: "" })); setReport(null); }, [projectId]);
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sign, setSign] = useState(true);
  const [sections, setSections] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    supabase.from("projects").select("id, code, name, start_date, end_date, donor_id, reporting_frequency").order("code").then(({ data }) => setProjects(data || []));
    supabase.from("donors").select("id, name, period_months, currency").then(({ data }) => setDonors(data || []));
    supabase.from("forms").select("id, title, project_id").order("title").then(({ data }) => setForms(data || []));
  }, []);

  const types = Object.entries(TYPES).filter(([k]) => k !== "requisitions" || canSeeCosts);
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value, ...(k === "projectId" ? { period: "" } : {}) }); setReport(null); };
  const pick = (k) => { setType(k); setReport(null); setError(""); setSaved(null); };
  const chosen = projects.find((x) => x.id === f.projectId);
  const periodChoices = chosen ? listPeriods(chosen, periodMonthsFor(chosen, donors)) : [];

  async function generate() {
    setError(""); setBusy(true); setReport(null);
    try {
      const r = await TYPES[type].build(f, { projects, forms, canSeeCosts, donors });
      setSaved(null);
      setReport({ ...r, at: new Date() });
      if (r.kind === "narrative") setSections(r.sections);
    } catch (e) { setError(e.message || String(e)); }
    setBusy(false);
  }
  async function excel() {
    setError("");
    try { await downloadXlsx(report, profile.full_name); } catch (e) { setError(e.message || String(e)); }
  }

  async function saveDraft(status) {
    setError(""); setSaved(null);
    const err = await saveDonorDraft(report.donor, sections, status);
    if (err) return setError(err);
    setReport({ ...report, donor: { ...report.donor, status } });
    setSaved(status === "final" ? "Marked as final. Your narrative is saved." : "Draft saved. Your narrative will be here next time you generate this report.");
  }
  async function word() {
    setError("");
    try { await downloadWord(report, sections, { who: profile.full_name, sign, orgName: ORG_NAME, logoSrc: LOGO_SRC }); } catch (e) { setError(e.message || String(e)); }
  }
  async function powerpoint() {
    setError("");
    try {
      const logo = await loadLogo(LOGO_SRC);
      await downloadPptx(indicatorDeck(report), `${report.title} ${new Date().toISOString().slice(0, 10)}`, logo);
    } catch (e) { setError(e.message || String(e)); }
  }

  const t = TYPES[type];
  return (
    <section>
      <h1>Reports</h1>
      <div className="no-print">
        <div className="tabs">{types.map(([k, v]) => <button key={k} className={type === k ? "on" : ""} onClick={() => pick(k)}>{v.label}</button>)}</div>
        <p><small>{t.about}</small></p>
        <div className="card report-filters">
          <label>Project
            <select value={f.projectId} onChange={set("projectId")} disabled title="Change the project in the bar at the top of the page"><option value="">{t.needsProject ? "Choose a project…" : "All projects"}</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}</select>
          </label>
          {type === "data" && (
            <label>Form
              <select value={f.formId} onChange={set("formId")}><option value="">All forms</option>{forms.filter((x) => !f.projectId || x.project_id === f.projectId).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select>
            </label>
          )}
          {type === "requisitions" && (
            <label>Status
              <select value={f.status} onChange={set("status")}>
                <option value="">All statuses</option><option value="pending">Waiting for Finance</option><option value="finance_approved">Waiting for executive director</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
              </select>
            </label>
          )}
          {t.needsPeriod ? (
            <label>Reporting period
              <select value={f.period} onChange={set("period")} disabled={!f.projectId}>
                <option value="">{f.projectId ? (periodChoices.length ? "Choose a period…" : "Project has no start date") : "Choose a project first"}</option>
                {periodChoices.map((x) => <option key={x.n} value={x.n}>{x.text}</option>)}
              </select>
            </label>
          ) : (
            <>
              <label>{t.dates} from<input type="date" value={f.from} onChange={set("from")} /></label>
              <label>{t.dates} to<input type="date" value={f.to} onChange={set("to")} /></label>
            </>
          )}
          <div className="report-go"><button onClick={generate} disabled={busy || (t.needsProject && !f.projectId) || (t.needsPeriod && !f.period)}>{busy ? "Generating…" : "Generate report"}</button></div>
        </div>
        {error && <p className="error">{error}</p>}
        {report && (
          <div className="row" style={{ margin: "0 0 1rem" }}>
            {report.kind === "narrative" ? <button onClick={word}>Download Word</button> : <button onClick={excel}>Download Excel</button>}
            {type === "donor" && <button className="ghost" onClick={excel}>Download Excel (tables)</button>}
            {type === "donor" && <button className="ghost" onClick={() => saveDraft("draft")} disabled={report.donor?.status === "final"} title={report.donor?.status === "final" ? "Marked final. Ask a framework editor to change it." : ""}>Save draft</button>}
            {type === "donor" && <button className="ghost" onClick={() => saveDraft("final")} disabled={report.donor?.status === "final"}>Mark as final</button>}
            {type === "indicators" && <button onClick={powerpoint}>Download PowerPoint</button>}
            <button className="ghost" onClick={() => window.print()}>Print or save as PDF</button>
            <label className="inline"><input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} />Include signature block</label>
            <small>Generated {report.at.toLocaleString()}</small>
          </div>
        )}
        {!report && !busy && !error && <p className="empty">Choose what to include, then press Generate report. Leave the dates empty for everything.</p>}
        {report?.kind === "narrative" && type === "donor" && (
          <>
            <p className={"notice" + (report.donor.locked ? "" : " warn-note")}>{report.donor.locked ? "This period is signed off and locked, so the figures are final." : "This period is not locked yet, so the figures may still change. Lock the period on the Approvals page before you send this report."} The numbers are rebuilt from approved data each time you generate. The boxes marked "your words" are saved when you press Save draft, and come back next time.</p>
            {report.donor.status === "final" && <p className="notice">This report is marked final{report.donor.updatedAt ? ` (saved ${new Date(report.donor.updatedAt).toLocaleDateString()})` : ""}.</p>}
            {saved && <p className="notice">{saved}</p>}
          </>
        )}
        {report?.kind === "narrative" && type !== "donor" && <p className="notice">This is a first draft written from the portal's data. Read it, correct it and add what only people can write (challenges, lessons learned) before you download it. Empty boxes are left out.</p>}
      </div>

      {report && (
        <div className="print-area report">
          <div className="print-only report-head">
            <img className="report-logo" src={LOGO_SRC} alt={ORG_NAME} />
            <div>
              <strong>{ORG_NAME}</strong>
              <h2>{report.title}</h2>
              <p>Generated {report.at.toLocaleString()} by {profile.full_name}</p>
            </div>
          </div>
          <h2 className="no-print-title">{report.title}</h2>
          <p className="report-filter-line">{report.filters.map(([k, v]) => <span key={k}><b>{k}:</b> {v}</span>)}</p>
          <div className="kpi-row">{report.kpis.map((k) => <div className="kpi" key={k.label}><strong>{k.value}</strong><span>{k.label}</span></div>)}</div>
          {report.kind === "narrative"
            ? <NarrativeBody sections={sections} setSections={setSections} />
            : report.tables.map((tb) => <ReportTable key={tb.name} t={tb} />)}
          {report.note && <p className="report-note"><small>{report.note}</small></p>}
          {sign && (
            <div className="report-sign">
              <h3>Sign-off</h3>
              <div className="sign-grid">
                {["Prepared by", "Reviewed by", "Approved by"].map((role, i) => (
                  <div key={role} className="sign-box">
                    <b>{role}</b>
                    <div className="sign-line"><span>Name{i === 0 ? `: ${profile.full_name}` : ""}</span></div>
                    <div className="sign-line"><span>Title</span></div>
                    <div className="sign-line tall"><span>Signature</span></div>
                    <div className="sign-line"><span>Date</span></div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
