// Checks that the role rules in src/roles.js, the SQL helper functions in supabase/ and the edge functions agree.
// Run: npm run check:roles   (it also runs before every `npm run build`, so a mismatch stops a release).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { ROLES, ROLE_LABELS, can, FUNCTION_RULES } = await import(pathToFileURL(path.join(root, "src/roles.js")).href);

// Which SQL helper function mirrors each rule in `can`. Add a line here when you add a rule to roles.js.
const SQL_FOR = {
  approveRequests: "can_approve_requests",
  approveExpenses: "can_approve_expenses",
  approveIndicators: "can_approve_indicators",
  viewAllHours: "can_view_hours",
  viewCosts: "can_view_costs",
  editFrameworks: "can_edit_frameworks",
  signoffFrameworks: "can_signoff_frameworks",
  manageForms: "can_manage_forms",
  viewData: "can_view_data",
  admin: "is_admin",
  assignRoles: "can_assign_roles",
  correctAttendance: "can_correct_attendance",
  manageAttendance: "can_manage_attendance",
  lockPeriods: "can_lock_periods",
  unlockPeriods: "can_unlock_periods",
  useRegister: "can_use_register",
  seeAllRegister: "sees_all_register",
  mergeRegister: "can_merge_register",
  eraseRegister: "can_erase_register",
  viewCfm: "can_view_cfm",
  viewConfidentialCfm: "can_view_confidential_cfm",
  assignCfm: "can_assign_cfm",
  manageRisks: "can_manage_risks",
  decideAdaptive: "can_decide_adaptive",
};
// Rules that have no stand-alone SQL helper: the database enforces them inside a function. Say where, so the exception is deliberate.
const NOT_CHECKED = {
  reviewRequisitions: "decide_requisition() in schema_v25.sql",
  approveRequisitions: "decide_requisition() in schema_v25.sql",
  viewFinance: "Finance screen reads through decide_requisition() / requisition_budget_check()",
  viewAudit: "audit_log row rule (schema_v26.sql / v30)",
};

const errors = [], notes = [];
const fail = (m) => errors.push(m);
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const list = (a) => (a.length ? a.join(", ") : "(none)");
const rel = (f) => path.relative(root, f);
const roleSet = new Set(ROLES);

// Migration files in the order they are run (schema.sql, v2, v3 ... v13, v13_fix, ..., v29, v29b, v30 ...).
const sqlDir = path.join(root, "supabase");
const key = (f) => { const m = f.match(/schema(?:_v(\d+)([a-z_]*))?\.sql$/); return m && m[1] ? [Number(m[1]), m[2] || ""] : [0, ""]; };
const sqlFiles = fs.readdirSync(sqlDir).filter((f) => /^schema.*\.sql$/.test(f))
  .sort((a, b) => { const [x, xs] = key(a), [y, ys] = key(b); return x - y || xs.localeCompare(ys); })
  .map((f) => path.join(sqlDir, f));
const stripComments = (s) => s.replace(/--[^\n]*/g, "");

// 1. Labels and role list
if (!same(Object.keys(ROLE_LABELS), ROLES)) fail("ROLES and ROLE_LABELS differ in src/roles.js");
for (const [k, v] of Object.entries(ROLE_LABELS)) if (!v) fail(`Role ${k} has no label in src/roles.js`);

// 2. The latest profiles_role_check in SQL
let lastCheck = null;
for (const f of sqlFiles) {
  const t = stripComments(fs.readFileSync(f, "utf8"));
  // schema_v3: profiles_role_check (role in (...)); schema_v39: profiles_roles_check (roles <@ array[...]) once a person can hold several roles
  const m = [...t.matchAll(/profiles_role_check\s+check\s*\(\s*role\s+in\s*\(([^)]*)\)/gi), ...t.matchAll(/profiles_roles_check\s+check\s*\([\s\S]*?roles\s*<@\s*array\[([^\]]*)\]/gi)].pop();
  if (m) lastCheck = { f, roles: [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]) };
}
if (!lastCheck) fail("No profiles_role_check found in supabase/*.sql");
else if (!same(lastCheck.roles, ROLES))
  fail(`Role list in ${rel(lastCheck.f)} (${list(lastCheck.roles)}) differs from src/roles.js (${list(ROLES)}). Add a migration that drops and re-creates profiles_role_check.`);

// 3. Latest definition of every SQL helper function
const latest = {};
for (const f of sqlFiles) {
  const t = fs.readFileSync(f, "utf8");
  for (const m of t.matchAll(/create or replace function\s+([a-z_]+)\s*\(\s*\)\s+returns boolean[\s\S]*?\$\$([\s\S]*?)\$\$/gi))
    latest[m[1]] = { f, body: stripComments(m[2]) };
}
const rolesIn = (body) => [...body.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);

