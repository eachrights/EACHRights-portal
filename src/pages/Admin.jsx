import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { removeRow } from "../lib/crud";
import RoleMatrix from "../components/RoleMatrix.jsx";
import PersonPermissions from "../components/PersonPermissions.jsx";
import { loadAllExtras } from "../lib/permissions";

import { ROLES, ROLE_LABELS, BASE_FUNCTIONS, FUNCTION_RULES, functionsFor, can, rolesOf, hasAnyRole, labelsFor } from "../roles";

// Readable random password (no look-alike characters), e.g. "Kf7mQ2xRp9Wd"
function generatePassword(len = 12) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(len));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

function FunctionTags({ role }) {
  const fns = functionsFor(role);   // a role name or a list of roles
  if (!fns.length) return <small>Standard staff access only</small>;
  return <div className="fn-tags">{fns.map((f) => <span key={f} className="tag">{f.split(":")[0]}</span>)}</div>;
}

// Tick every role the person holds. Their permissions are the combination of all ticked roles; the first one ticked is their main role.
function RolePicker({ value, onChange, options, disabled }) {
  const toggle = (r, on) => onChange(on ? [...value, r] : value.filter((x) => x !== r));
  return (
    <fieldset className="role-picker" disabled={disabled}>
      <div className="role-picker-grid">
        {options.map((r) => {
          const n = functionsFor([r]).length;
          return (
            <label key={r} className={"check role-option" + (value.includes(r) ? " picked" : "")} title={functionsFor([r]).join("\n") || "Standard staff access only"}>
              <input type="checkbox" checked={value.includes(r)} onChange={(e) => toggle(r, e.target.checked)} />
              <span><strong>{ROLE_LABELS[r]}</strong><small>{n ? `${n} extra permission${n === 1 ? "" : "s"}` : "Standard staff access"}</small></span>
            </label>
          );
        })}
      </div>
      {value.length === 0 && <small className="error">Tick at least one role.</small>}
    </fieldset>
  );
}

