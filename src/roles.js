// Single place for role names and what each role can do in the interface.
// The database enforces the same rules (see supabase/schema_v3.sql); keep them in step.
// `npm run check:roles` compares this file with the SQL helper functions and the edge functions, and runs before every build.
// Adding a role or a rule? See "Changing roles" in DEPLOYMENT.md.
export const ROLE_LABELS = {
  project_manager: "Project manager",
  project_officer: "Project officer",
  communications: "Communications",
  executive_director: "Executive director",
  me_officer: "M&E officer",
  me_manager: "M&E manager",
  it_admin: "IT (admin)",
  finance: "Finance",
};
export const ROLES = Object.keys(ROLE_LABELS);

// A person can hold several roles. Every rule below accepts either one role name or a list of them, and allows the
// action when ANY of the roles allows it. The main role (profiles.role) is always the first one in profiles.roles.
export const rolesOf = (profile) => (Array.isArray(profile?.roles) && profile.roles.length ? profile.roles : profile?.role ? [profile.role] : []);
export const hasAnyRole = (held, ...wanted) => [].concat(held || []).some((r) => wanted.includes(r));
export const labelsFor = (held) => [].concat(held || []).map((r) => ROLE_LABELS[r] || r).join(", ");
const oneOf = (...roles) => (held) => hasAnyRole(held, ...roles);
export const can = {
  approveRequests: oneOf("project_manager", "me_manager", "executive_director"), // leave
  approveExpenses: oneOf("finance", "executive_director"),
  reviewRequisitions: oneOf("finance"), // first step: finance clears a requisition (schema_v25)
  approveRequisitions: oneOf("executive_director"), // final step: executive director approves after finance (schema_v25)
  viewFinance: oneOf("finance", "executive_director"), // the Finance section
  approveIndicators: oneOf("project_manager", "me_manager", "executive_director"),
  viewAllHours: oneOf("project_manager", "me_manager", "executive_director"),
  viewCosts: oneOf("project_manager", "me_manager", "executive_director", "finance"),
  editFrameworks: oneOf("project_manager", "me_manager", "executive_director", "it_admin"),
  signoffFrameworks: oneOf("me_manager", "executive_director"), // approve framework versions (never your own submission)
  manageForms: oneOf("project_manager", "me_manager", "me_officer", "executive_director", "it_admin"),
  viewData: oneOf("project_manager", "me_manager", "me_officer", "executive_director", "it_admin"),
  viewAudit: oneOf("it_admin", "executive_director", "me_manager"), // audit log (schema_v26)
  admin: oneOf("it_admin"), // projects and indicators setup
  assignRoles: oneOf("it_admin", "executive_director"), // invite staff and change roles
  correctAttendance: oneOf("project_manager", "me_manager", "executive_director", "it_admin"), // fix clock-in/out entries (schema_v13)
  manageAttendance: oneOf("executive_director", "it_admin"), // working hours, QR poster, scanner import (schema_v13)
  lockPeriods: oneOf("me_manager", "executive_director"), // sign off and lock a reporting period (schema_v31)
  unlockPeriods: oneOf("executive_director", "it_admin"), // unlock a locked period, with a reason (schema_v31)
  useRegister: oneOf("project_officer", "project_manager", "me_manager", "me_officer", "executive_director"), // beneficiary and case register: personal data (schema_v33)
  seeAllRegister: oneOf("me_manager", "me_officer", "executive_director"), // see people in every project; everyone else sees only their projects
  mergeRegister: oneOf("project_manager", "me_manager", "me_officer", "executive_director"), // merge duplicate people
  eraseRegister: oneOf("me_manager", "executive_director"), // erase a person's identifying details on request
  viewCfm: oneOf("project_officer", "project_manager", "me_officer", "me_manager", "executive_director"), // see and handle complaints in their projects (schema_v34); every staff member can log one
  viewConfidentialCfm: oneOf("me_manager", "executive_director"), // open every confidential complaint
  assignCfm: oneOf("project_manager", "me_manager", "executive_director"), // assign a complaint to a colleague
  manageRisks: oneOf("project_officer", "project_manager", "me_officer", "me_manager", "executive_director"), // log, edit and review risks, lessons and decisions in their projects (schema_v35); a risk's owner can always update their own risk
  decideAdaptive: oneOf("project_manager", "me_manager", "executive_director"), // agree an adaptive-management decision (anyone who manages risks can propose one)
};

// What each role does, in plain words, for the Admin page. Built from `can` above so the two never drift apart.
export const BASE_FUNCTIONS = [
  "Clock in and out by scanning the office QR code",
  "Request leave",
  "Raise requisitions for trips, expenses and supplies",
  "View projects, indicators and dashboards",
  "Enter indicator values and submit data forms",
];
export const FUNCTION_RULES = [
  ["Approve leave requests", "approveRequests"],
  ["Review requisitions first (Finance section)", "reviewRequisitions"],
  ["Give final approval to requisitions (after Finance)", "approveRequisitions"],
  ["Approve, return or reject indicator values and form submissions", "approveIndicators"],
  ["Sign off and lock a reporting period", "lockPeriods"],
  ["Unlock a locked reporting period (with a reason)", "unlockPeriods"],
  ["View all staff hours", "viewAllHours"],
  ["View project costs", "viewCosts"],
  ["Edit frameworks (impact > outcome > output > activity > input)", "editFrameworks"],
  ["Sign off framework versions (not your own changes)", "signoffFrameworks"],
  ["Create and manage forms", "manageForms"],
  ["View the full data table", "viewData"],
  ["Use the beneficiary and case register (personal data; only for the projects you belong to)", "useRegister"],
  ["See beneficiaries in every project", "seeAllRegister"],
  ["Merge duplicate people in the register", "mergeRegister"],
  ["Erase a person's identifying details on request", "eraseRegister"],
  ["Handle complaints and feedback for your projects (everyone can log one)", "viewCfm"],
  ["Open every confidential complaint", "viewConfidentialCfm"],
  ["Assign complaints to a colleague", "assignCfm"],
  ["Log and review risks, lessons learned and decisions for your projects (a risk's owner can always update it)", "manageRisks"],
  ["Agree adaptive-management decisions", "decideAdaptive"],
  ["Correct attendance entries", "correctAttendance"],
  ["Attendance settings, QR poster and scanner import", "manageAttendance"],
  ["Invite staff and assign roles (only IT can grant the IT admin role)", "assignRoles"],
  ["Admin: set up projects and indicators", "admin"],
];
export const functionsFor = (held) => FUNCTION_RULES.filter(([, key]) => can[key](held)).map(([label]) => label);

// Executive director and IT always may assign roles; anyone else only when given the power (profiles.can_assign_roles).
export const canAssign = (profile) => !!profile && (can.assignRoles(rolesOf(profile)) || !!profile.can_assign_roles);
// The same people see every project. Everyone else sees only the projects they have been given.
export const seesAllProjects = canAssign;

// Executive director and IT always may create projects; anyone else only when given the power (profiles.can_create_projects).
export const canCreateProjects = (profile) => !!profile && (hasAnyRole(rolesOf(profile), "it_admin", "executive_director") || !!profile.can_create_projects);
// Only IT and the executive director may delete a project.
export const canDeleteProjects = (profile) => !!profile && hasAnyRole(rolesOf(profile), "it_admin", "executive_director");
