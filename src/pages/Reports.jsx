import { useCallback, useEffect, useMemo, useState } from "react";
import { useProject } from "../lib/projectContext.jsx";
import { supabase } from "../supabaseClient";
import { ORG_NAME, LOGO_SRC } from "../config";
import { indicatorReport, dataReport, requisitionReport, riskReport, downloadXlsx, indicatorDeck } from "../lib/reports.js";
import { downloadPptx, loadLogo } from "../lib/exportPptx.js";
import { narrativeReport } from "../lib/narrative.js";
import { secretariatReport } from "../lib/secretariat.js";
import { loadNarrativeDraft, saveNarrativeDraft } from "../lib/narrativeDraft.js";
import { COUNTRIES, annualReport, loadAnnualDraft, saveAnnualDraft } from "../lib/annualReport.js";
import FocusAssign from "../components/reports/FocusAssign.jsx";
import { downloadWord } from "../lib/narrativeDoc.js";
import { donorReport, saveDonorDraft } from "../lib/donorReport.js";
import { programmeReport, programmeScorecard } from "../lib/programmeReport.js";
import ReportLibrary, { Glyph } from "../components/reports/ReportLibrary.jsx";
import { ReportTable, NarrativeBody } from "../components/reports/ReportParts.jsx";
import { listPeriods, periodMonthsFor } from "../lib/periods.js";
import ReportSignOff from "../components/ReportSignOff.jsx";
import ReportsWaiting from "../components/ReportsWaiting.jsx";
import { loadSignOffs, fingerprint } from "../lib/signatures.js";

// Generate a report, look at it here, then download it as Word or Excel, or print it / save it as a PDF.
const TYPES = {
  programme: { group: "programme", icon: "programme", label: "Programme report", short: "One programme written up: results, projects, budget, risks and what comes next.", needs: "Needs a programme", about: "A written report on one programme, drafted from the portal: its goal and outcomes, programme indicators rolled up from its projects, the status of each project by the board's milestone rule, budget against time, the highest risks, lessons and the team. Edit the text, add what only people can write, then download Word or Excel.", dates: "Indicator data", needsProgramme: true, build: programmeReport },
  scorecard: { group: "programme", icon: "scorecard", label: "Programme scorecard", short: "Every programme side by side, with its projects underneath.", needs: "All programmes, or one", about: "One row per programme: projects, average achievement, milestones against the board's status rule, budget spent against time elapsed, and open risks, followed by every project grouped under its programme. Leave the programme on All programmes to compare them.", dates: "Indicator data", build: programmeScorecard },
  donor: { group: "project", icon: "donor", label: "Donor progress report", short: "The donor's report for one period, from approved data only.", needs: "Needs a project and period", about: "The donor's progress report for one reporting period, built from approved data only: each indicator against this period's target and the life-of-project target, the period's milestones and activities, and boxes for the narrative. Write in the boxes, press Save draft to keep your words, then download Word.", dates: "Period", needsProject: true, needsPeriod: true, build: donorReport },
  narrative: { group: "project", icon: "narrative", label: "Project narrative", short: "A written report on a whole project.", needs: "Needs a project", about: "A written report on the whole project: summary, progress against the results framework, workplan, data and evidence, risks and budget. It is drafted from the portal's data. Edit the text, then download Word or print to PDF.", dates: "Period", needsProject: true, build: narrativeReport },
  indicators: { group: "project", icon: "indicators", label: "Indicator progress", short: "How far each indicator is towards its target.", needs: "Any project or programme", about: "How far each indicator is towards its target, with how many approved values have evidence attached.", dates: "Reporting periods", build: indicatorReport },
  annual: { group: "board", icon: "board", orgWide: true, build: annualReport, label: "Annual report", short: "The whole organisation, by focus area.", needs: "Needs a start and end date", about: "The organisation-wide annual report, laid out by the five focus areas." },
  secretariat: { group: "board", icon: "board", label: "Secretariat update", short: "The Executive Director's update to the Board.", needs: "All projects, for a period", about: "The Executive Director's update to the Board, laid out like the Secretariat update template: executive summary, programme dashboard (status by the board's milestone rule, budget spent against time elapsed), programme updates, risks, lessons and decisions requested. Drafted from the portal; the dates are the reporting period, and the Project bar should show All projects. Parts the portal does not hold are left as empty boxes for you to write.", dates: "Reporting period", build: secretariatReport },
  data: { group: "operations", icon: "data", label: "Data collection", short: "Submissions per form and their status.", needs: "Any project or programme", about: "How many submissions each form received and their status, with every submission and its answers.", dates: "Submitted", build: dataReport },
  risks: { group: "operations", icon: "risks", label: "Risks and learning", short: "The risk register, heat map and learning log.", needs: "Any project or programme", about: "The risk register as it stands today (owners, ratings, reviews, mitigation), a heat map, and the lessons and adaptive-management decisions in the learning log. The dates limit the learning entries only.", dates: "Learning entries", build: riskReport },
  requisitions: { group: "operations", icon: "money", label: "Requisitions and spending", short: "Requisitions by project and status, with totals.", needs: "For people who see costs", about: "Requisitions by project and status, with totals. For people who can see costs.", dates: "Raised", build: requisitionReport },
};

