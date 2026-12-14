// Single place for role names and what each role can do in the interface.
// The database enforces the same rules from the table role_permissions (schema_v53.sql); the screens read that table at sign-in.
// DEFAULT_GRANTS below is the starting content of that table and the fallback when it cannot be read. Edit it with the matrix on the Admin page,
// not here. `npm run check:roles` compares this file with the migration, the SQL helper functions and the edge functions, and runs before every build.
// Adding a role or a permission? See "Changing roles or permissions" in DEPLOYMENT.md.
export const ROLE_LABELS = {
  project_manager: "Project manager",
  programme_manager: "Programme manager",
  project_officer: "Project officer",
  communications: "Communications",
  executive_director: "Executive director",
  me_officer: "M&E officer",
  me_manager: "M&E manager",
  it_admin: "IT (admin)",
  finance: "Finance",
};
// The nine roles every installation starts with. They cannot be renamed or archived.
export const BUILT_IN_ROLES = Object.keys(ROLE_LABELS);
// ROLES and ROLE_LABELS are the live lists: roles that IT and the executive director create (schema_v54.sql, Admin > Roles and permissions)
// are added to them when the role table loads, and removed again when it is cleared. Archived roles keep a label (so old records still read well)
// but are not in ROLES, so they cannot be given to anyone new. Other files import these once and keep seeing the changes.
export const ROLES = [...BUILT_IN_ROLES];
export const ARCHIVED_ROLES = [];
export const CUSTOM_ROLES = [];
let rolesLive = false;
export const rolesAreLive = () => rolesLive;
export const resetRoleTable = () => {
  for (const k of Object.keys(ROLE_LABELS)) if (!BUILT_IN_ROLES.includes(k)) delete ROLE_LABELS[k];
  ROLES.length = 0; ROLES.push(...BUILT_IN_ROLES);
  ARCHIVED_ROLES.length = 0; CUSTOM_ROLES.length = 0; rolesLive = false;
};
// rows: [{ key, label, built_in, archived }] from the table app_roles.
export const setRoleTable = (rows) => {
  resetRoleTable();
  for (const r of rows || []) {
    if (BUILT_IN_ROLES.includes(r.key)) continue;   // built-in names always come from this file
    ROLE_LABELS[r.key] = r.label;
    CUSTOM_ROLES.push(r.key);
    (r.archived ? ARCHIVED_ROLES : ROLES).push(r.key);
  }
  rolesLive = true;
};

