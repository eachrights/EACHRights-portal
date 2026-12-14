import { useEffect, useState } from "react";
import { useProject } from "../lib/projectContext.jsx";
import { supabase } from "../supabaseClient";
import { removeRow } from "../lib/crud";
import { currentValue, percent } from "../lib/indicators";
import ProjectImport from "./ProjectImport";
import ProjectPlan from "./ProjectPlan";
import ProjectBackupImport from "./ProjectBackupImport";
import ProjectTeam from "../components/ProjectTeam.jsx";
import CurrencySelect from "../components/CurrencySelect.jsx";
import AccessInbox from "../components/AccessInbox.jsx";
import { downloadBackup, downloadProjectWorkbook } from "../lib/projectBundle";

const money = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });

const STATUS = { planning: "Planning", active: "Active", on_hold: "On hold", closed: "Closed" };
const FREQ = { "": "Not set", monthly: "Monthly", quarterly: "Quarterly", biannual: "Every 6 months", annual: "Annual" };
const TEXT = ["code", "name", "donor", "grant_number", "summary", "currency", "country", "region", "sites", "theme", "target_group", "partners"];
const EMPTY = { code: "", name: "", donor: "", grant_number: "", start_date: "", end_date: "", status: "active", programme_id: "", manager_id: "", assistant_id: "", summary: "",
  budget: "", currency: "USD", country: "Kenya", region: "", sites: "", theme: "", target_group: "", partners: "", reporting_frequency: "", next_report_due: "" };

