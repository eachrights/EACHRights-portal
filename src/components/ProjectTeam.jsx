import { useState } from "react";
import { supabase } from "../supabaseClient";

// The people who can see one project. The manager, assistant and creator come from the project itself and cannot be removed here.
export default function ProjectTeam({ project, people, members, canManage, onChanged }) {
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const name = (id) => people.find((x) => x.id === id)?.full_name || "(unknown)";
  const role = (id) => (id === project.manager_id ? "Manager" : id === project.assistant_id ? "Assistant" : id === project.created_by ? "Creator" : "");
  const ids = [...new Set([project.manager_id, project.assistant_id, project.created_by, ...members].filter(Boolean))];
  const available = people.filter((x) => !ids.includes(x.id));

  async function add() {
    if (!pick) return;
    setBusy(true); setNote(null);
    const { error } = await supabase.from("project_members").insert({ project_id: project.id, user_id: pick });
    setBusy(false);
    if (error) return setNote({ type: "error", text: error.message });
    setPick(""); onChanged();
  }
  async function remove(id) {
    if (!window.confirm(`Remove ${name(id)} from ${project.code}? They will no longer see this project.`)) return;
    setBusy(true); setNote(null);
    const { error } = await supabase.from("project_members").delete().eq("project_id", project.id).eq("user_id", id);
    setBusy(false);
    if (error) return setNote({ type: "error", text: error.message });
    onChanged();
  }

  return (
    <div className="card project-team">
      <h3 style={{ marginTop: 0 }}>Project team</h3>
      <p><small>Only these people, plus IT and the executive director, can see {project.code}. Every change is recorded in the audit log.</small></p>
      <table>
        <tbody>
          {ids.map((id) => (
            <tr key={id}>
              <td>{name(id)}</td>
              <td>{role(id) && <span className="tag">{role(id)}</span>}</td>
              <td>{canManage && !role(id) && <button type="button" className="ghost" disabled={busy} onClick={() => remove(id)}>Remove</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {canManage && (
        <div className="row" style={{ marginTop: ".75rem" }}>
          <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Person to add">
            <option value="">Add a person…</option>
            {available.map((x) => <option key={x.id} value={x.id}>{x.full_name || "(no name)"}</option>)}
          </select>
          <button type="button" disabled={!pick || busy} onClick={add}>Add to project</button>
        </div>
      )}
      {note && <p className={note.type === "error" ? "error" : "cal-ok"}>{note.text}</p>}
    </div>
  );
}
