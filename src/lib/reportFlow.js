// Who can sign which box of a report, and in what order. Pure logic with no database calls, so it can be tested on its own.
// The database enforces the same rules (schema_v45.sql); this file only decides what the screen offers.
import { ROLE_LABELS } from "../roles.js";

export const REPORT_STEPS = [["prepared", "Prepared by"], ["reviewed", "Reviewed by"], ["approved", "Approved by"]];
// What schema_v45.sql starts with. The real rules are read from report_sign_rules; an empty list means any staff member.
export const DEFAULT_RULES = { prepared: [], reviewed: ["project_manager", "me_manager"], approved: ["executive_director"] };

export const rolesText = (roles) => (roles?.length ? roles.map((r) => ROLE_LABELS[r] || r).join(" or ") : "any staff member");
const labelOf = (id) => REPORT_STEPS.find(([x]) => x === id)?.[1] || id;

// signs: "<report key>|<step>" -> recorded signature. hash: fingerprint of the figures now.
// States of a box:
//   signed   signed on the figures as they are now
//   changed  signed, but the figures have changed since (or an earlier box changed), so it is out of date
//   open     the person may sign it now
//   mine     the person has already signed another box (a different person signs each box)
//   locked   waiting for the box before it
//   role     the person's role may not sign this box
export function stepStates({ rules = DEFAULT_RULES, signs = {}, reportKey, hash, myId, myRoles = [] }) {
  const rowOf = (id) => signs[`${reportKey}|${id}`];
  const outOfDate = (r) => !!(r && r.content_hash && hash && r.content_hash !== hash);
  const iSignedCurrent = REPORT_STEPS.some(([id]) => { const r = rowOf(id); return r && r.signer_id === myId && !outOfDate(r); });
  let earlierChanged = false;
  let previous = null;     // the state of the box before this one
  const out = [];
  for (const [id, label] of REPORT_STEPS) {
    const row = rowOf(id);
    const roles = rules[id] || [];
    const allowed = !roles.length || roles.some((r) => myRoles.includes(r));
    const changed = !!row && (outOfDate(row) || earlierChanged);
    let state, note = "";
    if (row) {
      state = changed ? "changed" : "signed";
    } else if (previous && previous !== "signed" && id !== "prepared") {
      state = "locked";
      note = `Waiting for the "${labelOf(REPORT_STEPS[REPORT_STEPS.findIndex(([x]) => x === id) - 1][0])}" box.`;
    } else if (!allowed) {
      state = "role"; note = `Signed by ${rolesText(roles)}.`;
    } else if (iSignedCurrent) {
      state = "mine"; note = "You have already signed this report. A different person signs each box.";
    } else {
      state = "open";
    }
    // After the figures changed, only the preparer's box can be signed again; signing it clears the later signatures.
    const canResign = state === "changed" && id === "prepared" && allowed && !iSignedCurrent;
    out.push({ id, label, row, state, roles, note, canResign });
    if (changed) earlierChanged = true;
    previous = state;
  }
  return out;
}

export const anyChanged = (states) => states.some((s) => s.state === "changed");

// The next box that still needs a signature, for the line under the heading ("Next: Reviewed by (Project manager or M&E manager)").
export function nextBox(states) {
  const s = states.find((x) => x.state === "changed" && x.id === "prepared") || states.find((x) => !x.row);
  if (!s) return null;
  return { id: s.id, label: s.label, who: rolesText(s.roles), again: s.state === "changed" };
}