for (const [rule, fn] of Object.entries(SQL_FOR)) {
  if (!can[rule]) { fail(`SQL_FOR in scripts/check-roles.mjs lists "${rule}", which is not in can{} in src/roles.js`); continue; }
  const def = latest[fn];
  if (!def) { fail(`can.${rule} expects SQL function ${fn}() but no migration defines it`); continue; }
  const sqlRoles = rolesIn(def.body);
  if (!sqlRoles.length) { notes.push(`can.${rule}: ${fn}() lists no roles itself (${rel(def.f)}); not compared`); continue; }
  const jsRoles = ROLES.filter((r) => can[rule](r));
  for (const r of sqlRoles) if (!roleSet.has(r)) fail(`${fn}() in ${rel(def.f)} names an unknown role "${r}"`);
  if (!same(jsRoles, sqlRoles.filter((r) => roleSet.has(r))))
    fail(`can.${rule} (src/roles.js) allows: ${list(jsRoles)}\n      ${fn}() (${rel(def.f)}) allows: ${list(sqlRoles)}`);
}
// Every rule in can{} must be either compared or deliberately listed as not compared.
for (const rule of Object.keys(can)) {
  if (!SQL_FOR[rule] && !NOT_CHECKED[rule])
    fail(`can.${rule} is new: add it to SQL_FOR (with its SQL helper) or to NOT_CHECKED (say where the database enforces it) in scripts/check-roles.mjs`);
}
for (const rule of Object.keys(NOT_CHECKED)) if (!can[rule]) fail(`NOT_CHECKED lists "${rule}", which is not in can{}`);

// 4. Any other role literal written in later migrations (policies, triggers) must be a real role.
for (const f of sqlFiles) {
  const n = key(f)[0];
  if (n < 4) continue; // schema.sql and v2 use the old role names; v3 renames them
  const t = stripComments(fs.readFileSync(f, "utf8"));
  // single-role forms (my_role() in (...), role = '...') and the multi-role forms of schema_v39 (my_roles() && array[...], '...' = any(my_roles()))
  const forms = [
    ...t.matchAll(/(?:my_role\(\)|\brole)\s*(?:not\s+)?(?:in\s*\(([^)]*)\)|=\s*'([a-z_]+)')/gi),
    ...[...t.matchAll(/(?:my_roles\(\)|\b(?:p\.)?roles)\s*&&\s*array\[([^\]]*)\]/gi)].map((x) => [x[0], x[1]]),
    ...[...t.matchAll(/'([a-z_]+)'\s*=\s*any\s*\(\s*(?:my_roles\(\)|(?:p\.|rec\.|new\.|old\.)?roles|me)\s*\)/gi)].map((x) => [x[0], null, x[1]]),
  ];
  for (const m of forms) {
    const found = m[1] ? [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]) : [m[2]];
    for (const r of found) if (!roleSet.has(r) && !/^(active|inactive)$/.test(r))
      fail(`${rel(f)} names unknown role "${r}" in: ${m[0].slice(0, 90)}`);
  }
}

// 5. Edge functions
const fnDir = path.join(sqlDir, "functions");
for (const name of fs.readdirSync(fnDir)) {
  const file = path.join(fnDir, name, "index.ts");
  if (!fs.existsSync(file)) continue;
  const t = stripComments(fs.readFileSync(file, "utf8").replace(/\/\/[^\n]*/g, ""));
  // A list of role names inside the function, such as the valid roles for an invitation.
  for (const m of t.matchAll(/\[((?:\s*"[a-z_]+"\s*,?){2,})\]/g)) {
    const names = [...m[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]);
    if (!names.some((r) => roleSet.has(r))) continue;
    const unknown = names.filter((r) => !roleSet.has(r));
    if (unknown.length) fail(`${rel(file)} names unknown role(s): ${list(unknown)}`);
    // The full list of roles an invitation may use must match exactly.
    if (names.length > 3 && !same(names, ROLES)) fail(`${rel(file)} role list (${list(names)}) differs from src/roles.js (${list(ROLES)}). Redeploy the function after fixing it.`);
  }
}
const invite = fs.readFileSync(path.join(fnDir, "invite-staff/index.ts"), "utf8");
if (!/\[\s*"project_manager"/.test(invite)) notes.push("invite-staff: could not find its role list to compare");

// 6. The Admin page table only refers to rules that exist
for (const [, rule] of FUNCTION_RULES) if (!can[rule]) fail(`FUNCTION_RULES (Admin page) refers to can.${rule}, which does not exist`);

// Report
console.log(`Checked ${ROLES.length} roles, ${Object.keys(SQL_FOR).length} rules against ${sqlFiles.length} SQL files and the edge functions.`);
for (const n of notes) console.log("  note:", n);
if (errors.length) {
  console.error(`\n${errors.length} mismatch${errors.length > 1 ? "es" : ""}:`);
  for (const e of errors) console.error("  ✗", e);
  process.exit(1);
}
console.log("Roles agree everywhere.");