// A person can hold several roles. Every rule below accepts either one role name or a list of them, and allows the
// action when ANY of the roles allows it. The main role (profiles.role) is always the first one in profiles.roles.
// A person's roles. If they were given extra permissions of their own (profile.extra_permissions, from person_permissions in schema_v55.sql)
// the list carries them along, invisibly (not part of the array's contents), so every rule in can{} that is asked about this person's roles
// counts them too. A role name or a plain list of roles never carries any.
export const rolesOf = (profile) => {
  const roles = Array.isArray(profile?.roles) && profile.roles.length ? profile.roles : profile?.role ? [profile.role] : [];
  const extras = Array.isArray(profile?.extra_permissions) ? profile.extra_permissions : [];
  return extras.length ? Object.defineProperty([...roles], "extras", { value: extras }) : roles;
};
export const extrasOf = (held) => (Array.isArray(held) && Array.isArray(held.extras) ? held.extras : []);
// Does this person hold the permission through their roles (not counting extras)?
export const holdsViaRole = (held, key) => hasAnyRole([].concat(held || []), ...grantedRoles(key));
export const hasAnyRole = (held, ...wanted) => [].concat(held || []).some((r) => wanted.includes(r));
export const labelsFor = (held) => [].concat(held || []).map((r) => ROLE_LABELS[r] || r).join(", ");
// The permission table as loaded from the database (see src/lib/permissions.js). null until loaded.
let live = null;
export const setPermissionTable = (keys, grants) => {
  const map = new Map();
  for (const { role, permission } of grants || []) { if (!map.has(permission)) map.set(permission, new Set()); map.get(permission).add(role); }
  live = { keys: new Set(keys || []), map };
};
export const clearPermissionTable = () => { live = null; resetRoleTable(); };
export const permissionsAreLive = () => live !== null;
// Roles that hold a permission right now: the live table when it knows the permission, otherwise the starting rules.
export const grantedRoles = (key) => (live && live.keys.has(key) ? [...(live.map.get(key) || [])] : DEFAULT_GRANTS[key] || []);
export const DEFAULT_GRANTS = {
  approveRequests: ["project_manager", "me_manager", "executive_director"], // leave
  approveExpenses: ["finance", "executive_director"],
  reviewRequisitions: ["finance"], // first step: finance clears a requisition (schema_v25)
  approveRequisitions: ["executive_director"], // final step: executive director approves after finance (schema_v25)
  viewFinance: ["finance", "executive_director"], // the Finance section
  approveIndicators: ["project_manager", "me_manager", "executive_director"],
  viewAllHours: ["project_manager", "me_manager", "executive_director"],
  viewCosts: ["project_manager", "me_manager", "executive_director", "finance"],
  editFrameworks: ["project_manager", "me_manager", "executive_director", "it_admin"],
  recordSpend: ["finance", "executive_director", "project_manager"], // record spending against budget lines (schema_v42)
  manageAppraisals: ["executive_director"], // open appraisal cycles, see every appraisal, endorse the annual rating (schema_v43)
  manageStamps: ["executive_director", "it_admin"], // add and retire the official stamps staff can apply when signing (schema_v44)
  signoffFrameworks: ["me_manager", "executive_director"], // approve framework versions (never your own submission)
  manageForms: ["project_manager", "me_manager", "me_officer", "executive_director", "it_admin"],
  viewData: ["project_manager", "me_manager", "me_officer", "executive_director", "it_admin"],
  viewAudit: ["it_admin", "executive_director", "me_manager"], // audit log (schema_v26)
  admin: ["it_admin"], // projects and indicators setup
  assignRoles: ["it_admin", "executive_director"], // invite staff and change roles
  correctAttendance: ["project_manager", "me_manager", "executive_director", "it_admin"], // fix clock-in/out entries (schema_v13)
  manageAttendance: ["executive_director", "it_admin"], // working hours, QR poster, scanner import (schema_v13)
  lockPeriods: ["me_manager", "executive_director"], // sign off and lock a reporting period (schema_v31)
  unlockPeriods: ["executive_director", "it_admin"], // unlock a locked period, with a reason (schema_v31)
  useRegister: ["project_officer", "project_manager", "me_manager", "me_officer", "executive_director"], // beneficiary and case register: personal data (schema_v33)
  seeAllRegister: ["me_manager", "me_officer", "executive_director"], // see people in every project; everyone else sees only their projects
  mergeRegister: ["project_manager", "me_manager", "me_officer", "executive_director"], // merge duplicate people
  eraseRegister: ["me_manager", "executive_director"], // erase a person's identifying details on request
  viewCfm: ["project_officer", "project_manager", "me_officer", "me_manager", "executive_director"], // see and handle complaints in their projects (schema_v34); every staff member can log one
  viewConfidentialCfm: ["me_manager", "executive_director"], // open every confidential complaint
  assignCfm: ["project_manager", "me_manager", "executive_director"], // assign a complaint to a colleague
  manageRisks: ["project_officer", "project_manager", "me_officer", "me_manager", "executive_director"], // log, edit and review risks, lessons and decisions in their projects (schema_v35); a risk's owner can always update their own risk
  decideAdaptive: ["project_manager", "me_manager", "executive_director"], // agree an adaptive-management decision (anyone who manages risks can propose one)
  leadProgramme: ["programme_manager"], // listed first when a programme lead is chosen (Projects, Programmes). What a lead can see and edit comes from being named lead (schema_v50, v51)
  manageRoles: ["it_admin", "executive_director"], // edit what each role can do (the Roles and permissions matrix on the Admin page, schema_v53)
};

// What the screens use. Each rule asks the live table (role_permissions, loaded at sign-in) and falls back to DEFAULT_GRANTS when the
// table has not been loaded (before schema_v53.sql is run, or when it could not be read). The database enforces the same table.
export const can = Object.fromEntries(Object.keys(DEFAULT_GRANTS).map((key) => [key, (held) => hasAnyRole(held, ...grantedRoles(key)) || extrasOf(held).includes(key)]));

