import { useProject, NO_PROGRAMME } from "../lib/projectContext.jsx";
import AccessRequest from "./AccessRequest.jsx";

// Pages that follow the project chosen here. The others (attendance, leave, admin...) are not about one project.
export const PROJECT_PAGES = ["dashboard", "projects", "workplan", "risks", "frameworks", "indicators", "forms", "register", "complaints", "data", "approvals", "reports", "requisitions", "calendar", "finance", "audit"];
// Pages that have nothing to show until a project is chosen.
export const NEEDS_PROJECT = ["indicators", "register", "frameworks", "workplan"];
export const NEEDS_WHAT = { indicators: "indicators", register: "beneficiaries and cases", frameworks: "results framework", workplan: "workplan" };

export default function ProjectBar({ page }) {
  const { projects, scopeProjects, programmes, programmeId, programme, setProgrammeId, projectId, setProjectId, loading, error } = useProject();
  const aware = PROJECT_PAGES.includes(page);
  // With a programme chosen, Frameworks shows the programme's own results, so it does not need a project.
  const progScoped = page === "frameworks" && !!programme && programme.id !== NO_PROGRAMME;
  const needs = NEEDS_PROJECT.includes(page) && !progScoped;
  return (
    <div className={"project-bar" + (needs && !projectId ? " attention" : "")}>
      {programmes.length > 0 && (
        <label>
          <span>Programme</span>
          <select value={programmeId} onChange={(e) => setProgrammeId(e.target.value)} disabled={loading}>
            <option value="">All programmes</option>
            {programmes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            {projects.some((p) => !p.programme_id) && <option value={NO_PROGRAMME}>No programme</option>}
          </select>
        </label>
      )}
      <label>
        <span>Project</span>
        <select value={projectId} onChange={(e) => setProjectId(e.target.value)} disabled={loading}>
          <option value="">{needs ? "Select a project…" : programme ? `All projects in ${programme.name}` : "All projects"}</option>
          {scopeProjects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
        </select>
      </label>
      {error && <small className="error" role="alert">Projects could not be loaded: {error}. Run the latest SQL steps (schema_v38 to schema_v40) and tell IT if this stays.</small>}
      {!error && !loading && projects.length === 0 && <small className="error" role="alert">No projects are assigned to you yet. Ask IT or the project manager to add you, or send a request below.</small>}
      {!aware && <small>This page is not filtered by project.</small>}
      {!error && !loading && projects.length === 0 && <AccessRequest />}
      {aware && needs && !projectId && <small>Choose a project to see its {NEEDS_WHAT[page]}.</small>}
      {aware && progScoped && !projectId && <small>Showing the results of {programme.name}. Choose a project to see its own.</small>}
    </div>
  );
}

// Shown in place of a page's content while a project is still required.
export function ChoosePrompt({ what }) {
  const { projects, scopeProjects, setProjectId, loading, error } = useProject();
  return (
    <div className="card choose-project">
      <h2>Select a project</h2>
      <p className="muted">Pick a project to see its {what}.</p>
      {error && <p className="error" role="alert">Projects could not be loaded: {error}</p>}
      {!error && !loading && projects.length === 0 && <p className="muted">There are no projects you can see yet. Ask IT or the project manager to assign you to one.</p>}
      {!error && !loading && projects.length === 0 && <AccessRequest />}
      <div className="choose-list">
        {scopeProjects.map((p) => <button key={p.id} className="ghost" onClick={() => setProjectId(p.id)}>{p.code} · {p.name}</button>)}
      </div>
    </div>
  );
}
