import { useState } from "react";
import { ROLES, ROLE_LABELS, CUSTOM_ROLES, ARCHIVED_ROLES, PERMISSIONS, PERMISSION_AREAS, grantedRoles, permissionsAreLive, rolesAreLive } from "../roles";
import { setRolePermission, createRole, renameRole, setRoleArchived } from "../lib/permissions";

// Permissions that IT and the executive director always keep: they open this Admin page and this table, so removing them would lock everyone out.
// The database refuses the same edits (set_role_permission in schema_v53.sql); this only explains the greyed-out boxes.
const KEPT = { it_admin: ["manageRoles", "assignRoles"], executive_director: ["manageRoles", "assignRoles"] };

// The clickable matrix: permissions down the side, roles across the top. A tick means the role holds that permission.
// Each click is saved straight away (and recorded in the audit log); the database has the final say.
export default function RoleMatrix({ isIT, onChanged }) {
  const [busy, setBusy] = useState(null);   // "role:permission" being saved
  const [note, setNote] = useState(null);
  const live = permissionsAreLive();
  const held = (role, key) => grantedRoles(key).includes(role);
  const count = (role) => PERMISSIONS.filter(([key]) => held(role, key)).length;

  async function toggle(role, key, label, on) {
    setNote(null); setBusy(role + ":" + key);
    const error = await setRolePermission(role, key, on);
    if (!error) await onChanged();
    setBusy(null);
    setNote(error ? { type: "error", text: error } : { type: "ok", text: `${ROLE_LABELS[role]} ${on ? "can now" : "can no longer"}: ${label.charAt(0).toLowerCase() + label.slice(1)}` });
  }

  if (!live) return (
    <div className="card">
      <p className="error">The permission table could not be read, so the screens are using the standard rules and nothing here can be changed.</p>
      <p><small>Run <code>supabase/schema_v53.sql</code> in the SQL Editor (see DEPLOYMENT.md), then reload this page.</small></p>
    </div>
  );

  return (
    <>
    <RoleManager isIT={isIT} onChanged={onChanged} />
    <div className="card matrix-card">
      <p><small>Tick a box to let a role do something; untick it to take it away. Changes are saved at once, apply to everyone who holds that role, and are recorded in the audit log.
        The database enforces them straight away. Screens already open catch up when the page is reloaded or the person signs in again.
        Everyone, whatever their role, can also: clock in, request leave, raise requisitions, and view projects and enter data.</small></p>
      {note && <p className={note.type === "ok" ? "notice" : "error"} role="status">{note.text}</p>}
      <div className="scroll">
        <table className="role-matrix">
          <thead>
            <tr><th className="sticky-col">What a role can do</th>{ROLES.map((r) => <th key={r} className="role-col">{ROLE_LABELS[r]}</th>)}</tr>
          </thead>
          <tbody>
            {PERMISSION_AREAS.map((area) => (
              <RowGroup key={area} area={area}>
                {PERMISSIONS.filter(([, , a]) => a === area).map(([key, label]) => (
                  <tr key={key}>
                    <td className="sticky-col">{label}</td>
                    {ROLES.map((role) => {
                      const on = held(role, key);
                      const kept = (KEPT[role] || []).includes(key);
                      const itOnly = role === "it_admin" && !isIT;
                      const saving = busy === role + ":" + key;
                      const why = kept ? "IT and the executive director always keep this, so nobody can be locked out" : itOnly ? "Only IT can change what the IT admin role can do" : undefined;
                      return (
                        <td key={role} className={"cell" + (on ? " on" : "") + (kept ? " kept" : "")} title={why}>
                          <input type="checkbox" checked={on} disabled={kept || itOnly || busy !== null} aria-label={`${ROLE_LABELS[role]}: ${label}`}
                            onChange={(e) => toggle(role, key, label, e.target.checked)} />
                          {saving && <span className="cell-saving" aria-hidden="true">…</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </RowGroup>
            ))}
          </tbody>
          <tfoot>
            <tr><th className="sticky-col">Permissions held</th>{ROLES.map((r) => <th key={r} className="count">{count(r)}</th>)}</tr>
          </tfoot>
        </table>
      </div>
    </div>
    </>
  );
}

// Creating, renaming and archiving roles (schema_v54.sql). The nine built-in roles cannot be renamed or archived; the database enforces that.
function RoleManager({ isIT, onChanged }) {
  const [name, setName] = useState("");
  const [copy, setCopy] = useState("");
  const [editing, setEditing] = useState(null);   // { key, text }
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);

  if (!rolesAreLive()) return (
    <div className="card"><p><strong>Roles</strong></p><p><small>Creating new roles needs <code>supabase/schema_v54.sql</code>. Until it has been run, only the nine standard roles exist.</small></p></div>
  );

  async function run(action, okText) {
    setBusy(true); setNote(null);
    const { error } = await action();
    if (!error) await onChanged();
    setBusy(false);
    setNote(error ? { type: "error", text: error } : { type: "ok", text: okText });
    return !error;
  }
  async function add(e) {
    e.preventDefault();
    const label = name.trim();
    if (await run(() => createRole(label, copy), `Role "${label}" created. It starts ${copy ? `with the same permissions as ${ROLE_LABELS[copy]}` : "with standard staff access only"}: tick what it can do in the table below, then give it to people on the Staff and roles tab.`)) { setName(""); setCopy(""); }
  }
  async function saveName(key) {
    if (await run(() => renameRole(key, editing.text.trim()), "Role renamed.")) setEditing(null);
  }

  return (
    <div className="card">
      <p><strong>Roles</strong></p>
      <p><small>A new role starts with standard staff access and nothing else, or a copy of another role's permissions. Tick what it can do in the table below, then give it to people on the Staff and roles tab. The nine standard roles cannot be renamed or archived.</small></p>
      <form onSubmit={add} className="grid">
        <label>New role name<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Grants officer" /></label>
        <label>Start from
          <select value={copy} onChange={(e) => setCopy(e.target.value)}>
            <option value="">Nothing (standard staff access only)</option>
            {ROLES.filter((r) => r !== "it_admin" || isIT).map((r) => <option key={r} value={r}>Same permissions as {ROLE_LABELS[r]}</option>)}
          </select>
        </label>
        <div><button disabled={busy || name.trim().length < 2}>Create role</button></div>
      </form>
      {note && <p className={note.type === "ok" ? "notice" : "error"} role="status">{note.text}</p>}
      {CUSTOM_ROLES.length > 0 && (
        <ul className="role-list">
          {CUSTOM_ROLES.map((key) => {
            const archived = ARCHIVED_ROLES.includes(key);
            return (
              <li key={key}>
                {editing?.key === key ? (
                  <>
                    <input value={editing.text} maxLength={60} aria-label={`New name for ${ROLE_LABELS[key]}`} onChange={(e) => setEditing({ key, text: e.target.value })} />
                    <button type="button" disabled={busy || editing.text.trim().length < 2} onClick={() => saveName(key)}>Save</button>
                    <button type="button" className="secondary" onClick={() => setEditing(null)}>Cancel</button>
                  </>
                ) : (
                  <>
                    <span>{ROLE_LABELS[key]}{archived && <small> (archived)</small>}</span>
                    {!archived && <button type="button" className="secondary" disabled={busy} onClick={() => setEditing({ key, text: ROLE_LABELS[key] })}>Rename</button>}
                    <button type="button" className="secondary" disabled={busy} onClick={() => run(() => setRoleArchived(key, !archived), archived ? `${ROLE_LABELS[key]} restored.` : `${ROLE_LABELS[key]} archived. It no longer appears in the table or the role lists.`)}>{archived ? "Restore" : "Archive"}</button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function RowGroup({ area, children }) {
  return (
    <>
      <tr className="area-row"><td colSpan={ROLES.length + 1}>{area}</td></tr>
      {children}
    </>
  );
}
