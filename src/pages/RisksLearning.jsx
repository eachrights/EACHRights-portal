import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { can, rolesOf } from "../roles";
import { readAll } from "../lib/risks.js";
import RiskRegister from "../components/risk/RiskRegister.jsx";
import RiskForm from "../components/risk/RiskForm.jsx";
import RiskDetail from "../components/risk/RiskDetail.jsx";
import LearningLog from "../components/learning/LearningLog.jsx";
import LearningEntry from "../components/learning/LearningEntry.jsx";

// Risks and learning for each project: a risk register (owner, rating, mitigation, review dates) and a learning log
// (lessons learned and adaptive-management decisions). Assumptions stay on the results framework; risks link to them.
// The database decides who may see and change what (schema_v35.sql); this page only hides what a person could not use.
import { useProject } from "../lib/projectContext.jsx";
export default function RisksLearning({ profile, initialProjectId }) {
  const perms = { manage: can.manageRisks(rolesOf(profile)), decide: can.decideAdaptive(rolesOf(profile)), me: profile.id };
  const [tab, setTab] = useState("risks");
  const { projectId } = useProject();
  const [d, setD] = useState({ risks: [], learning: [], projects: [], staff: [], nodes: [], inds: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [riskForm, setRiskForm] = useState(null);   // null, or { initial }
  const [openRisk, setOpenRisk] = useState(null);   // a risk id
  const [entryForm, setEntryForm] = useState(null); // null, or { kind, initial }

  async function load() {
    const [r, l, p, s, n, i] = await Promise.all([
      readAll(() => supabase.from("risks").select("*").order("id")),
      readAll(() => supabase.from("learning_log").select("*").order("id")),
      supabase.from("projects").select("id, code, name").order("code"),
      supabase.from("profiles").select("id, full_name, role, roles, active").order("full_name"),
      readAll(() => supabase.from("framework_nodes").select("id, project_id, level, code, title, assumptions").order("id")),
      readAll(() => supabase.from("indicators").select("id, project_id, code, name").order("id")),
    ]);
    const first = r.error || l.error;
    setError(first ? (/does not exist|permission denied|schema cache/i.test(first.message) ? `${first.message}. Run supabase/schema_v35.sql in the SQL Editor.` : explain(first)) : "");
    setD({ risks: r.data, learning: l.data, projects: p.data || [], staff: s.data || [], nodes: n.data || [], inds: i.data || [] });
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  const inView = (x) => !projectId || x.project_id === projectId;
  const risks = d.risks.filter(inView);
  const learning = d.learning.filter((e) => !projectId || e.project_id === projectId || e.project_id === null);
  const nodes = d.nodes.filter(inView);
  const newRisk = (prefill = {}) => setRiskForm({ initial: { project_id: projectId, ...prefill } });
  const newEntry = (kind, initial = {}) => { setTab("learning"); setEntryForm({ kind, initial: { project_id: projectId, ...initial } }); };
  const saved = (text) => { setNote(text); setRiskForm(null); setEntryForm(null); load(); };

  return (
    <section>
      <div className="data-head">
        <div><h1>Risks and learning</h1><p className="data-sub">Watch what could go wrong, and write down what you learn and what you change because of it.</p></div>
        {perms.manage && (
          <div className="row">
            <button type="button" onClick={() => newRisk()}>Log a risk</button>
            <button type="button" className="ghost" onClick={() => newEntry("lesson")}>Record a lesson</button>
            <button type="button" className="ghost" onClick={() => newEntry("decision")}>Record a decision</button>
          </div>
        )}
      </div>
      <p className="reg-note">{perms.manage
        ? "Every risk has one owner, a rating and a review date, and the owner is reminded when a review is due. Assumptions stay on the Frameworks page: link a risk to a framework item to read the two together."
        : "You can read the risks and lessons for the projects you belong to. If you are named as a risk's owner, you can open it to record a review."}</p>
      {note && <p className="notice">{note}</p>}{error && <p className="error">{error}</p>}
      <div className="tabs">
        <button type="button" className={tab === "risks" ? "on" : ""} onClick={() => setTab("risks")}>Risk register ({risks.length})</button>
        <button type="button" className={tab === "learning" ? "on" : ""} onClick={() => setTab("learning")}>Learning log ({learning.length})</button>
      </div>
      {loading ? <p className="loading">Loading…</p> : tab === "risks" ? (
        <RiskRegister risks={risks} projects={d.projects} staff={d.staff} nodes={nodes} perms={perms} onOpen={setOpenRisk} onAdd={newRisk} />
      ) : (
        <LearningLog entries={learning} projects={d.projects} perms={perms} onOpen={(e) => setEntryForm({ kind: e.kind, initial: e })} />
      )}

      {riskForm && <RiskForm initial={riskForm.initial} projects={d.projects} staff={d.staff} nodes={d.nodes} me={profile.id} onClose={() => setRiskForm(null)} onSaved={saved} />}
      {openRisk && <RiskDetail key={openRisk} id={openRisk} projects={d.projects} staff={d.staff} nodes={d.nodes} learning={d.learning} perms={perms} onClose={() => setOpenRisk(null)} onChanged={load}
        onEdit={(r) => { setOpenRisk(null); setRiskForm({ initial: r }); }}
        onLog={(kind, r) => { setOpenRisk(null); newEntry(kind, { project_id: r.project_id, risk_id: r.id }); }}
        onOpenEntry={(e) => { setOpenRisk(null); setTab("learning"); setEntryForm({ kind: e.kind, initial: e }); }} />}
      {entryForm && <LearningEntry key={entryForm.initial?.id || "new"} kind={entryForm.kind} initial={entryForm.initial} projects={d.projects} staff={d.staff} nodes={d.nodes} indicators={d.inds} risks={d.risks} perms={perms} onClose={() => setEntryForm(null)} onSaved={saved} />}
    </section>
  );
}