export default function Reports({ profile, canSeeCosts, go }) {
  const { projects: allProjects, projectId, setProjectId, programmeId, setProgrammeId, programmes, scopeProjects, programme, scopeIds } = useProject();
  const progChosen = !!programmeId && programmeId !== "none";
  // "Write programme report" on the My programme page leaves a note here so this page opens on the programme report.
  const [type, setType] = useState(() => { try { const h = sessionStorage.getItem("reportsType"); if (h && TYPES[h]) return h; } catch { /* no storage: open on the default */ } return "narrative"; });
  useEffect(() => { try { sessionStorage.removeItem("reportsType"); } catch { /* nothing to clear */ } }, []);
  const [projects, setProjects] = useState([]);
  const [donors, setDonors] = useState([]);
  const [forms, setForms] = useState([]);
  const [saved, setSaved] = useState(null);   // message after saving a donor draft
  const [f, setF] = useState({ projectId: "", formId: "", status: "", from: "", to: "", period: "" });
  useEffect(() => { setF((x) => ({ ...x, projectId: projectId || "", formId: "", period: "" })); setReport(null); }, [projectId, programmeId]);
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sign, setSign] = useState(true);
  const [sections, setSections] = useState([]);
  const [error, setError] = useState("");
  const [signs, setSigns] = useState({});   // signatures on this report, "<report key>|<step>" -> row
  const [tick, setTick] = useState(0);        // bumps after any signature so the "Waiting for you" list refreshes
  const [pendingOpen, setPendingOpen] = useState(null); // a report chosen from "Waiting for you", opened once the project bar matches it
  const [autoRun, setAutoRun] = useState(false);
  const [hash, setHash] = useState(null);   // fingerprint of the figures now, compared with the one stored when someone signed

  useEffect(() => {
    supabase.from("projects").select("id, code, name, start_date, end_date, donor_id, reporting_frequency").order("code").then(({ data }) => setProjects(data || []));
    supabase.from("donors").select("id, name, period_months, currency").then(({ data }) => setDonors(data || []));
    supabase.from("forms").select("id, title, project_id").order("title").then(({ data }) => setForms(data || []));
  }, []);

  const types = Object.entries(TYPES).filter(([k]) => k !== "requisitions" || canSeeCosts);
  const t = TYPES[type];
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value, ...(k === "projectId" ? { period: "" } : {}) }); setReport(null); };
  const pick = (k) => { setType(k); setReport(null); setError(""); setSaved(null); };
  const chosen = projects.find((x) => x.id === f.projectId);
  const periodChoices = chosen ? listPeriods(chosen, periodMonthsFor(chosen, donors)) : [];
  const showProgrammeSelect = programmes.length > 0 && !t.needsProject && !t.orgWide;
  const showProjectSelect = !t.needsProgramme && !t.orgWide && type !== "scorecard";

  // A report is not saved anywhere, so its signatures are kept under a key made from its type and filters: whoever generates
  // the same report (same type, project, period and dates) sees the signatures already given.
  // A programme report is keyed by its programme, not by the project chosen in the bar; a programme-wide report of another
  // kind gets its own key; reports without a programme keep the key they always had, so earlier signatures still match.
  const reportKey = useMemo(() => {
    if (!report) return "";
    if (t.orgWide) return [type, f.from, f.to, ...(f.country ? [f.country] : [])].join("|");
    const byProgramme = t.needsProgramme || (!f.projectId && programmeId);
    return [type, t.needsProgramme ? "" : f.projectId, f.period, f.formId, f.status, f.from, f.to, ...(byProgramme ? [programmeId] : [])].join("|");
  }, [report, type, t, f, programmeId]);
  const reloadSigns = useCallback(async () => {
    if (!reportKey) { setSigns({}); return; }
    try { setSigns(await loadSignOffs("report", [reportKey])); } catch { setSigns({}); }
    setTick((n) => n + 1);
  }, [reportKey]);
  useEffect(() => { reloadSigns(); }, [reloadSigns]);
  useEffect(() => {
    let live = true;
    setHash(null);
    if (!report) return undefined;
    const tables = report.kind === "narrative" ? (report.sections || []).flatMap((x) => x.tables || []) : (report.tables || []);
    fingerprint({ kpis: report.kpis, tables: tables.map((tb) => [tb.name, (tb.columns || []).map((c) => c.h), tb.rows]) }).then((h) => { if (live) setHash(h); });
    return () => { live = false; };
  }, [report]);

  // Open a report from "Waiting for you": switch to its programme and project, set its type and filters, then generate it.
  const openFlow = (flt) => {
    if (!flt?.type || !TYPES[flt.type]) return;
    setError(""); setPendingOpen(flt);
    if ((flt.projectId || "") !== (projectId || "")) setProjectId(flt.projectId || null);
    if (flt.programmeId && flt.programmeId !== programmeId) setProgrammeId(flt.programmeId);
  };
  useEffect(() => {
    if (!pendingOpen || (pendingOpen.projectId || "") !== (projectId || "")) return;
    if (pendingOpen.programmeId && pendingOpen.programmeId !== programmeId) return;
    setType(pendingOpen.type);
    setF({ projectId: pendingOpen.projectId || "", formId: pendingOpen.formId || "", status: pendingOpen.status || "", from: pendingOpen.from || "", to: pendingOpen.to || "", period: pendingOpen.period || "", country: pendingOpen.country || "" });
    setReport(null); setPendingOpen(null); setAutoRun(true);
  }, [pendingOpen, projectId, programmeId]);
  useEffect(() => { if (autoRun) { setAutoRun(false); generate(); } }, [autoRun]); // eslint-disable-line react-hooks/exhaustive-deps

  async function generate() {
    setError(""); setBusy(true); setReport(null);
    try {
      const own = t.needsProgramme ? "" : f.projectId;
      const r = await t.build(
        { ...f, projectId: own, programmeId: progChosen ? programmeId : "", projectIds: own ? null : scopeIds, programmeName: !own && programme ? programme.name : "" },
        { projects, forms, canSeeCosts, donors },
      );
      setSaved(null);
      setReport({ ...r, at: new Date() });
      if (type === "narrative") {
        const scope = { projectId: own, from: f.from, to: f.to };
        const d = await loadNarrativeDraft(scope, r.sections);
        setReport({ ...r, at: new Date(), draftScope: scope });
        setSections(d.sections);
        if (d.savedAt) setSaved(`Your saved draft from ${new Date(d.savedAt).toLocaleString()} has been loaded.`);
      } else if (type === "annual") {
        const d = await loadAnnualDraft(f, r.sections);
        setSections(d.sections);
        if (d.savedAt) setSaved(`Your saved draft from ${new Date(d.savedAt).toLocaleString()} has been loaded.`);
      } else if (r.kind === "narrative") setSections(r.sections);
    } catch (e) { setError(e.message || String(e)); }
    setBusy(false);
  }
  // A written report keeps its tables inside its sections; Excel gets them as sheets, with the text edits left out.
  const forExcel = () => (report.kind === "narrative" ? { ...report, tables: sections.flatMap((x) => x.tables.filter((tb) => tb.rows.length)) } : report);
  async function excel() {
    setError("");
    try { await downloadXlsx(forExcel(), profile.full_name); } catch (e) { setError(e.message || String(e)); }
  }

  async function saveDraft(status) {
    setError(""); setSaved(null);
    const err = await saveDonorDraft(report.donor, sections, status);
    if (err) return setError(err);
    setReport({ ...report, donor: { ...report.donor, status } });
    setSaved(status === "final" ? "Marked as final. Your narrative is saved." : "Draft saved. Your narrative will be here next time you generate this report.");
  }
  async function saveNarrative() {
    setError(""); setSaved(null);
    const err = type === "annual" ? await saveAnnualDraft(f, report.sections, sections) : await saveNarrativeDraft(report.draftScope, report.sections, sections);
    if (err) return setError(err);
    setSaved("Draft saved.");
  }
  async function word() {
    setError("");
    try { await downloadWord(report, sections, {
        who: profile.full_name, sign, orgName: ORG_NAME, logoSrc: LOGO_SRC,
        signoffs: { prepared: signs[`${reportKey}|prepared`], reviewed: signs[`${reportKey}|reviewed`], approved: signs[`${reportKey}|approved`] },
      }); } catch (e) { setError(e.message || String(e)); }
  }
  async function powerpoint() {
    setError("");
    try {
      const logo = await loadLogo(LOGO_SRC);
      await downloadPptx(indicatorDeck(report), `${report.title} ${new Date().toISOString().slice(0, 10)}`, logo);
    } catch (e) { setError(e.message || String(e)); }
  }

  const needMsg = t.needsProgramme && !progChosen ? "Choose a programme to continue." : t.needsProject && !f.projectId ? "Choose a project to continue." : t.needsPeriod && !f.period ? "Choose a reporting period to continue." : "";
  const isNarr = report?.kind === "narrative";
  return (
    <section className="rp-page">
      <header className="rp-head no-print">
        <span className="rp-eyebrow">Reporting</span>
        <h1>Reports</h1>
        <p className="rp-lede">Choose a report, set its scope, and the portal writes it from approved data. Edit the words, then download Word or Excel, or print it as a PDF.</p>
      </header>
      <ReportsWaiting tick={tick} onOpen={openFlow} />

      <ReportLibrary types={types} selected={type} onPick={pick} />

      <div className="card rp-builder no-print">
        <div className="rp-builder-head">
          <span className="rp-card-icon big"><Glyph name={t.icon} /></span>
          <div><h2>{t.label}</h2><p>{t.about}</p></div>
        </div>
        <div className="report-filters rp-filters">
          {type === "annual" && <label>Country<select value={f.country || ""} onChange={set("country")}><option value="">All countries</option>{COUNTRIES.map((c) => <option key={c}>{c}</option>)}</select></label>}
          {showProgrammeSelect && (
            <label>Programme
              <select value={programmeId} onChange={(e) => setProgrammeId(e.target.value)}>
                <option value="">{t.needsProgramme ? "Choose a programme…" : "All programmes"}</option>
                {programmes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                {!t.needsProgramme && allProjects.some((p) => !p.programme_id) && <option value="none">No programme</option>}
              </select>
            </label>
          )}
          {showProjectSelect && (
            <label>Project
              <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">{t.needsProject ? "Choose a project…" : programme ? `All projects in ${programme.name}` : "All projects"}</option>
                {scopeProjects.map((p) => <option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
              </select>
            </label>
          )}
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
        </div>
        <div className="rp-builder-foot">
          <button onClick={generate} disabled={busy || !!needMsg}>{busy ? "Generating…" : report ? "Generate again" : "Generate report"}</button>
          <small>{needMsg || "Leave the dates empty for everything."}</small>
          {go && t.needsProgramme && <button type="button" className="link-btn" onClick={() => go("myprogramme")}>Open My programme</button>}
          {go && type === "donor" && f.projectId && <button type="button" className="link-btn" onClick={() => go("approvals", f.projectId)}>Lock periods on Approvals</button>}
        </div>
      </div>

      {error && <p className="error no-print" role="alert">{error}</p>}
      {busy && <div className="rp-busy no-print" aria-live="polite"><span /><span /><span /><small>Reading the approved data and writing the report…</small></div>}
      {!report && !busy && !error && (
        <div className="rp-empty no-print">
          <strong>Your report will appear here.</strong>
          <ol><li>Pick a report above.</li><li>Set the scope and dates.</li><li>Press Generate report, edit the words, then download.</li></ol>
        </div>
      )}

      {report && (
        <>
          <div className="rp-toolbar no-print">
            <div className="rp-toolbar-main">
              {isNarr ? <button onClick={word}>Download Word</button> : <button onClick={excel}>Download Excel</button>}
              {isNarr && <button className="ghost" onClick={excel}>Download Excel</button>}
              {type === "indicators" && <button className="ghost" onClick={powerpoint}>Download PowerPoint</button>}
              <button className="ghost" onClick={() => window.print()}>Print or save as PDF</button>
            </div>
            <div className="rp-toolbar-side">
              {type === "donor" && <button className="ghost" onClick={() => saveDraft("draft")} disabled={report.donor?.status === "final"} title={report.donor?.status === "final" ? "Marked final. Ask a framework editor to change it." : ""}>Save draft</button>}
              {type === "donor" && <button className="ghost" onClick={() => saveDraft("final")} disabled={report.donor?.status === "final"}>Mark as final</button>}
              {(type === "narrative" || type === "annual") && <button className="ghost" onClick={saveNarrative}>Save draft</button>}
              <label className="inline"><input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} />Include signature block</label>
            </div>
          </div>
          {isNarr && type === "donor" && (
            <>
              <p className={"notice no-print" + (report.donor.locked ? "" : " warn-note")}>{report.donor.locked ? "This period is signed off and locked, so the figures are final." : "This period is not locked yet, so the figures may still change. Lock the period on the Approvals page before you send this report."} The numbers are rebuilt from approved data each time you generate. The boxes marked "your words" are saved when you press Save draft, and come back next time.</p>
              {report.donor.status === "final" && <p className="notice no-print">This report is marked final{report.donor.updatedAt ? ` (saved ${new Date(report.donor.updatedAt).toLocaleDateString()})` : ""}.</p>}
              {saved && <p className="notice no-print">{saved}</p>}
            </>
          )}
          {type === "annual" && report.assign && <FocusAssign items={report.assign} />}
          {(type === "narrative" || type === "annual") && saved && <p className="notice no-print">{saved}</p>}
          {isNarr && type !== "donor" && <p className="notice no-print">This is a first draft written from the portal's data. Read it, correct it and add what only people can write (challenges, lessons learned) before you download it. Empty boxes are left out.</p>}

          <article className="print-area report rp-sheet">
            <header className="rp-cover">
              <img className="report-logo" src={LOGO_SRC} alt={ORG_NAME} />
              <div>
                <span className="rp-eyebrow">{ORG_NAME} · {t.label}</span>
                <h2>{report.title}</h2>
                <p className="rp-meta">Generated {report.at.toLocaleString()} by {profile.full_name}</p>
              </div>
            </header>
            <dl className="rp-filterline">{report.filters.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            <div className="kpi-row rp-kpis">{report.kpis.map((k) => <div className="kpi" key={k.label}><strong>{k.value}</strong><span>{k.label}</span></div>)}</div>
            {isNarr
              ? <NarrativeBody sections={sections} setSections={setSections} />
              : report.tables.map((tb) => <section className="rp-section" key={tb.name}><ReportTable t={tb} /></section>)}
            {report.note && <p className="report-note rp-note"><small>{report.note}</small></p>}
            {sign && <ReportSignOff profile={profile} reportKey={reportKey} hash={hash} signs={signs} info={{ title: report.title, filters: { type, ...f, projectId: t.needsProgramme || t.orgWide ? "" : f.projectId, programmeId: programmeId || "" } }} onChanged={reloadSigns} />}
          </article>
        </>
      )}
    </section>
  );
}
