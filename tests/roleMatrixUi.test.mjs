// Renders the roles and permissions matrix with the permission table loaded, to check what each person would see and which boxes are locked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
async function loadAll() {
  const out = await build({
    stdin: {
      contents: `import React from "react"; import { renderToStaticMarkup } from "react-dom/server";
        import RoleMatrix from "./src/components/RoleMatrix.jsx";
        import * as roles from "./src/roles.js";
        export { React, renderToStaticMarkup, RoleMatrix, roles };`,
      resolveDir: root, loader: "jsx",
    },
    // The matrix only calls Supabase when someone clicks; rendering needs no server, so the client is replaced by an empty stand-in.
    plugins: [{ name: "no-supabase", setup(b) { b.onResolve({ filter: /supabaseClient$/ }, () => ({ path: "stub", namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const supabase = {};", loader: "js" })); } }],
    bundle: true, format: "cjs", write: false, platform: "node", jsx: "automatic", logLevel: "silent",
  });
  const file = join(mkdtempSync(join(tmpdir(), "matrix-ui-")), "bundle.cjs");
  writeFileSync(file, out.outputFiles[0].text);
  return createRequire(import.meta.url)(file);
}
const { React, renderToStaticMarkup, RoleMatrix, roles } = await loadAll();
const h = React.createElement;
const render = (props) => renderToStaticMarkup(h(RoleMatrix, { onChanged: () => {}, ...props }));
const box = (html, role, label) => {
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // React writes `checked` after the other attributes, so read the whole tag.
  const tags = html.match(/<input type="checkbox"[^>]*>/g) || [];
  const tag = tags.find((t) => new RegExp(`aria-label="${esc(role)}: ${esc(label)}"`).test(t));
  assert.ok(tag, `no box for ${role}: ${label}`);
  return { checked: /\bchecked=""/.test(tag), disabled: /\bdisabled=""/.test(tag) };
};
const live = () => roles.setPermissionTable(roles.PERMISSIONS.map(([k]) => k), Object.entries(roles.DEFAULT_GRANTS).flatMap(([permission, rs]) => rs.map((role) => ({ role, permission }))));

test("without the table the matrix says so and offers no boxes", () => {
  roles.clearPermissionTable();
  const html = render({ isIT: true });
  assert.match(html, /could not be read/);
  assert.match(html, /schema_v53\.sql/);
  assert.doesNotMatch(html, /type="checkbox"/);
});

test("with the table loaded: every permission has a row and one box per role, ticked as the table says", () => {
  live();
  const html = render({ isIT: true });
  assert.equal((html.match(/type="checkbox"/g) || []).length, roles.PERMISSIONS.length * roles.ROLES.length);
  assert.equal((html.match(/class="area-row"/g) || []).length, roles.PERMISSION_AREAS.length);
  assert.deepEqual(box(html, "Finance", "Review requisitions first (Finance section)"), { checked: true, disabled: false });
  assert.equal(box(html, "Communications", "View the full data table").checked, false);
  assert.equal(box(html, "Project manager", "View the full data table").checked, true);
});

test("the permissions IT and the executive director must keep are ticked and locked", () => {
  live();
  const html = render({ isIT: true });
  for (const role of ["IT (admin)", "Executive director"]) {
    assert.deepEqual(box(html, role, "Edit what each role can do (this table; IT and the executive director always keep it)"), { checked: true, disabled: true });
    assert.deepEqual(box(html, role, "Invite staff and assign roles (only IT can grant the IT admin role)"), { checked: true, disabled: true });
  }
  assert.equal(box(html, "Executive director", "View the audit log").disabled, false);   // everything else can be changed
});

test("someone who is not IT cannot edit the IT admin column", () => {
  live();
  const html = render({ isIT: false });
  assert.equal(box(html, "IT (admin)", "View the full data table").disabled, true);
  assert.equal(box(html, "Executive director", "View the full data table").disabled, false);
  const it = render({ isIT: true });
  assert.equal(box(it, "IT (admin)", "View the full data table").disabled, false);
});

test("the bottom row counts what each role holds, and follows an edited table", () => {
  live();
  const count = (html, i) => Number([...html.matchAll(/<th class="count">(\d+)<\/th>/g)][i][1]);
  const before = render({ isIT: true });
  const comms = roles.ROLES.indexOf("communications");
  assert.equal(count(before, comms), 0);
  roles.setPermissionTable(roles.PERMISSIONS.map(([k]) => k), [{ role: "communications", permission: "viewData" }, { role: "communications", permission: "viewAudit" }]);
  assert.equal(count(render({ isIT: true }), comms), 2);
  roles.clearPermissionTable();
});

test("the Roles section offers to create a role, and lists custom roles with Rename and Archive", () => {
  live();
  roles.setRoleTable([{ key: "grants_officer", label: "Grants officer", built_in: false, archived: false }, { key: "old_role", label: "Old role", built_in: false, archived: true }]);
  const html = render({ isIT: false });
  assert.match(html, /Create role/);
  assert.match(html, /Same permissions as Finance/);
  assert.doesNotMatch(html, /Same permissions as IT \(admin\)/);          // copying the IT admin role is IT's alone
  assert.match(render({ isIT: true }), /Same permissions as IT \(admin\)/);
  assert.match(html, /Grants officer[\s\S]*Rename[\s\S]*Archive/);
  assert.match(html, /Old role<small> \(archived\)<\/small>[\s\S]*Restore/);
  // The new role has its own column in the table; the archived one does not.
  assert.match(html, /<th class="role-col">Grants officer<\/th>/);
  assert.doesNotMatch(html, /<th class="role-col">Old role<\/th>/);
  assert.equal((html.match(/type="checkbox"/g) || []).length, roles.PERMISSIONS.length * 10);
  roles.clearPermissionTable();
});

test("without the role table the Roles section explains that schema_v54.sql is needed", () => {
  live();   // permissions are loaded but the role table is not
  const html = render({ isIT: true });
  assert.match(html, /schema_v54\.sql/);
  assert.doesNotMatch(html, /Create role/);
  roles.clearPermissionTable();
});

// The person's profile: extra permissions for one person only.
async function loadPerson() {
  const out = await build({
    stdin: { contents: `import React from "react"; import { renderToStaticMarkup } from "react-dom/server";
      import PersonPermissions from "./src/components/PersonPermissions.jsx"; import * as roles from "./src/roles.js";
      export { React, renderToStaticMarkup, PersonPermissions, roles };`, resolveDir: root, loader: "jsx" },
    plugins: [{ name: "no-supabase", setup(b) { b.onResolve({ filter: /supabaseClient$/ }, () => ({ path: "stub", namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const supabase = {};", loader: "js" })); } }],
    bundle: true, format: "cjs", write: false, platform: "node", jsx: "automatic", logLevel: "silent",
  });
  const file = join(mkdtempSync(join(tmpdir(), "person-ui-")), "bundle.cjs");
  writeFileSync(file, out.outputFiles[0].text);
  return createRequire(import.meta.url)(file);
}
const P = await loadPerson();
const person = { id: "u1", full_name: "Amina", roles: ["communications", "finance"], extra_permissions: ["lockPeriods"] };
const renderPerson = (props) => P.renderToStaticMarkup(P.React.createElement(P.PersonPermissions, { person, live: true, canEdit: true, onDone: () => {}, ...props }));
const pbox = (html, label) => {
  const tag = (html.match(/<input type="checkbox"[^>]*>/g) || []).find((t) => t.includes(`aria-label="Amina: ${label}"`));
  assert.ok(tag, `no box for ${label}`);
  return { checked: /\bchecked=""/.test(tag), disabled: /\bdisabled=""/.test(tag) };
};

test("a person's profile: what roles give is ticked and locked, extras are ticked and editable, the rest is empty", () => {
  P.roles.clearPermissionTable();
  const html = renderPerson();
  assert.match(html, /Extra permissions for Amina only/);
  assert.deepEqual(pbox(html, "See the Finance section (requisitions to approve, requisition history)"), { checked: true, disabled: true });   // from Finance
  assert.match(html, /from Finance/);
  assert.deepEqual(pbox(html, "Sign off and lock a reporting period"), { checked: true, disabled: false });   // an extra
  assert.deepEqual(pbox(html, "View the audit log"), { checked: false, disabled: false });
});

test("without the power to edit roles the profile shows extras but they cannot be changed", () => {
  const html = renderPerson({ canEdit: false });
  assert.match(html, /Only people who can edit roles can change these/);
  assert.equal((html.match(/<fieldset[^>]*disabled=""/g) || []).length, P.roles.PERMISSION_AREAS.length);
});

test("before schema_v55.sql is run the profile says so instead of offering boxes", () => {
  const html = renderPerson({ live: false });
  assert.match(html, /schema_v55\.sql/);
  assert.doesNotMatch(html, /type="checkbox"/);
});
