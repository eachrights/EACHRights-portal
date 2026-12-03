// Single place for role names and what each role can do in the interface.
// The database enforces the same rules (see supabase/schema_v3.sql); keep them in step.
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

const oneOf = (...roles) => (role) => roles.includes(role);
export const can = {
  approveRequests: oneOf("project_manager", "me_manager", "executive_director"), // leave and travel
  approveExpenses: oneOf("finance", "executive_director"),
  approveIndicators: oneOf("project_manager", "me_manager", "executive_director"),
  viewAllHours: oneOf("project_manager", "me_manager", "executive_director"),
  viewCosts: oneOf("project_manager", "me_manager", "executive_director", "finance"),
  editFrameworks: oneOf("project_manager", "me_manager", "executive_director", "it_admin"),
  signoffFrameworks: oneOf("me_manager", "executive_director"), // approve framework versions (never your own submission)
  manageForms: oneOf("project_manager", "me_manager", "me_officer", "executive_director", "it_admin"),
  viewData: oneOf("project_manager", "me_manager", "me_officer", "executive_director", "it_admin"),
  admin: oneOf("it_admin"), // projects and indicators setup
  assignRoles: oneOf("it_admin", "executive_director"), // invite staff and change roles
  correctAttendance: oneOf("project_manager", "me_manager", "executive_director", "it_admin"), // fix clock-in/out entries (schema_v13)
  manageAttendance: oneOf("executive_director", "it_admin"), // working hours, QR poster, scanner import (schema_v13)
};

// What each role does, in plain words, for the Admin page. Built from `can` above so the two never drift apart.
export const BASE_FUNCTIONS = [
  "Clock in and out by scanning the office QR code",
  "Request leave and travel",
  "Submit own expense claims",
  "View projects, indicators and dashboards",
  "Enter indicator values and submit data forms",
];
export const FUNCTION_RULES = [
  ["Approve leave and travel requests", "approveRequests"],
  ["Approve expenses", "approveExpenses"],
  ["Approve indicator submissions", "approveIndicators"],
  ["View all staff hours", "viewAllHours"],
  ["View project costs", "viewCosts"],
  ["Edit frameworks (impact > outcome > output > activity > input)", "editFrameworks"],
  ["Sign off framework versions (not your own changes)", "signoffFrameworks"],
  ["Create and manage forms", "manageForms"],
  ["View the full data table", "viewData"],
  ["Correct attendance entries", "correctAttendance"],
  ["Attendance settings, QR poster and scanner import", "manageAttendance"],
  ["Invite staff and assign roles (only IT can grant the IT admin role)", "assignRoles"],
  ["Admin: set up projects and indicators", "admin"],
];
export const functionsFor = (role) => FUNCTION_RULES.filter(([, key]) => can[key](role)).map(([label]) => label);

// Executive director and IT always may assign roles; anyone else only when given the power (profiles.can_assign_roles).
export const canAssign = (profile) => !!profile && (can.assignRoles(profile.role) || !!profile.can_assign_roles);
// The same people see every project. Everyone else sees only the projects they have been given.
export const seesAllProjects = canAssign;

// Executive director and IT always may create projects; anyone else only when given the power (profiles.can_create_projects).
export const canCreateProjects = (profile) => !!profile && (["it_admin", "executive_director"].includes(profile.role) || !!profile.can_create_projects);
// Only IT and the executive director may delete a project.
export const canDeleteProjects = (profile) => !!profile && ["it_admin", "executive_director"].includes(profile.role);