function ProjectForm({ initial, people, members = [], donors = [], programmes = null, onSave, onCancel, busy }) {
  const [team, setTeam] = useState(members);
  const toggle = (id) => setTeam((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  const [f, setF] = useState({ ...EMPTY, ...Object.fromEntries(Object.entries(initial || {}).filter(([k]) => k in EMPTY).map(([k, v]) => [k, v ?? ""])) });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const badDates = f.start_date && f.end_date && f.end_date < f.start_date;
  return (
    <div className="card">
      <div className="grid">
        <label>Code *<input value={f.code} onChange={set("code")} placeholder="e.g. EACH-01" /></label>
        <label>Project title *<input value={f.name} onChange={set("name")} /></label>
        <label>Donor or funder<input value={f.donor} onChange={set("donor")} list="donor-names" /></label>
        <datalist id="donor-names">{donors.map((x) => <option key={x.id} value={x.name} />)}</datalist>
        <label>Grant or award number<input value={f.grant_number} onChange={set("grant_number")} /></label>
        <label>Donor currency <small>(the currency the donor's budget is in)</small>
          <CurrencySelect value={f.currency} onChange={(v) => setF({ ...f, currency: v })} aria-label="Donor currency" />
          {initial?.currency && f.currency && f.currency !== initial.currency && <small className="error">Changing the currency changes how this project's existing requisitions and budget are counted.</small>}
        </label>
        <label>Start date<input type="date" value={f.start_date} onChange={set("start_date")} /></label>
        <label>End date<input type="date" value={f.end_date} onChange={set("end_date")} /></label>
        <label>Status
          <select value={f.status} onChange={set("status")}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </label>
        {programmes && (
          <label>Programme
            <select value={f.programme_id} onChange={set("programme_id")}>
              <option value="">Not assigned</option>
              {programmes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        <label>Assigned to (project manager)
          <select value={f.manager_id} onChange={set("manager_id")}>
            <option value="">Not assigned</option>
            {people.map((x) => <option key={x.id} value={x.id}>{x.full_name || "(no name)"}</option>)}
          </select>
        </label>
        <label>Assistant
          <select value={f.assistant_id} onChange={set("assistant_id")}>
            <option value="">No assistant</option>
            {people.filter((x) => x.id !== f.manager_id).map((x) => <option key={x.id} value={x.id}>{x.full_name || "(no name)"}</option>)}
          </select>
        </label>
        <fieldset className="wide" style={{ border: "1px solid var(--line, #ddd)", borderRadius: 6, padding: ".5rem .75rem" }}>
          <legend>Project team (only these people, the manager and the assistant can see this project)</legend>
          <div className="row" style={{ flexWrap: "wrap", gap: ".25rem 1rem" }}>
            {people.map((x) => {
              const fixed = x.id === f.manager_id || x.id === f.assistant_id;
              return (
                <label key={x.id} style={{ display: "inline-flex", gap: ".35rem", alignItems: "center" }}>
                  <input type="checkbox" checked={fixed || team.includes(x.id)} disabled={fixed} onChange={() => toggle(x.id)} />
                  {x.full_name || "(no name)"}{fixed && <small> (manager or assistant)</small>}
                </label>
              );
            })}
          </div>
          <small>IT and the executive director can always see every project for oversight, and the lead of the project's programme can see it too.</small>
        </fieldset>
        <label className="wide">Summary (two or three lines on what the project does)
          <textarea rows={3} value={f.summary} onChange={set("summary")} />
        </label>
      </div>
      {badDates && <p className="error">The end date is before the start date.</p>}
      <details style={{ margin: "1rem 0" }}>
        <summary><strong>More details</strong> <small>budget, location, theme, partners, reporting</small></summary>
        <div className="grid" style={{ marginTop: ".75rem" }}>
          <label>Budget<input type="number" min="0" value={f.budget} onChange={set("budget")} /></label>
          <label>Country<input value={f.country} onChange={set("country")} /></label>
          <label>County or region<input value={f.region} onChange={set("region")} /></label>
          <label className="wide">Sites or locations<input value={f.sites} onChange={set("sites")} placeholder="Separate with commas" /></label>
          <label>Theme or sector<input value={f.theme} onChange={set("theme")} /></label>
          <label>Target group<input value={f.target_group} onChange={set("target_group")} /></label>
          <label className="wide">Implementing partners<input value={f.partners} onChange={set("partners")} placeholder="Separate with commas" /></label>
          <label>Reporting frequency
            <select value={f.reporting_frequency} onChange={set("reporting_frequency")}>{Object.entries(FREQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          <label>Next report due<input type="date" value={f.next_report_due} onChange={set("next_report_due")} /></label>
        </div>
      </details>
      <div className="row">
        <button onClick={() => onSave(f, team)} disabled={busy || badDates || !f.code.trim() || !f.name.trim()}>Save project</button>
        <button className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

export default function Projects({ canSeeCosts, canCreate, canDelete, canImport, go, userId, seesAll }) {
  const { projectId, setProjectId } = useProject();
  const [importing, setImporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [exporting, setExporting] = useState("");
  const [d, setD] = useState(null);
  const [sel, setSel] = useState("");
  useEffect(() => { if (projectId) setSel(projectId); }, [projectId]);
  const [form, setForm] = useState(null); // null | "new" | "edit"
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [memberRows, setMemberRows] = useState([]);
  useEffect(() => { supabase.from("project_members").select("project_id, user_id").then(({ data }) => setMemberRows(data || [])); }, [tick]);

  async function saveProject(f, team = []) {
    setBusy(true); setNote(null);
    const payload = {
      ...Object.fromEntries(TEXT.map((k) => [k, f[k].trim() || null])),
      code: f.code.trim(), name: f.name.trim(), currency: f.currency.trim() || "USD",
      start_date: f.start_date || null, end_date: f.end_date || null, next_report_due: f.next_report_due || null,
      status: f.status, manager_id: f.manager_id || null, assistant_id: f.assistant_id || null, reporting_frequency: f.reporting_frequency || null,
      budget: f.budget === "" ? null : Number(f.budget),
      donor_id: (d?.donors || []).find((x) => x.name.toLowerCase() === f.donor.trim().toLowerCase())?.id || null,
      // Only sent once schema_v47.sql has been run, so saving a project keeps working before that.
      ...(d?.programmesOk ? { programme_id: f.programme_id || null } : {}),
    };
    const q = form === "edit"
      ? supabase.from("projects").update(payload).eq("id", sel).select().single()
      : supabase.from("projects").insert(payload).select().single();
    const { data, error } = await q;
    if (error) {
      setBusy(false);
      return setNote({ type: "error", text: /duplicate/i.test(error.message) ? "A project with that code already exists." : error.message });
    }
    // Assign the chosen people. The manager, assistant and creator are added by the database, so they are left alone here.
    const auto = new Set([data.manager_id, data.assistant_id, data.created_by].filter(Boolean));
    const { data: now } = await supabase.from("project_members").select("user_id").eq("project_id", data.id);
    const have = new Set((now || []).map((m) => m.user_id));
    const want = new Set(team.filter((u) => !auto.has(u)));
    const add = [...want].filter((u) => !have.has(u)).map((u) => ({ project_id: data.id, user_id: u }));
    const drop = [...have].filter((u) => !want.has(u) && !auto.has(u));
    let teamErr = null;
    if (add.length) { const r = await supabase.from("project_members").insert(add); teamErr = r.error; }
    if (drop.length && !teamErr) { const r = await supabase.from("project_members").delete().eq("project_id", data.id).in("user_id", drop); teamErr = r.error; }
    setBusy(false);
    if (teamErr) setNote({ type: "error", text: "The project was saved but the team could not be updated: " + teamErr.message });
    else setNote({ type: "ok", text: form === "edit" ? "Project updated" : "Project added" });
    setMemberRows((rows) => [...rows.filter((m) => m.project_id !== data.id), ...[...want, ...auto].map((u) => ({ project_id: data.id, user_id: u }))]);
    setSel(data.id); setForm(null); setTick((t) => t + 1);
  }

  async function runExport(kind, id) {
    setExporting(kind); setNote(null);
    try {
      const code = kind === "excel" ? await downloadProjectWorkbook(id, { includeCosts: canSeeCosts }) : await downloadBackup(id);
      setNote({ type: "ok", text: kind === "excel" ? `Exported all data for ${code} to Excel.` : `Backup of ${code} downloaded. Use Import backup to restore it.` });
    } catch (err) { setNote({ type: "error", text: "Could not export: " + err.message }); }
    setExporting("");
  }

  async function deleteProject(pr) {
    const typed = window.prompt(`Deleting ${pr.code} also removes its framework, indicators and indicator data, workplan, budget lines and milestones. This cannot be undone.\n\nTo keep the records, set the status to Closed instead.\n\nType the project code (${pr.code}) to confirm.`);
    if (typed === null) return;
    if (typed.trim() !== pr.code) return setNote({ type: "error", text: "The code didn't match, so nothing was deleted." });
    setBusy(true);
    const err = await removeRow("projects", pr.id);
    setBusy(false);
    if (err) return setNote({ type: "error", text: err });
    setNote({ type: "ok", text: `Project ${pr.code} deleted` });
    setSel(""); setForm(null); setTick((t) => t + 1);
  }

  useEffect(() => {
    (async () => {
      const [p, i, v, n, t, e, a, pe, dn, pg] = await Promise.all([
        supabase.from("projects").select("*").order("code"),
        supabase.from("indicators").select("*"),
        supabase.from("indicator_values").select("*").eq("status", "approved").order("period"),
        supabase.from("framework_nodes").select("*").order("code"),
        canSeeCosts ? supabase.from("travel_requests").select("project_id, est_cost").eq("status", "approved") : { data: [] },
        canSeeCosts ? supabase.from("expense_claims").select("project_id, amount").eq("status", "approved") : { data: [] },
        canSeeCosts ? supabase.from("attendance").select("project_id, clock_in, clock_out").not("clock_out", "is", null) : { data: [] },
        supabase.from("profiles").select("id, full_name, roles").order("full_name"),
        supabase.from("donors").select("id, name").order("name"),
        supabase.from("programmes").select("*").order("sort_order").order("name"),
      ]);
      const cur = {};
      (i.data || []).forEach((x) => { cur[x.id] = currentValue(x, v.data || []); });
      setD({ programmes: pg.data || [], programmesOk: !pg.error, donors: dn.data || [], people: pe.data || [], projects: p.data || [], inds: i.data || [], cur, nodes: n.data || [], t: t.data || [], e: e.data || [], a: a.data || [] });
    })();
  }, [canSeeCosts, tick]);

  if (!d) return <p className="loading">Loading projects…</p>;

  const stats = (pid) => {
    const inds = d.inds.filter((x) => x.project_id === pid);
    // every indicator counts; one with no target or no approved data yet counts as 0%
    const pcts = inds.map((x) => (x.target && d.cur[x.id] != null ? Math.min(100, (d.cur[x.id] / x.target) * 100) : 0));
    const anyScored = inds.some((x) => x.target && d.cur[x.id] != null);
    return {
      inds,
      nodes: d.nodes.filter((x) => x.project_id === pid),
      achievement: anyScored ? Math.round(pcts.reduce((s, x) => s + x, 0) / pcts.length) : null,
    };
  };
  const programmeName = (p) => d.programmes.find((x) => x.id === p?.programme_id)?.name || "";
  const project = d.projects.find((p) => p.id === sel);
  const s = project && stats(project.id);
  const sum = (list, f) => list.filter((r) => r.project_id === sel).reduce((x, r) => x + f(r), 0);

  return (
    <section>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Projects</h1>
        <div className="row">
          {canImport && !importing && !restoring && !form && <button className="ghost" onClick={() => { setImporting(true); setNote(null); }}>Import from donor workbook</button>}
          {canImport && !importing && !restoring && !form && <button className="ghost" onClick={() => { setRestoring(true); setNote(null); }}>Import backup</button>}
          {canCreate && !form && !importing && !restoring && <button onClick={() => { setForm("new"); setNote(null); }}>New project</button>}
        </div>
      </div>
      {seesAll && <AccessInbox projects={d.projects} people={d.people} onChanged={() => setTick((t) => t + 1)} />}
      {importing && (
        <ProjectImport canCreate={canCreate} projects={d.projects} onCancel={() => setImporting(false)}
          onDone={(id, c) => { setImporting(false); setSel(id); setTick((t) => t + 1); setNote({ type: "ok", text: `Imported ${c.workplan} workplan items, ${c.budget} budget lines and ${c.milestones} milestones.` }); }} />
      )}
      {restoring && (
        <ProjectBackupImport canCreate={canCreate} projects={d.projects} onCancel={() => setRestoring(false)}
          onDone={(id, c) => { setRestoring(false); setSel(id); setTick((t) => t + 1); setNote({ type: "ok", text: `Imported ${c.nodes} framework items, ${c.indicators} indicators (${c.values} values), ${c.workplan} workplan items, ${c.budget} budget lines and ${c.milestones} milestones.` }); }} />
      )}
      {note && <p className={note.type === "ok" ? "notice" : "error"}>{note.text}</p>}
      {form === "new" && <ProjectForm people={d.people} donors={d.donors} programmes={d.programmesOk ? d.programmes : null} onSave={saveProject} onCancel={() => setForm(null)} busy={busy} />}
      {d.projects.length === 0 && !form && <p className="empty">{canCreate ? "No projects yet. Click New project to add the first one." : "No projects yet. Ask the executive director to add one."}</p>}
      {d.projects.length > 0 && (
        <table className="list-table">
          <thead><tr><th>Code</th><th>Name</th><th>Programme</th><th>Donor</th><th>Status</th><th>Framework items</th><th>Indicators</th><th>Achievement</th></tr></thead>
          <tbody>
            {d.projects.map((p) => {
              const st = stats(p.id);
              return (
                <tr key={p.id} className={"click" + (sel === p.id ? " sel" : "")} onClick={() => { setSel(p.id); setProjectId(p.id); setForm(null); }}>
                  <td><strong>{p.code}</strong></td><td>{p.name}</td><td>{programmeName(p)}</td><td>{p.donor}</td><td><span className={"tag " + (p.status === "active" ? "ok" : p.status === "on_hold" ? "warn" : p.status === "closed" ? "closed" : "")}>{STATUS[p.status] || p.status}</span></td>
                  <td>{st.nodes.length}</td><td>{st.inds.length}</td>
                  <td>{st.achievement == null ? <small className="muted">No data</small> : <><b>{st.achievement}%</b><div className="bar mini"><div style={{ width: Math.min(100, st.achievement) + "%" }} /></div></>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {project && (
        <div className="card detail">
          <h2>{project.code}: {project.name}</h2>
          {canCreate && form !== "edit" && <p className="row"><button className="ghost" onClick={() => { setForm("edit"); setNote(null); }}>Edit details</button>{canDelete && <button className="danger" disabled={busy} onClick={() => deleteProject(project)}>Delete project</button>}</p>}
          {form === "edit" && <ProjectForm initial={project} members={memberRows.filter((m) => m.project_id === project.id).map((m) => m.user_id)} people={d.people} donors={d.donors} programmes={d.programmesOk ? d.programmes : null} onSave={saveProject} onCancel={() => setForm(null)} busy={busy} />}
          {project.summary && <p>{project.summary}</p>}
          <dl className="facts">
            {[
              ["Donor", [project.donor, project.grant_number && `grant ${project.grant_number}`].filter(Boolean).join(", ")],
              ["Programme", programmeName(project)],
              ["Status", STATUS[project.status]],
              ["Manager", d.people.find((x) => x.id === project.manager_id)?.full_name],
              ["Assistant", d.people.find((x) => x.id === project.assistant_id)?.full_name],
              ["Dates", project.start_date ? `${project.start_date} to ${project.end_date || "open"}` : ""],
              ["Budget", project.budget != null ? `${project.currency} ${money(project.budget)}` : ""],
              ["Location", [project.sites, project.region, project.country].filter(Boolean).join(" · ")],
              ["Theme", project.theme],
              ["Target group", project.target_group],
              ["Partners", project.partners],
              ["Reporting", [FREQ[project.reporting_frequency || ""] !== "Not set" && FREQ[project.reporting_frequency || ""], project.next_report_due && `next due ${project.next_report_due}`].filter(Boolean).join(", ")],
            ].filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          <ProjectTeam project={project} people={d.people} members={memberRows.filter((m) => m.project_id === project.id).map((m) => m.user_id)}
            canManage={!!seesAll || project.manager_id === userId || project.created_by === userId} onChanged={() => setTick((t) => t + 1)} />

          <ProjectPlan project={project} canSeeCosts={canSeeCosts} canEdit={canImport} version={tick} onChanged={() => setTick((t) => t + 1)} />

          <div className="bundle-box">
            <h3>Export this project</h3>
            <p><small>Everything for {project.code} in one file: details, framework, indicators with reference sheets and values, milestones, workplan and budget{canSeeCosts ? ", plus travel, expenses and staff time" : ""}.</small></p>
            <div className="row">
              <button className="ghost" disabled={!!exporting} onClick={() => runExport("excel", project.id)}>{exporting === "excel" ? "Preparing…" : "Export all data (Excel)"}</button>
              <button className="ghost" disabled={!!exporting} onClick={() => runExport("backup", project.id)}>{exporting === "backup" ? "Preparing…" : "Export backup (.json)"}</button>
            </div>
          </div>

          <p className="row">
            <button className="ghost" onClick={() => go("workplan", project.id)}>Open workplan</button>
            <button className="ghost" onClick={() => go("frameworks", project.id)}>Open framework</button>
            <button className="ghost" onClick={() => go("indicators")}>Enter indicator data</button>
          </p>
          <h3>Framework</h3>
          {s.nodes.length === 0 ? <p><small>No framework yet. Add one under M&E, Frameworks.</small></p> : (
            <ul className="plain">
              {s.nodes.filter((x) => x.level === "impact").map((g) => <li key={g.id}><span className="lvl impact">Impact</span> <strong>{g.code}</strong> {g.title}</li>)}
              {s.nodes.filter((x) => x.level === "outcome").map((o) => <li key={o.id}><span className="lvl outcome">Outcome</span> <strong>{o.code}</strong> {o.title}</li>)}
              <li><small>{s.nodes.filter((x) => x.level === "output").length} outputs, {s.nodes.filter((x) => x.level === "activity").length} activities</small></li>
            </ul>
          )}

          <h3>Indicators</h3>
          {s.inds.length === 0 && <p><small>No indicators defined.</small></p>}
          {s.inds.map((ind) => {
            const cur = d.cur[ind.id];
            const pct = percent(ind, cur);
            return (
              <div className="ind" key={ind.id}>
                <div>{ind.name} <small>{cur ?? "no approved data"} of {ind.target} {ind.unit}</small></div>
                <div className="bar"><div style={{ width: pct + "%" }} /></div>
              </div>
            );
          })}

          {canSeeCosts && (
            <>
              <h3>Staff time and costs</h3>
              <p>
                <strong>{sum(d.a, (r) => (new Date(r.clock_out) - new Date(r.clock_in)) / 36e5).toFixed(1)}</strong> staff hours ·{" "}
                <strong>{money(sum(d.t, (r) => Number(r.est_cost || 0)))}</strong> approved travel ·{" "}
                <strong>{money(sum(d.e, (r) => Number(r.amount || 0)))}</strong> approved expenses
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