function RoleGuide() {
  return (
    <details className="card role-guide">
      <summary><strong>Role guide: what each role can do</strong></summary>
      <p><small>Every role gets: {BASE_FUNCTIONS.join("; ")}. The table shows what each role adds.</small></p>
      <div className="scroll">
        <table>
          <thead><tr><th>Function</th>{ROLES.map((r) => <th key={r}>{ROLE_LABELS[r]}</th>)}</tr></thead>
          <tbody>
            {FUNCTION_RULES.map(([label, key]) => (
              <tr key={key}><td>{label}</td>{ROLES.map((r) => <td key={r} style={{ textAlign: "center" }}>{can[key](r) ? "✓" : ""}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function initials(name, email) {
  const src = (name || email || "?").trim();
  const parts = src.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts.length > 1 ? parts[1][0] : "")).toUpperCase();
}

function StaffRow({ p, isMe, assignable, locked, onDone, projects, memberOf, open, onToggle, managing, onManage, extrasLive, canManageRoles }) {
  const [name, setName] = useState(p.full_name || "");
  const [fnsOpen, setFnsOpen] = useState(false);
  const held = rolesOf(p);
  const [editingRoles, setEditingRoles] = useState(false);
  const [draft, setDraft] = useState(held);
  const fnCount = functionsFor(held).length;
  const dirty = name !== (p.full_name || "");
  const inherent = can.assignRoles(held);   // IT and the executive director always may
  const seesAll = inherent || p.can_assign_roles;
  async function saveName() {
    const { error } = await supabase.from("profiles").update({ full_name: name }).eq("id", p.id);
    onDone(error ? { type: "error", text: error.message } : { type: "ok", text: "Name saved" });
  }
  async function saveRoles() {
    if (!draft.length) return;
    const { error } = await supabase.from("profiles").update({ roles: draft }).eq("id", p.id);
    if (!error) setEditingRoles(false);
    onDone(error ? { type: "error", text: error.message } : { type: "ok", text: "Roles updated to " + labelsFor(draft) });
  }
  async function setGrant(on) {
    const { error } = await supabase.from("profiles").update({ can_assign_roles: on }).eq("id", p.id);
    onDone(error ? { type: "error", text: error.message } : { type: "ok", text: `${p.full_name || "This person"} ${on ? "can now" : "can no longer"} assign roles` });
  }
  async function setCreateGrant(on) {
    const { error } = await supabase.from("profiles").update({ can_create_projects: on }).eq("id", p.id);
    onDone(error ? { type: "error", text: error.message } : { type: "ok", text: `${p.full_name || "This person"} ${on ? "can now" : "can no longer"} create projects` });
  }
  async function toggleProject(projectId, on) {
    const q = on
      ? supabase.from("project_members").insert({ project_id: projectId, user_id: p.id })
      : supabase.from("project_members").delete().eq("project_id", projectId).eq("user_id", p.id);
    const { error } = await q;
    onDone(error ? { type: "error", text: error.message } : { type: "ok", text: on ? "Project access given" : "Project access removed" });
  }
  return (
    <>
      <tr className={"staff-row" + (p.active === false ? " is-off" : "")}>
        <td>
          <div className="person">
            <span className="person-avatar" aria-hidden="true">{initials(p.full_name, p.email)}</span>
            <div className="person-text">
              <div className="person-name">
                <input className="name-input" aria-label="Full name" value={name} onChange={(e) => setName(e.target.value)} />
                {isMe && <span className="tag you">You</span>}
                {p.active === false && <span className="tag off">Deactivated</span>}
              </div>
              {p.email && <small className="email-line">{p.email}</small>}
            </div>
          </div>
        </td>
        <td>
          <div className="role-chips">{held.map((r, i) => <span key={r} className={"tag" + (i === 0 && held.length > 1 ? " main-role" : "")} title={i === 0 && held.length > 1 ? "Main role" : undefined}>{ROLE_LABELS[r] || r}</span>)}</div>
          {!isMe && !locked && <button type="button" className="link-btn" onClick={() => { setDraft(held); setEditingRoles(!editingRoles); }} aria-expanded={editingRoles}>{editingRoles ? "Close" : "Profile"}</button>}
          {isMe && <small title="You can't change your own roles">Your own roles are fixed</small>}
          {locked && <small>Only IT can change an IT admin's roles</small>}
        </td>
        <td>
          {fnCount === 0
            ? <small>Standard staff access</small>
            : <button type="button" className="link-btn" onClick={() => setFnsOpen(!fnsOpen)} aria-expanded={fnsOpen}>{fnCount} extra permission{fnCount === 1 ? "" : "s"} {fnsOpen ? "▴" : "▾"}</button>}
        </td>
        <td>
          {inherent ? <span className="chip-soft">Always</span> : (
            <label className="check switch-row" title={isMe ? "You can't change your own permission" : "Lets this person invite staff, assign roles and give project access"}>
              <input type="checkbox" checked={!!p.can_assign_roles} disabled={isMe} onChange={(e) => setGrant(e.target.checked)} /> Allowed
            </label>
          )}
        </td>
        <td>
          {inherent ? <span className="chip-soft">Always</span> : (
            <label className="check switch-row" title={isMe ? "You can't change your own permission" : "Lets this person create projects, assign a manager and name an assistant"}>
              <input type="checkbox" checked={!!p.can_create_projects} disabled={isMe} onChange={(e) => setCreateGrant(e.target.checked)} /> Allowed
            </label>
          )}
        </td>
        <td>
          {seesAll ? <span className="chip-soft">All projects</span> : <button className="ghost" onClick={onToggle}>{open ? "Close" : `Projects (${memberOf.size})`}</button>}
        </td>
        <td className="actions-cell"><span className="row-actions">
          {dirty && <button onClick={saveName}>Save name</button>}
          {!isMe && !locked && <button className="ghost" onClick={onManage}>{managing ? "Close" : "Manage"}</button>}
        </span></td>
      </tr>
      {editingRoles && !isMe && !locked && (
        <tr className="roles-row"><td colSpan={7}>
          <strong>Roles for {p.full_name || "this person"}</strong>
          <RolePicker value={draft} onChange={setDraft} options={assignable} />
          <div className="row-actions" style={{ marginTop: ".5rem" }}>
            <button onClick={saveRoles} disabled={!draft.length || (draft.length === held.length && draft.every((r) => held.includes(r)))}>Save roles</button>
            <button className="ghost" onClick={() => setEditingRoles(false)}>Close</button>
          </div>
          <PersonPermissions person={p} live={extrasLive} canEdit={canManageRoles} onDone={onDone} />
        </td></tr>
      )}
      {fnsOpen && fnCount > 0 && (
        <tr className="fn-row"><td colSpan={7}><FunctionTags role={held} /></td></tr>
      )}
      {managing && !isMe && !locked && <ManagePanel p={p} onDone={onDone} />}
      {open && !seesAll && (
        <tr className="access-row"><td colSpan={7}>
          <strong>Projects {p.full_name || "this person"} can see</strong>
          {projects.length === 0 ? <p><small>No projects yet.</small></p> : (
            <div className="access-grid">
              {projects.map((pr) => (
                <label key={pr.id} className="check"><input type="checkbox" checked={memberOf.has(pr.id)} onChange={(e) => toggleProject(pr.id, e.target.checked)} /> {pr.code}: {pr.name}</label>
              ))}
            </div>
          )}
        </td></tr>
      )}
    </>
  );
}

// Calls the manage-staff function and turns its refusal into a readable message.
async function callManage(body) {
  const { data, error } = await supabase.functions.invoke("manage-staff", { body });
  if (!error && !data?.error) return null;
  let text = data?.error;
  if (!text && error?.context && typeof error.context.json === "function") {
    try { text = (await error.context.json())?.error; } catch { /* body was not JSON */ }
  }
  return text || (/failed to send|fetch/i.test(error?.message || "")
    ? "Could not reach the manage-staff function. Check that it is deployed (see README)."
    : (error?.message || "That did not work."));
}

function ManagePanel({ p, onDone }) {
  const [email, setEmail] = useState(p.email || "");
  const [pw, setPw] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const who = p.full_name || "this person";
  async function run(body, okText) {
    setBusy(true);
    const err = await callManage({ user_id: p.id, ...body });
    setBusy(false);
    if (err) return onDone({ type: "error", text: err });
    setPw("");
    onDone({ type: "ok", text: okText });
  }
  function remove() {
    const typed = window.prompt(`Deleting ${who} removes their account permanently. If they have attendance, leave, travel, expense or data records the delete is refused (deactivate instead).\n\nType DELETE to confirm.`);
    if (typed === null) return;
    if (typed.trim() !== "DELETE") return onDone({ type: "error", text: "You didn't type DELETE, so nothing was deleted." });
    run({ action: "delete" }, `${who} was deleted`);
  }
  return (
    <tr className="access-row"><td colSpan={7}>
      <div className="manage-grid">
        <div>
          <strong>Forgot password?</strong>
          <small>Set a temporary password. {who} must choose a new one at next sign-in.</small>
          <span className="pw-row">
            <input type={showPw ? "text" : "password"} value={pw} autoComplete="new-password" placeholder="Temporary password" onChange={(e) => setPw(e.target.value)} />
            <button type="button" className="ghost" onClick={() => setShowPw(!showPw)}>{showPw ? "Hide" : "Show"}</button>
            <button type="button" className="ghost" onClick={() => { setPw(generatePassword()); setShowPw(true); }}>Generate</button>
          </span>
          <button disabled={busy || pw.length < 8} onClick={() => run({ action: "reset_password", temp_password: pw }, `Password reset for ${who}. Give them the temporary password: ${pw}`)}>Reset password</button>
        </div>
        <div>
          <strong>Email</strong>
          <small>Change the address they sign in with.</small>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button disabled={busy || !email || email === p.email} onClick={() => run({ action: "update_email", email }, `Email changed to ${email}`)}>Save email</button>
        </div>
        <div>
          <strong>Account</strong>
          <small>{p.active === false ? "Deactivated: cannot sign in. Records are kept." : "Deactivate to block sign-in but keep their records (e.g. someone who left)."}</small>
          {p.active === false
            ? <button disabled={busy} onClick={() => run({ action: "reactivate" }, `${who} can sign in again`)}>Reactivate</button>
            : <button className="ghost" disabled={busy} onClick={() => run({ action: "deactivate" }, `${who} was deactivated`)}>Deactivate</button>}
          <button className="danger" disabled={busy} onClick={remove}>Delete account</button>
        </div>
      </div>
    </td></tr>
  );
}

function ProjectRow({ p, onDone }) {
  const [f, setF] = useState({ code: p.code, name: p.name, donor: p.donor || "" });
  const dirty = f.code !== p.code || f.name !== p.name || f.donor !== (p.donor || "");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function save() {
    const { error } = await supabase.from("projects").update(f).eq("id", p.id);
    onDone(error ? { type: "error", text: error.message } : { type: "ok", text: "Project saved" });
  }
  async function remove() {
    const typed = window.prompt(`Deleting ${p.code} also removes its framework, indicators, indicator data, workplan, budget lines, milestones and forms' links.\n\nType the project code (${p.code}) to confirm.`);
    if (typed === null) return;
    if (typed.trim() !== p.code) return onDone({ type: "error", text: "The code didn't match, so nothing was deleted." });
    const err = await removeRow("projects", p.id);
    onDone(err ? { type: "error", text: err } : { type: "ok", text: `Project ${p.code} deleted` });
  }
  return (
    <tr>
      <td><input value={f.code} onChange={set("code")} /></td>
      <td><input value={f.name} onChange={set("name")} /></td>
      <td><input value={f.donor} onChange={set("donor")} /></td>
      <td><span className="row-actions">{dirty && <button onClick={save}>Save</button>}<button className="danger" onClick={remove}>Delete</button></span></td>
    </tr>
  );
}

// canInvite: may invite staff and change roles. canManageRoles: may edit what each role can do (the matrix). Either one opens this page.
// onPermissionsChanged: reloads the permission table after an edit so every screen sees it.
export default function Admin({ me, isAdmin, canInvite = true, canManageRoles = false, onPermissionsChanged = () => {} }) {
  const isIT = hasAnyRole(rolesOf(me), "it_admin");   // only the IT admin role itself may grant or manage the IT admin role
  const assignable = isIT ? ROLES : ROLES.filter((r) => r !== "it_admin");
  const [tab, setTab] = useState(canInvite ? "staff" : "roles");
  const [people, setPeople] = useState([]);
  const [projects, setProjects] = useState([]);
  const blankInvite = { email: "", full_name: "", roles: ["project_officer"], project_ids: [], temp_password: "" };
  const [invite, setInvite] = useState(blankInvite);
  const [showPw, setShowPw] = useState(false);
  const [members, setMembers] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [manageId, setManageId] = useState(null);
  const [proj, setProj] = useState({ code: "", name: "", donor: "" });
  const [note, setNote] = useState(null);
  const [q, setQ] = useState("");
  const [extrasLive, setExtrasLive] = useState(false);   // false until schema_v55.sql has been run

  async function load() {
    const [a, b, c, extras] = await Promise.all([
      supabase.from("profiles").select("*").order("full_name"),
      supabase.from("projects").select("*").order("code"),
      supabase.from("project_members").select("project_id, user_id"),
      loadAllExtras(),
    ]);
    // Each person carries the extra permissions given to them alone, so every rule asked about their roles counts them.
    setPeople((a.data || []).map((p) => ({ ...p, extra_permissions: extras.byPerson[p.id] || [] })));
    setExtrasLive(extras.live);
    setProjects(b.data || []); setMembers(c.data || []);
  }
  useEffect(() => { load(); }, []);
  const done = (n) => { setNote(n); load(); };
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? people.filter((p) => [p.full_name, p.email, labelsFor(rolesOf(p))].some((v) => (v || "").toLowerCase().includes(needle)))
    : people;

  async function sendInvite() {
    setNote(null);
    const { data, error } = await supabase.functions.invoke("invite-staff", { body: { ...invite, role: invite.roles[0] } });
    if (error || data?.error) {
      // The function answers with a plain message when it refuses; read it instead of guessing.
      let text = data?.error;
      if (!text && error?.context && typeof error.context.json === "function") {
        try { text = (await error.context.json())?.error; } catch { /* body was not JSON */ }
      }
      if (!text) {
        text = /failed to send|fetch/i.test(error?.message || "")
          ? "Could not reach the invite-staff function. Check that invite-staff is deployed (see README) and that your connection is working."
          : (error?.message || "The account could not be created.");
      }
      return setNote({ type: "error", text });
    }
    setInvite(blankInvite);
    done({ type: "ok", text: `Account created for ${invite.email}. Give them the temporary password; they will be asked to choose a new one when they first sign in.` });
  }
  async function addProject() {
    const { error } = await supabase.from("projects").insert(proj);
    if (error) return setNote({ type: "error", text: error.message });
    setProj({ code: "", name: "", donor: "" });
    done({ type: "ok", text: "Project added" });
  }
  return (
    <section>
      <h1>Admin</h1>
      <div className="tabs">
        {[["staff", "Staff and roles"], ["roles", "Roles and permissions"], ["projects", "Projects"]].filter(([id]) => (id === "staff" ? canInvite : id === "roles" ? canManageRoles : isAdmin)).map(([id, label]) => (
          <button key={id} className={tab === id ? "on" : ""} onClick={() => { setTab(id); setNote(null); }}>{label}</button>
        ))}
      </div>
      {note && <p className={note.type === "ok" ? "notice" : "error"}>{note.text}</p>}

      {tab === "roles" && canManageRoles && <RoleMatrix isIT={isIT} onChanged={onPermissionsChanged} />}

      {tab === "staff" && canInvite && (
        <>
          <div className="card grid">
            <label>Work email<input type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} /></label>
            <label>Full name<input value={invite.full_name} onChange={(e) => setInvite({ ...invite, full_name: e.target.value })} /></label>
            <div className="wide">
              <strong>Roles</strong> <small>Tick every role this person holds. They can do everything any of the ticked roles can do.</small>
              <RolePicker value={invite.roles} onChange={(roles) => setInvite({ ...invite, roles })} options={assignable} />
            </div>
            <label>Temporary password
              <span className="pw-row">
                <input type={showPw ? "text" : "password"} value={invite.temp_password} autoComplete="new-password" minLength={8}
                  onChange={(e) => setInvite({ ...invite, temp_password: e.target.value })} />
                <button type="button" className="ghost" onClick={() => setShowPw(!showPw)}>{showPw ? "Hide" : "Show"}</button>
                <button type="button" className="ghost" onClick={() => { setInvite({ ...invite, temp_password: generatePassword() }); setShowPw(true); }}>Generate</button>
              </span>
              <small>At least 8 characters. They must change it when they first sign in.</small>
            </label>
            <div className="wide">
              <small>Projects this person can see {can.assignRoles(invite.roles) ? "(these roles see every project)" : ""}</small>
              <div className="access-grid">
                {projects.map((pr) => (
                  <label key={pr.id} className="check">
                    <input type="checkbox" checked={invite.project_ids.includes(pr.id)} disabled={can.assignRoles(invite.roles)}
                      onChange={(e) => setInvite({ ...invite, project_ids: e.target.checked ? [...invite.project_ids, pr.id] : invite.project_ids.filter((x) => x !== pr.id) })} /> {pr.code}: {pr.name}
                  </label>
                ))}
              </div>
            </div>
            <button onClick={sendInvite} disabled={!invite.email || invite.temp_password.length < 8 || !invite.roles.length}>Create account</button>
            <div className="wide"><small>With these roles they can: </small><FunctionTags role={invite.roles} /></div>
          </div>
          <RoleGuide />
          <div className="card staff-card">
            <div className="staff-toolbar">
              <div>
                <h2>Staff</h2>
                <small>{people.length} {people.length === 1 ? "person" : "people"}{needle ? ` · ${shown.length} shown` : ""}</small>
              </div>
              <input className="staff-search" type="search" placeholder="Search name, email or role" aria-label="Search staff" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="scroll">
          <table className="staff-table">
            <thead><tr><th>Person</th><th>Role</th><th>Access</th><th>Can assign roles</th><th>Can create projects</th><th>Projects</th><th></th></tr></thead>
            <tbody>{shown.map((p) => <StaffRow key={p.id + p.full_name + rolesOf(p).join("+") + !!p.can_assign_roles + !!p.can_create_projects + p.email + p.active} p={p} isMe={p.id === me.id} assignable={assignable} locked={!isIT && hasAnyRole(rolesOf(p), "it_admin")} onDone={done}
              projects={projects} memberOf={new Set(members.filter((m) => m.user_id === p.id).map((m) => m.project_id))} open={openId === p.id} onToggle={() => setOpenId(openId === p.id ? null : p.id)} managing={manageId === p.id} onManage={() => setManageId(manageId === p.id ? null : p.id)} extrasLive={extrasLive} canManageRoles={canManageRoles} />)}</tbody>
          </table>
              {shown.length === 0 && <p className="staff-empty">No one matches "{q}".</p>}
            </div>
          </div>
        </>
      )}

      {isAdmin && tab === "projects" && (
        <>
          <div className="card grid">
            <label>Code<input value={proj.code} onChange={(e) => setProj({ ...proj, code: e.target.value })} /></label>
            <label>Name<input value={proj.name} onChange={(e) => setProj({ ...proj, name: e.target.value })} /></label>
            <label>Donor<input value={proj.donor} onChange={(e) => setProj({ ...proj, donor: e.target.value })} /></label>
            <button onClick={addProject} disabled={!proj.code || !proj.name}>Add project</button>
          </div>
          <table>
            <thead><tr><th>Code</th><th>Name</th><th>Donor</th><th></th></tr></thead>
            <tbody>{projects.map((p) => <ProjectRow key={p.id + p.code + p.name + p.donor} p={p} onDone={done} />)}</tbody>
          </table>
        </>
      )}
    </section>
  );
}
