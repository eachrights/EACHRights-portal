import { useState } from "react";
import { PERMISSIONS, PERMISSION_AREAS, ROLE_LABELS, rolesOf, grantedRoles, extrasOf } from "../roles";
import { setPersonPermission } from "../lib/permissions";

// Extra permissions for ONE person, on top of what their roles give (schema_v55.sql). Part of the person's profile on the Admin page.
// A permission the person already has through a role is shown ticked and locked (take it away by changing their roles); the others can be
// ticked to give it to this person only. Each click is saved at once and recorded in the audit log; the database has the final say.
export default function PersonPermissions({ person, live, canEdit, onDone }) {
  const [busy, setBusy] = useState(null);
  const roles = [...rolesOf(person)];                       // the roles alone, without extras
  const extras = person.extra_permissions || extrasOf(rolesOf(person));
  const via = (key) => roles.filter((r) => grantedRoles(key).includes(r));
  const who = person.full_name || "this person";

  async function toggle(key, label, on) {
    setBusy(key);
    const { error } = await setPersonPermission(person.id, key, on);
    setBusy(null);
    onDone(error ? { type: "error", text: error } : { type: "ok", text: `${who} ${on ? "can now" : "can no longer"}: ${label.charAt(0).toLowerCase() + label.slice(1)}` });
  }

  if (!live) return (
    <div className="extras">
      <strong>Extra permissions for {who} only</strong>
      <p><small>This needs <code>supabase/schema_v55.sql</code>. Run it in the SQL Editor (see DEPLOYMENT.md), then reload this page.</small></p>
    </div>
  );

  return (
    <div className="extras">
      <strong>Extra permissions for {who} only</strong>
      <p><small>
        What {who} can do is everything their roles allow, plus anything ticked here. A tick that is already given by a role is locked: to take it away, change their roles.
        {!canEdit && " Only people who can edit roles can change these."}
      </small></p>
      {PERMISSION_AREAS.map((area) => (
        <fieldset key={area} className="extras-area" disabled={!canEdit || busy !== null}>
          <legend>{area}</legend>
          <div className="access-grid">
            {PERMISSIONS.filter(([, , a]) => a === area).map(([key, label]) => {
              const roleNames = via(key).map((r) => ROLE_LABELS[r] || r);
              const fromRole = roleNames.length > 0;
              return (
                <label key={key} className={"check" + (fromRole ? " from-role" : "")} title={fromRole ? `Given by ${roleNames.join(" and ")}` : undefined}>
                  <input type="checkbox" checked={fromRole || extras.includes(key)} disabled={fromRole}
                    aria-label={`${who}: ${label}`} onChange={(e) => toggle(key, label, e.target.checked)} />
                  {" "}{label}{fromRole && <small> — from {roleNames.join(", ")}</small>}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
