import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { currentValue } from "../lib/indicators";
import { explain } from "../lib/crud";
import { downloadLogframe, downloadReferenceSheets, structureFromTree } from "../lib/frameworkFiles";
import FrameworkStart from "../components/FrameworkStart.jsx";
import FrameworkVersions from "../components/FrameworkVersions.jsx";
import IndicatorSheet from "../components/IndicatorSheet.jsx";
import LibraryPicker from "../components/LibraryPicker.jsx";
import IndicatorMatrixImport from "../components/IndicatorMatrixImport.jsx";
import ResultsHierarchy from "../components/ResultsHierarchy.jsx";
import MilestonesTab from "../components/MilestonesTab.jsx";
import PeriodTargets from "../components/PeriodTargets.jsx";
import ProgrammeResults from "../components/ProgrammeResults.jsx";

import { useProject, NO_PROGRAMME } from "../lib/projectContext.jsx";
export default function Frameworks({ canEdit, canSignoff, myId, initialProjectId }) {
  const [projects, setProjects] = useState([]);
  const { projectId, project: ctxProject, programme, programmes, isLeadOf } = useProject();
  const [pIndicators, setPIndicators] = useState(null);   // programme indicators of this project's programme (schema_v49); null when there is none
  const [pOutcomes, setPOutcomes] = useState(null);   // outcomes of this project's programme (schema_v48); null when there is none
  const [view, setView] = useState("framework");
  const [nodes, setNodes] = useState([]);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [inds, setInds] = useState([]);
  const [cur, setCur] = useState({});
  const [sheetFor, setSheetFor] = useState(null);     // indicator whose reference sheet is open
  const [picking, setPicking] = useState(null);       // { node } while the library picker is open
  const [starting, setStarting] = useState(false);    // "blank page" chosen on an empty project
  const [matrix, setMatrix] = useState(false);
  const [version, setVersion] = useState(null);       // latest version row, for the header badge
  const [periodMonths, setPeriodMonths] = useState(6);   // donor's reporting period length, to date milestones
  const [milestones, setMilestones] = useState([]);   // all milestones of the project, grouped per indicator in the details panel

  useEffect(() => {
    supabase.from("projects").select("id, code, name, donor_id, start_date, end_date, reporting_frequency").order("code").then(({ data }) => {
      setProjects(data || []);
    });
  }, []);
  const project = projects.find((p) => p.id === projectId);

  useEffect(() => {
    const pid = ctxProject?.programme_id;
    if (!projectId || !pid) { setPOutcomes(null); return undefined; }
    let live = true;
    supabase.from("programme_outcomes").select("id, code, title").eq("programme_id", pid).order("sort_order").order("code")
      .then(({ data, error }) => { if (live) setPOutcomes(error ? null : (data || [])); });
    return () => { live = false; };
  }, [projectId, ctxProject?.programme_id]);

  useEffect(() => {
    const pid = ctxProject?.programme_id;
    if (!projectId || !pid) { setPIndicators(null); return undefined; }
    let live = true;
    supabase.from("programme_indicators").select("id, code, name, unit").eq("programme_id", pid).order("sort_order").order("code")
      .then(({ data, error }) => { if (live) setPIndicators(error ? null : (data || [])); });
    return () => { live = false; };
  }, [projectId, ctxProject?.programme_id]);

  useEffect(() => {
    setPeriodMonths(6);
    if (!project?.donor_id) return;
    supabase.from("donors").select("period_months").eq("id", project.donor_id).maybeSingle()
      .then(({ data }) => setPeriodMonths(data?.period_months || 6));
  }, [project?.donor_id]);

  async function load() {
    if (!projectId) return;
    const [n, i, v, ver, ms] = await Promise.all([
      supabase.from("framework_nodes").select("*").eq("project_id", projectId).order("code"),
      supabase.from("indicators").select("*").eq("project_id", projectId).order("code"),
      supabase.from("indicator_values").select("*").eq("status", "approved"),
      supabase.from("framework_versions").select("version_no, status").eq("project_id", projectId).order("version_no", { ascending: false }),
      supabase.from("milestones").select("*").eq("project_id", projectId).order("sort"),
    ]);
    setNodes(n.data || []);
    setInds(i.data || []);
    setVersion(ver.data || []);
    setMilestones(ms.data || []);
    const c = {};
    (i.data || []).forEach((x) => { c[x.id] = currentValue(x, v.data || []); });
    setCur(c);
  }
  useEffect(() => { load(); setError(""); setNote(""); setSheetFor(null); setPicking(null); setStarting(false); setMatrix(false); setView("framework"); }, [projectId]);

  const byParent = useMemo(() => {
    const m = {};
    nodes.forEach((n) => { (m[n.parent_id || "root"] ||= []).push(n); });
    return m;
  }, [nodes]);

  async function saveAsTemplate() {
    const name = window.prompt("Name for this template (for example the donor and grant type):", project ? `${project.code} framework` : "");
    if (!name?.trim()) return;
    const { error } = await supabase.from("framework_templates").insert({ name: name.trim(), donor_id: project?.donor_id || null, structure: structureFromTree(nodes, inds) });
    setNote(error ? "" : `Saved as template "${name.trim()}". New projects can start from it.`);
    if (error) setError(explain(error));
  }

  const existingCodes = new Set(inds.map((i) => i.code).filter(Boolean));
  const roots = byParent.root || [];
  const latest = version?.[0];
  const approved = version?.find((v) => v.status === "approved");

  const unlinked = inds.filter((i) => !i.framework_node_id);
  // A programme chosen with no project: show the programme's own results instead of asking for a project.
  if (!projectId && programme && programme.id !== NO_PROGRAMME) return <section><h1>Frameworks</h1><ProgrammeResults canEdit={canEdit} /></section>;
  return (
    <section>
      <div className="fw-head">
        <h1>Frameworks</h1>
        <p>Each project has a results chain: impact, outcome, output, activity and input. Indicators link to the result they measure.</p>
      </div>
      <div className="card row fw-bar">
        {project && <strong>{project.code}: {project.name}</strong>}
        {projectId && nodes.length > 0 && (
          <span className="status-line">
            {latest?.status === "pending" ? <span className="tag pending">Version {latest.version_no} waiting for sign-off</span>
              : approved ? <span className="tag approved">Version {approved.version_no} signed off</span>
              : <span className="tag">Not signed off</span>}
          </span>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {note && <p className="notice">{note}</p>}

      {projectId && (
        <div className="tabs fw-tabs">
          <button className={view === "framework" ? "on" : ""} onClick={() => setView("framework")}>Results</button>
          <button className={view === "milestones" ? "on" : ""} onClick={() => setView("milestones")}>Milestones{milestones.length ? ` (${milestones.length})` : ""}</button>
          <button className={view === "targets" ? "on" : ""} onClick={() => setView("targets")}>Period targets</button>
          <button className={view === "versions" ? "on" : ""} onClick={() => setView("versions")}>Versions and sign-off</button>
        </div>
      )}

      {view === "milestones" && projectId && project && (
        <MilestonesTab project={project} projectId={projectId} periodMonths={periodMonths} inds={inds} milestones={milestones} canEdit={canEdit} onChanged={load} />
      )}

      {view === "targets" && projectId && project && (
        <PeriodTargets project={project} periodMonths={periodMonths} inds={inds} canEdit={canEdit} />
      )}

      {view === "versions" && projectId && <FrameworkVersions projectId={projectId} canEdit={canEdit} canSignoff={canSignoff} myId={myId} onChanged={load} />}

      {view === "framework" && (
        <>
          {sheetFor && <IndicatorSheet key={sheetFor.id} indicator={sheetFor} canEdit={canEdit} onClose={() => setSheetFor(null)} onSaved={load} />}
          {picking && project && <LibraryPicker project={project} node={picking.node} existingCodes={existingCodes} onCancel={() => setPicking(null)} onDone={(m) => { setPicking(null); setNote(m); load(); }} />}

          {matrix && project && nodes.length > 0 && <IndicatorMatrixImport project={project} nodes={nodes} onCancel={() => setMatrix(false)} onDone={(m) => { setMatrix(false); setNote(m); load(); }} />}
          {canEdit && roots.length === 0 && projectId && !starting && project && (
            <FrameworkStart project={project} onBlank={() => setStarting(true)} onDone={(m) => { setNote(m); load(); }} />
          )}

          {nodes.length > 0 && (
            <div className="row" style={{ marginBottom: ".75rem" }}>
              <button className="ghost" onClick={() => downloadLogframe({ project, nodes, indicators: inds, versionLabel: approved ? `Version ${approved.version_no} (signed off)` : "Working draft, not signed off" })}>Download logframe (Excel)</button>
              <button className="ghost" disabled={!inds.length} onClick={async () => {
                const { data } = await supabase.from("indicator_reference_sheets").select("*").in("indicator_id", inds.map((i) => i.id));
                downloadReferenceSheets({ project, indicators: inds, sheets: Object.fromEntries((data || []).map((s) => [s.indicator_id, s])) });
              }}>Download reference sheets (Excel)</button>
              {canEdit && <button className="ghost" onClick={() => setMatrix(true)}>Import indicator matrix (Excel)</button>}
              {canEdit && <button className="ghost" onClick={saveAsTemplate}>Save as template</button>}
            </div>
          )}

          {nodes.length > 0 || starting ? (
            <ResultsHierarchy project={project} periodMonths={periodMonths} projectId={projectId} nodes={nodes} inds={inds} milestones={milestones} cur={cur} canEdit={canEdit}
              onChanged={load} setError={setError}
              programmeOutcomes={pOutcomes} programmeIndicators={pIndicators} canLinkProgramme={canEdit || isLeadOf(ctxProject?.programme_id)} programmeName={programmes.find((x) => x.id === ctxProject?.programme_id)?.name || ""}
              onAddIndicator={(n) => { setPicking({ node: n }); setSheetFor(null); }}
              onSheet={(ind) => { setSheetFor(ind); setPicking(null); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
          ) : (!canEdit && <p className="empty">No results have been set up for this project yet.</p>)}

          {unlinked.length > 0 && (
            <>
              <h3>Indicators not linked to a framework item</h3>
              <div className="tree">
                {unlinked.map((ind) => (
                  <div className="node ind-line" key={ind.id}>
                    <span className="lvl indicator">Indicator</span>
                    <span className="grow">{ind.code && <strong>{ind.code} </strong>}{ind.name}</span>
                    <button className="ghost" onClick={() => { setSheetFor(ind); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Reference sheet</button>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