// What each role does, in plain words, for the Admin page. Built from `can` above so the two never drift apart.
export const BASE_FUNCTIONS = [
  "Clock in and out by scanning the office QR code",
  "Request leave",
  "Raise requisitions for trips, expenses and supplies",
  "View projects, indicators and dashboards",
  "Enter indicator values and submit data forms",
];
// Every permission that can be switched on or off for a role, in the order the Admin page's matrix shows them: [key, plain-words label, group].
// The keys are the keys of DEFAULT_GRANTS and the names in the database table `permissions` (schema_v53.sql); check:roles compares all three.
export const PERMISSIONS = [
  ["approveRequests", "Approve leave requests", "Approvals and sign-off"],
  ["reviewRequisitions", "Review requisitions first (Finance section)", "Approvals and sign-off"],
  ["approveRequisitions", "Give final approval to requisitions (after Finance)", "Approvals and sign-off"],
  ["approveExpenses", "Approve expense claims (older Expenses records)", "Approvals and sign-off"],
  ["approveIndicators", "Approve, return or reject indicator values and form submissions", "Approvals and sign-off"],
  ["lockPeriods", "Sign off and lock a reporting period", "Approvals and sign-off"],
  ["unlockPeriods", "Unlock a locked reporting period (with a reason)", "Approvals and sign-off"],
  ["signoffFrameworks", "Sign off framework versions (not your own changes)", "Approvals and sign-off"],
  ["decideAdaptive", "Agree adaptive-management decisions", "Approvals and sign-off"],
  ["viewFinance", "See the Finance section (requisitions to approve, requisition history)", "Finance"],
  ["viewCosts", "View project costs", "Finance"],
  ["recordSpend", "Record spending against budget lines", "Finance"],
  ["editFrameworks", "Edit frameworks (impact > outcome > output > activity > input)", "Projects, frameworks and data"],
  ["manageForms", "Create and manage forms", "Projects, frameworks and data"],
  ["viewData", "View the full data table", "Projects, frameworks and data"],
  ["admin", "Admin: set up projects and indicators", "Projects, frameworks and data"],
  ["leadProgramme", "Offered first when a programme lead is chosen", "Projects, frameworks and data"],
  ["useRegister", "Use the beneficiary and case register (personal data; only for the projects you belong to)", "Beneficiaries, complaints and risks"],
  ["seeAllRegister", "See beneficiaries in every project", "Beneficiaries, complaints and risks"],
  ["mergeRegister", "Merge duplicate people in the register", "Beneficiaries, complaints and risks"],
  ["eraseRegister", "Erase a person's identifying details on request", "Beneficiaries, complaints and risks"],
  ["viewCfm", "Handle complaints and feedback for your projects (everyone can log one)", "Beneficiaries, complaints and risks"],
  ["viewConfidentialCfm", "Open every confidential complaint", "Beneficiaries, complaints and risks"],
  ["assignCfm", "Assign complaints to a colleague", "Beneficiaries, complaints and risks"],
  ["manageRisks", "Log and review risks, lessons learned and decisions for your projects (a risk's owner can always update it)", "Beneficiaries, complaints and risks"],
  ["viewAllHours", "View all staff hours", "Staff, attendance and appraisals"],
  ["correctAttendance", "Correct attendance entries", "Staff, attendance and appraisals"],
  ["manageAttendance", "Attendance settings, QR poster and scanner import", "Staff, attendance and appraisals"],
  ["manageAppraisals", "Run staff appraisals: open cycles, see all, endorse ratings", "Staff, attendance and appraisals"],
  ["manageStamps", "Add and retire the official stamps used when signing", "Staff, attendance and appraisals"],
  ["assignRoles", "Invite staff and assign roles (only IT can grant the IT admin role)", "Access and administration"],
  ["manageRoles", "Edit what each role can do (this table; IT and the executive director always keep it)", "Access and administration"],
  ["viewAudit", "View the audit log", "Access and administration"],
];
export const PERMISSION_AREAS = [...new Set(PERMISSIONS.map(([, , area]) => area))];
// Older shape, [label, key], used by the role guide and the function lists.
export const FUNCTION_RULES = PERMISSIONS.map(([key, label]) => [label, key]);
export const functionsFor = (held) => FUNCTION_RULES.filter(([, key]) => can[key](held)).map(([label]) => label);

// Executive director and IT always may assign roles; anyone else only when given the power (profiles.can_assign_roles).
export const canAssign = (profile) => !!profile && (can.assignRoles(rolesOf(profile)) || !!profile.can_assign_roles);
// The same people see every project. Everyone else sees only the projects they have been given.
export const seesAllProjects = canAssign;

// Executive director and IT always may create projects; anyone else only when given the power (profiles.can_create_projects).
export const canCreateProjects = (profile) => !!profile && (hasAnyRole(rolesOf(profile), "it_admin", "executive_director") || !!profile.can_create_projects);
// Only IT and the executive director may delete a project.
export const canDeleteProjects = (profile) => !!profile && hasAnyRole(rolesOf(profile), "it_admin", "executive_director");
