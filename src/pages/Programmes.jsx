import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";

// Add, rename, reorder and remove programmes (IT and the executive director; the database enforces the same rule).
// The order here is the order the Secretariat update lists them in.
// Programme managers are listed first when choosing a programme lead, then everyone else.
function leadOptions(people) {
  const opt = (u) => <option key={u.id} value={u.id}>{u.full_name || "(no name)"}</option>;
  const pms = people.filter((u) => (u.roles || []).includes("programme_manager"));
  if (pms.length === 0) return people.map(opt);
  return (
    <>
      <optgroup label="Programme managers">{pms.map(opt)}</optgroup>
      <optgroup label="Other staff">{people.filter((u) => !pms.includes(u)).map(opt)}</optgroup>
    </>
  );
}

function ProgrammeTable({ programmes, projects, people, members, teamOk, userId, canManage, onChanged }) {
  const [name, setName] = useState("");
  const [edit, setEdit] = useState(null); // { id, name, goal, lead_id }
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [teamOf, setTeamOf] = useState(null); // programme id whose team is open
  const count = (id) => projects.filter((p) => p.programme_id === id).length;
  const fail = (error) => setMsg({ type: "error", text: /duplicate|unique/i.test(error.message) ? "A programme with that name already exists." : error.message });

  async function add() {
    const n = name.trim();
    if (!n) return;
    setBusy(true); setMsg(null);
    const next = Math.max(0, ...programmes.map((x) => x.sort_order || 0)) + 1;
    const { error } = await supabase.from("programmes").insert({ name: n, sort_order: next });
    setBusy(false);
    if (error) return fail(error);
    setName(""); setMsg({ type: "ok", text: "Programme added" }); onChanged();
  }
  async function save() {
    const n = edit.name.trim();
    if (!n) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from("programmes").update({ name: n, goal: edit.goal.trim() || null, lead_id: edit.lead_id || null }).eq("id", edit.id);
    setBusy(false);
    if (error) return fail(error);
    setEdit(null); setMsg({ type: "ok", text: "Programme updated" }); onChanged();
  }
  async function move(i, dir) {
    const j = i + dir;
    if (j < 0 || j >= programmes.length) return;
    const list = programmes.slice();
    [list[i], list[j]] = [list[j], list[i]];
    setBusy(true); setMsg(null);
    const res = await Promise.all(list.map((x, k) => (x.sort_order === k + 1 ? null : supabase.from("programmes").update({ sort_order: k + 1 }).eq("id", x.id))));
    setBusy(false);
    const bad = res.find((r) => r && r.error);
    if (bad) return fail(bad.error);
    onChanged();
  }
  async function remove(x) {
    const n = count(x.id);
    if (!window.confirm(`Delete the programme "${x.name}"?${n ? ` Its ${n} project${n === 1 ? "" : "s"} will have no programme until you assign another.` : ""}`)) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from("programmes").delete().eq("id", x.id);
    setBusy(false);
    if (error) return fail(error);
    setMsg({ type: "ok", text: "Programme deleted" }); onChanged();
  }

  const teamOf_ = (id) => members.filter((m) => m.programme_id === id);
  // IT and the executive director, the lead, and managers on the team may change a programme's team.
  const canTeam = (x) => canManage || x.lead_id === userId || teamOf_(x.id).some((m) => m.user_id === userId && m.role === "manager");
  const [newPerson, setNewPerson] = useState("");
  const [newRole, setNewRole] = useState("officer");
  async function addMember(x) {
    if (!newPerson) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from("programme_members").insert({ programme_id: x.id, user_id: newPerson, role: newRole });
    setBusy(false);
    if (error) return fail(error);
    setNewPerson(""); setMsg({ type: "ok", text: "Added to the programme team" }); onChanged();
  }
  async function setMemberRole(m, role) {
    setBusy(true); setMsg(null);
    const { error } = await supabase.from("programme_members").update({ role }).eq("id", m.id);
    setBusy(false);
    if (error) return fail(error);
    onChanged();
  }
  async function removeMember(m) {
    const who = people.find((u) => u.id === m.user_id)?.full_name || "this person";
    if (!window.confirm(`Remove ${who} from the programme team? They will no longer see this programme's projects unless they are on a project team.`)) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from("programme_members").delete().eq("id", m.id);
    setBusy(false);
    if (error) return fail(error);
    setMsg({ type: "ok", text: "Removed from the programme team" }); onChanged();
  }

  return (
    <div className="card">
      <h2>Programmes</h2>
      <p className="muted"><small>A programme groups related projects under one goal. Assign a project to a programme when you add or edit it. The Secretariat update lists programmes in this order.</small></p>
      {msg && <p className={msg.type === "ok" ? "notice" : "error"}>{msg.text}</p>}
      <table>
        <thead><tr><th></th><th>Programme</th><th>Lead</th><th>Team</th><th>Projects</th><th></th></tr></thead>
        <tbody>
          {programmes.map((x, i) => (
            <tr key={x.id}>
              <td>
                {canManage && <><button className="ghost" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${x.name} up`}>▲</button>{" "}
                <button className="ghost" disabled={busy || i === programmes.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${x.name} down`}>▼</button></>}
              </td>
              <td>{x.name}{x.goal && <><br /><small className="muted">{x.goal}</small></>}</td>
              <td>{people.find((u) => u.id === x.lead_id)?.full_name || ""}</td>
              <td>{teamOk ? <button className="ghost" onClick={() => setTeamOf(teamOf === x.id ? null : x.id)}>{teamOf_(x.id).length} {teamOf_(x.id).length === 1 ? "member" : "members"}</button> : ""}</td>
              <td>{count(x.id)}</td>
              <td className="row">
                {canManage && <><button className="ghost" disabled={busy} onClick={() => setEdit({ id: x.id, name: x.name, goal: x.goal || "", lead_id: x.lead_id || "" })}>Edit</button>
                <button className="danger" disabled={busy} onClick={() => remove(x)}>Delete</button></>}
              </td>
            </tr>
          ))}
          {programmes.length === 0 && <tr><td colSpan={6} className="empty">No programmes yet.</td></tr>}
        </tbody>
      </table>
      {teamOk && teamOf && (() => {
        const x = programmes.find((g) => g.id === teamOf);
        if (!x) return null;
        const list = teamOf_(x.id);
        const editable = canTeam(x);
        const free = people.filter((u) => u.id !== x.lead_id && !list.some((m) => m.user_id === u.id));
        return (
          <div className="card" style={{ marginTop: "1rem" }}>
            <h3>Team: {x.name}</h3>
            <p className="muted"><small><strong>Manager</strong> has the lead's rights: sees every project in the programme and edits its outcomes and indicators. <strong>Officer</strong> sees every project in the programme but cannot edit programme results.</small></p>
            <table>
              <thead><tr><th>Name</th><th>Role</th><th></th></tr></thead>
              <tbody>
                {x.lead_id && <tr><td>{people.find((u) => u.id === x.lead_id)?.full_name || ""}</td><td><span className="tag">Lead</span></td><td></td></tr>}
                {list.map((m) => (
                  <tr key={m.id}>
                    <td>{people.find((u) => u.id === m.user_id)?.full_name || "(unknown)"}</td>
                    <td>{editable
                      ? <select value={m.role} disabled={busy} onChange={(e) => setMemberRole(m, e.target.value)} aria-label="Role on the programme team"><option value="manager">Manager</option><option value="officer">Officer</option></select>
                      : <span className="tag">{m.role === "manager" ? "Manager" : "Officer"}</span>}</td>
                    <td>{editable && <button className="danger" disabled={busy} onClick={() => removeMember(m)}>Remove</button>}</td>
                  </tr>
                ))}
                {!x.lead_id && list.length === 0 && <tr><td colSpan={3} className="empty">No team yet.</td></tr>}
              </tbody>
            </table>
            {editable && (
              <div className="row" style={{ marginTop: "1rem" }}>
                <select value={newPerson} onChange={(e) => setNewPerson(e.target.value)} aria-label="Person to add">
                  <option value="">Add a person…</option>
                  {leadOptions(free)}
                </select>
                <select value={newRole} onChange={(e) => setNewRole(e.target.value)} aria-label="Role for the new member"><option value="officer">Officer</option><option value="manager">Manager</option></select>
                <button onClick={() => addMember(x)} disabled={busy || !newPerson}>Add to team</button>
              </div>
            )}
          </div>
        );
      })()}
      {canManage && edit && (
        <div className="grid" style={{ marginTop: "1rem" }}>
          <label>Name *<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <label>Programme lead <small>(sees every project in this programme, with the same access as a project team member)</small>
            <select value={edit.lead_id} onChange={(e) => setEdit({ ...edit, lead_id: e.target.value })}>
              <option value="">Not assigned</option>
              {leadOptions(people)}
            </select>
          </label>
          <label className="wide">Goal (one or two lines)<textarea rows={2} value={edit.goal} onChange={(e) => setEdit({ ...edit, goal: e.target.value })} /></label>
          <div className="row wide">
            <button onClick={save} disabled={busy || !edit.name.trim()}>Save programme</button>
            <button className="ghost" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}
      {canManage && <div className="row" style={{ marginTop: "1rem" }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New programme name" aria-label="New programme name" onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
        <button onClick={add} disabled={busy || !name.trim()}>Add programme</button>
      </div>}
    </div>
  );
}

// Programmes: their own page, above Projects in the M&E menu. IT and the executive director manage them; others can read the list.
export default function Programmes({ canManage, go, userId }) {
  const [d, setD] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    (async () => {
      const [pg, p, pe, tm] = await Promise.all([
        supabase.from("programmes").select("*").order("sort_order").order("name"),
        supabase.from("projects").select("id, code, name, programme_id").order("code"),
        supabase.from("profiles").select("id, full_name, roles").order("full_name"),
        supabase.from("programme_members").select("*"),
      ]);
      setD({ ok: !pg.error, programmes: pg.data || [], projects: p.data || [], people: pe.data || [], members: tm.data || [], teamOk: !tm.error });
    })();
  }, [tick]);

  if (!d) return <p className="loading">Loading programmes…</p>;

  return (
    <section>
      <h1>Programmes</h1>
      {!d.ok ? (
        <p className="error" role="alert">Programmes are not set up yet. Run supabase/schema_v47.sql in the Supabase SQL editor, then reload this page.</p>
      ) : (
        <>
          <ProgrammeTable programmes={d.programmes} projects={d.projects} people={d.people} members={d.members} teamOk={d.teamOk} userId={userId} canManage={canManage} onChanged={() => setTick((t) => t + 1)} />
          {!d.teamOk && canManage && <p className="notice">To add managers and officers to a programme, run <code>supabase/schema_v56.sql</code> in the Supabase SQL editor, then reload this page.</p>}
          <p className="muted"><small>To put a project under a programme, open it on the <a href="#/projects" onClick={(e) => { e.preventDefault(); go("projects"); }}>Projects</a> page and choose the programme.</small></p>
        </>
      )}
    </section>
  );
}
