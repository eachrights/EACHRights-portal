import { lazy, Suspense, useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import QuickClock, { canQuickClock } from "./pages/attendance/QuickClock.jsx";
import { ORG_NAME, PORTAL_NAME, LOGO_SRC } from "./config";
import { labelsFor, rolesOf, can, canAssign, canCreateProjects, canDeleteProjects, clearPermissionTable } from "./roles";
import { loadPermissions, loadMyExtras } from "./lib/permissions";
const Attendance = lazy(() => import("./pages/Attendance.jsx"));
const Dashboard = lazy(() => import("./pages/Dashboard.jsx"));
const Leave = lazy(() => import("./pages/Leave.jsx"));
const Appraisals = lazy(() => import("./pages/Appraisals.jsx"));
import PageLinks from "./components/PageLinks.jsx";
import IdleLogout from "./components/IdleLogout.jsx";
const Requisitions = lazy(() => import("./pages/Requisitions.jsx"));
const Finance = lazy(() => import("./pages/Finance.jsx"));
const FinanceHistory = lazy(() => import("./pages/FinanceHistory.jsx"));
const Indicators = lazy(() => import("./pages/Indicators.jsx"));
const AuditLog = lazy(() => import("./pages/AuditLog.jsx"));
const Admin = lazy(() => import("./pages/Admin.jsx"));
const Frameworks = lazy(() => import("./pages/Frameworks.jsx"));
const MyProgramme = lazy(() => import("./pages/MyProgramme.jsx"));
const Projects = lazy(() => import("./pages/Projects.jsx"));
const Forms = lazy(() => import("./pages/Forms.jsx"));
const Data = lazy(() => import("./pages/Data.jsx"));
const Approvals = lazy(() => import("./pages/Approvals.jsx"));
const Workplan = lazy(() => import("./pages/Workplan.jsx"));
const Calendar = lazy(() => import("./pages/Calendar.jsx"));
const Notifications = lazy(() => import("./pages/Notifications.jsx"));
const Reports = lazy(() => import("./pages/Reports.jsx"));
const Register = lazy(() => import("./pages/Register.jsx"));
const Complaints = lazy(() => import("./pages/Complaints.jsx"));
const Signatures = lazy(() => import("./pages/Signatures.jsx"));
const RisksLearning = lazy(() => import("./pages/RisksLearning.jsx"));
import { NotificationsProvider, NotificationToasts, UnreadBadge } from "./components/NotificationCenter.jsx";
import { useQueue } from "./lib/offline.js";
import { ProjectProvider, useProject } from "./lib/projectContext.jsx";
import ProjectBar, { ChoosePrompt, NEEDS_PROJECT, NEEDS_WHAT } from "./components/ProjectBar.jsx";

// The office QR code opens the portal with ?clock=<code>. Keep the code through sign-in, then tidy the address bar.
try {
  const t = new URLSearchParams(window.location.search).get("clock");
  if (t) { sessionStorage.setItem("clockToken", t); window.history.replaceState({}, "", window.location.pathname); }
} catch { /* storage unavailable: staff can still open the QR link again */ }

// Google sends people back with ?google=connected (or denied/error) after the calendar approval screen.
try {
  const g = new URLSearchParams(window.location.search).get("google");
  if (g) { sessionStorage.setItem("googleResult", g); window.history.replaceState({}, "", window.location.pathname); }
} catch { /* storage unavailable: the Calendar page just will not show the result message */ }

const initials = (name = "") => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";

const ICONS = {
  attendance: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  finance: <><circle cx="12" cy="12" r="9" /><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1 0-2-.5-2.5-1.5M12 6.5V8M12 16v1.5" /></>,
  requisitions: <><path d="M6 3h9l3 3v15H6z" /><path d="M9 11h6M9 15h6M9 7h3" /></>,
  leave: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  signatures: <><path d="M3 16c3-7 5-10 6-8s-2 7 0 7 3-5 5-5 1 3 3 3" /><path d="M3 21h18" /></>,
  appraisals: <><circle cx="12" cy="8" r="4" /><path d="M5 21c0-4 3-6 7-6s7 2 7 6M16 4.5l1.5 1.5L20 3.5" /></>,
  indicators: <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />,
  frameworks: <><circle cx="12" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="19" r="2" /><path d="M12 7v4M12 11H6v6M12 11h6v6" /></>,
  myprogramme: <><circle cx="12" cy="8" r="3.2" /><path d="M5 20c.8-3.6 3.6-5.4 7-5.4s6.2 1.8 7 5.4" /></>,
  projects: <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z" />,
  forms: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  data: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 4v16" /></>,
  approvals: <path d="M5 12l4 4 10-10" />,
  workplan: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 13h5M8 16.5h8" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4M9 15l2 2 4-4" /></>,
  reports: <><path d="M6 3h9l3 3v15H6z" /><path d="M9 17v-4M12 17v-7M15 17v-2" /></>,
  audit: <><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></>,
  notifications: <><path d="M6 9a6 6 0 0112 0c0 6 2 7 2 7H4s2-1 2-7" /><path d="M10 20a2 2 0 004 0" /></>,
  dashboard: <><rect x="3" y="3" width="8" height="8" rx="1" /><rect x="13" y="3" width="8" height="5" rx="1" /><rect x="13" y="10" width="8" height="11" rx="1" /><rect x="3" y="13" width="8" height="8" rx="1" /></>,
  admin: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />,
  complaints: <><path d="M4 5h16v11H9l-5 4z" /><path d="M12 8v3M12 13.5v.5" /></>,
  risks: <><path d="M12 3.5l9.5 16.5h-19z" /><path d="M12 10v4.5M12 17.2v.3" /></>,
  register: <><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" /><path d="M17 8h4M17 12h4M17 16h4" /></>,
};
const Icon = ({ name }) => (
  <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {ICONS[name]}
  </svg>
);

const CREDIT_EMAIL = "stepcrafttechnologies@gmail.com";
function Credit({ light }) {
  return (
    <p className={"credit" + (light ? " light" : "")}>
      Website by <a href={`mailto:${CREDIT_EMAIL}?subject=Website%20enquiry`}>Stepcraft Technologies</a>
    </p>
  );
}

// Loading screens: a branded full-page one while the profile and permissions load, and a small inline one while a page loads.
function Spinner({ small }) {
  return <span className={"spinner" + (small ? " small" : "")} role="status" aria-label="Loading"><i /></span>;
}
function LoadingScreen({ text = "Loading your workspace" }) {
  return (
    <div className="boot" role="status" aria-live="polite">
      <div className="boot-card">
        <div className="boot-mark">
          <svg className="boot-ring" viewBox="0 0 100 100" aria-hidden="true"><circle className="track" cx="50" cy="50" r="44" /><circle className="arc" cx="50" cy="50" r="44" /></svg>
          <img src={LOGO_SRC} alt="" />
        </div>
        <h2>{PORTAL_NAME}</h2>
        <p>{text}<span className="dots" aria-hidden="true"><b>.</b><b>.</b><b>.</b></span></p>
        <div className="boot-bar" aria-hidden="true"><span /></div>
      </div>
    </div>
  );
}

// Password box with a "Show password" tick box.
function PasswordField({ label, value, onChange, autoComplete = "current-password", autoFocus, invalid }) {
  const [show, setShow] = useState(false);
  return (
    <div className="field">
      <label>{label}<input type={show ? "text" : "password"} value={value} onChange={onChange} autoComplete={autoComplete} autoFocus={autoFocus} aria-invalid={invalid || undefined} /></label>
      <label className="show-pw"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show password</label>
    </div>
  );
}

// Plain-language sign-in errors instead of the raw message from the server.
function friendlyAuthError(err) {
  const m = (err?.message || "").toLowerCase();
  if (err?.status === 429 || m.includes("rate limit") || m.includes("too many")) return { title: "Too many attempts", text: "Please wait a few minutes before trying again." };
  if (m.includes("invalid login") || m.includes("invalid credentials")) return { title: "We could not sign you in", text: "The email or password is not correct. Check both and try again, or ask IT to reset your password." };
  if (m.includes("not confirmed")) return { title: "Account not confirmed", text: "Your email has not been confirmed yet. Contact IT for help." };
  if (m.includes("failed to fetch") || m.includes("network")) return { title: "No connection", text: "We could not reach the server. Check your internet connection and try again." };
  return { title: "We could not sign you in", text: "Something went wrong. Please try again, or contact IT if it keeps happening." };
}

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [idleMsg] = useState(() => { try { const v = sessionStorage.getItem("idleSignedOut"); sessionStorage.removeItem("idleSignedOut"); return !!v; } catch { return false; } });
  async function signIn(e) {
    e.preventDefault();
    if (!email.trim() || !password) return setError({ title: "Missing details", text: "Enter your work email and password." });
    setError(null); setBusy(true);
    let failure = null;
    try { ({ error: failure } = await supabase.auth.signInWithPassword({ email: email.trim(), password })); } catch (err) { failure = err; }
    setPassword(""); // never keep the typed password around after the attempt
    setBusy(false);
    if (failure) setError(friendlyAuthError(failure));
  }
  return (
    <div className="login-wrap">
      <div className="login-brand">
        <div className="login-logo"><img src={LOGO_SRC} alt={ORG_NAME} /></div>
        <h1>{PORTAL_NAME}</h1>
        <p>Time, travel, leave, and programme results in one place.</p>
        <Credit light />
      </div>
      <form className="login-form" onSubmit={signIn} autoComplete="off" noValidate>
        <h2>Sign in</h2>
        <p className="login-sub">Use your work email and password.</p>
        {(() => { try { return !!sessionStorage.getItem("clockToken"); } catch { return false; } })() && <p className="notice">Sign in once to clock in. After that, this phone will clock you in without signing in.</p>}
        {idleMsg && <p className="notice">You were signed out because of inactivity. Please sign in again.</p>}
        <label>Work email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus /></label>
        <PasswordField label="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" invalid={!!error} />
        {error && (
          <div className="login-error" role="alert">
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10 5.5v5.5M10 13.6v.9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
            <div><strong>{error.title}</strong><span>{error.text}</span></div>
          </div>
        )}
        <button type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </div>
  );
}

// Shown after sign-in when an admin created the account with a temporary password.
function ChangePassword({ onDone }) {
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    setError("");
    if (pw.length < 8) return setError("Use at least 8 characters.");
    if (pw !== again) return setError("The two passwords don't match.");
    setBusy(true);
    const { data, error } = await supabase.auth.updateUser({ password: pw, data: { must_change_password: false } });
    if (error) { setBusy(false); return setError(error.message); }
    // The database clears the lock when the password changes. Fetch the account again to see that it did.
    const fresh = await supabase.auth.refreshSession();
    const user = fresh.data?.user || data.user;
    const locked = await supabase.rpc("password_change_pending");
    setBusy(false);
    if (locked.data === true || user?.app_metadata?.must_change_password) return setError("Your new password was saved, but your account is still marked as needing one. Sign out and in again, and tell IT if this screen comes back.");
    onDone(user);
  }
  return (
    <div className="login-wrap">
      <div className="login-brand">
        <div className="login-logo"><img src={LOGO_SRC} alt={ORG_NAME} /></div>
        <h1>{PORTAL_NAME}</h1>
        <p>Welcome. Please choose your own password before you continue.</p>
        <Credit light />
      </div>
      <form className="login-form" onSubmit={save}>
        <h2>Set a new password</h2>
        <p><small>You signed in with a temporary password. Choose a new one that only you know.</small></p>
        <PasswordField label="New password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" autoFocus />
        <PasswordField label="Confirm new password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />
        {error && <div className="login-error" role="alert"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M10 5.5v5.5M10 13.6v.9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg><div><strong>Could not save password</strong><span>{error}</span></div></div>}
        <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save and continue"}</button>
        <button type="button" className="link" onClick={() => supabase.auth.signOut()}>Sign out</button>
      </form>
    </div>
  );
}

// Every page has an address (#/projects, #/forms, ...) so the browser's Back and Forward buttons move between pages.
const TABS = ["audit", "reports", "notifications", "attendance", "requisitions", "finance", "finance-history", "leave", "signatures", "appraisals", "calendar", "myprogramme", "projects", "workplan", "risks", "dashboard", "frameworks", "indicators", "forms", "register", "complaints", "data", "approvals", "admin"];
const tabFromHash = () => {
  const t = window.location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  if (t === "travel") return "requisitions"; // the Travel page moved into Requisitions
  return TABS.includes(t) ? t : null;
};

export default function App() {
  return <ProjectProvider><Portal /></ProjectProvider>;
}

function Portal() {
  const { projectId: chosenProject, setProjectId, programme: chosenProgramme } = useProject();
  const [session, setSession] = useState(null);
  const [sessionChecked, setSessionChecked] = useState(false); // true once we know whether this browser is already signed in
  const [quickExit, setQuickExit] = useState(false); // "Sign in instead" on the quick clock screen
  const [profile, setProfile] = useState(null);
  const [tab, setTab] = useState(() => {
    try { return tabFromHash() || (sessionStorage.getItem("clockToken") ? "attendance" : sessionStorage.getItem("googleResult") ? "calendar" : "dashboard"); } catch { return tabFromHash() || "dashboard"; }
  });
  const [focus, setFocus] = useState(null);
  const [reload, setReload] = useState(0);
  // Menu groups the person has folded away (remembered on this device). The group holding the current page always stays open.
  const DEFAULT_FOLDED = ["My work", "M&E", "Finance", "Administration"];
  const [collapsed, setCollapsed] = useState(() => {
    try { return JSON.parse(localStorage.getItem("navCollapsed")) || DEFAULT_FOLDED; } catch { return DEFAULT_FOLDED; }
  });
  const toggleGroup = (label) => setCollapsed((c) => {
    const next = c.includes(label) ? c.filter((x) => x !== label) : [...c, label];
    try { localStorage.setItem("navCollapsed", JSON.stringify(next)); } catch { /* preference just will not be remembered */ }
    return next;
  });
  const [menuOpen, setMenuOpen] = useState(false); // phones only: the menu is folded behind a button
  useEffect(() => setMenuOpen(false), [tab, reload]);
  useQueue(); // sends form submissions saved offline as soon as there is signal
  // Changing the address adds a history entry; the hashchange listener below then shows that page.
  const navigate = (next) => { if (tabFromHash() === next) setTab(next); else window.location.hash = "/" + next; };
  const go = (next, projectId = null) => { setFocus(projectId); if (projectId) setProjectId(projectId); navigate(next); };
  // Clicking the page you are already on reloads it (it is shown again from scratch and fetches fresh data).
  const openTab = (id) => { if (id === tab) setReload((n) => n + 1); else navigate(id); };

  useEffect(() => {
    const onHash = () => { const t = tabFromHash(); if (t) setTab(t); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Keep the address in step with the page without adding history entries; signing in replaces the entry instead of stacking on top of it.
  useEffect(() => {
    if (session && tabFromHash() !== tab) window.history.replaceState(null, "", "#/" + tab);
  }, [tab, session]);

  // The menu scrolls on its own, so bring the current page's button into view (e.g. after following a link to a page lower down).
  useEffect(() => {
    const t = setTimeout(() => document.querySelector("aside nav button.on")?.scrollIntoView({ block: "nearest" }), 50);
    return () => clearTimeout(t);
  }, [tab, profile]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setSessionChecked(true); });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "SIGNED_OUT") { window.history.replaceState(null, "", window.location.pathname + window.location.search); setTab("dashboard"); }
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Ask the database, not the sign-in token, whether a password change is still required (an admin may have reset it since signing in).
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!session) return setPending(false);
    supabase.rpc("password_change_pending").then(({ data }) => setPending(data === true));
  }, [session?.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Project managers may read the audit entries of their own projects, so they get the Audit log page too.
  const [managesProject, setManagesProject] = useState(false);
  // Anyone who leads a programme or sits on its team gets the My programme page (schema_v56 adds the team).
  const [onProgramme, setOnProgramme] = useState(false);
  useEffect(() => {
    if (!session) return setOnProgramme(false);
    const id = session.user.id;
    Promise.all([
      supabase.from("programmes").select("id").eq("lead_id", id).limit(1),
      supabase.from("programme_members").select("programme_id").eq("user_id", id).limit(1),
    ]).then(([a, b]) => setOnProgramme((a.data || []).length > 0 || (b.error ? 0 : (b.data || []).length) > 0));
  }, [session?.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!session) return setManagesProject(false);
    const id = session.user.id;
    supabase.from("projects").select("id").or(`manager_id.eq.${id},created_by.eq.${id}`).limit(1)
      .then(({ data }) => setManagesProject((data || []).length > 0));
  }, [session?.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!session) return setProfile(null);
    // The person's own extra permissions (schema_v55.sql) travel with the profile, so every rule asked about their roles counts them.
    supabase.from("profiles").select("*").eq("id", session.user.id).single()
      .then(async ({ data }) => setProfile(data ? { ...data, extra_permissions: await loadMyExtras(session.user.id) } : data));
  }, [session]);

  // What each role may do is a table in the database (schema_v53.sql). Load it at sign-in, before any screen decides what to show.
  // If it cannot be read (the migration has not been run yet) the standard rules in roles.js are used.
  const [permsReady, setPermsReady] = useState(false);
  const [, setPermsVersion] = useState(0);
  useEffect(() => {
    if (!session) { clearPermissionTable(); setPermsReady(false); return; }
    let live = true;
    loadPermissions().then(() => { if (live) setPermsReady(true); });
    return () => { live = false; };
  }, [session?.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // After someone edits the matrix: load the table again and redraw every screen with the new rules.
  const refreshPermissions = async () => { await loadPermissions(); setPermsVersion((n) => n + 1); };

  // A phone that was set up for it, scanning the office QR code, clocks in without signing in.
  if (!session && !quickExit && canQuickClock()) {
    return sessionChecked ? <QuickClock onExit={() => setQuickExit(true)} /> : <LoadingScreen text="Checking this phone" />;
  }
  if (!session) return <Login />;
  // The lock lives in app_metadata (the person cannot edit it) and the database enforces it; the older user_metadata flag is still honoured for accounts not yet moved over.
  if (session.user.app_metadata?.must_change_password || session.user.user_metadata?.must_change_password || pending) {
    return <ChangePassword onDone={(user) => { setPending(false); setSession({ ...session, user }); }} />;
  }
  if (!profile || !permsReady) return <LoadingScreen text="Loading your profile" />;
  if (profile.active === false) {
    supabase.auth.signOut();
    return <p className="loading">This account has been deactivated. Contact IT.</p>;
  }

  const r = rolesOf(profile);   // all of this person's roles; every rule in roles.js accepts the list
  const groups = [
    ["Home", [["dashboard", "Dashboards"], ["notifications", "Notifications"]]],
    ["My work", [["attendance", "Attendance"], ["requisitions", "Requisitions"], ["leave", "Leave"], ["signatures", "Signature & stamps"], ["appraisals", "Appraisals"], ["calendar", "Calendar"], ["complaints", "Complaints & feedback"]]],
    ["M&E", [
      ...(onProgramme || canDeleteProjects(profile) ? [["myprogramme", "My programme"]] : []),
      ["projects", "Projects"],
      ["workplan", "Workplan"],
      ["risks", "Risks & learning"],
      ["frameworks", "Frameworks"],
      ["indicators", "Indicators"],
      ["forms", "Forms"],
      ...(can.useRegister(r) ? [["register", "Beneficiaries & cases"]] : []),
      ["data", "Data table"],
      ["approvals", "Approvals & portfolio"],
      ["reports", "Reports"],
    ]],
    ...(can.viewFinance(r) ? [["Finance", [["finance", "Requisitions to approve"], ["finance-history", "Requisition history"]]]] : []),
    ...(canAssign(profile) || can.manageRoles(r) || can.viewAudit(r) || managesProject ? [["Administration", [...(canAssign(profile) || can.manageRoles(r) ? [["admin", "Admin"]] : []), ...(can.viewAudit(r) || managesProject ? [["audit", "Audit log"]] : [])]]] : []),
  ];

  const allowed = groups.flatMap(([, items]) => items.map((x) => x[0]));
  const current = allowed.includes(tab) ? tab : "dashboard";

  return (
    <NotificationsProvider userId={profile.id}>
    <div className="shell">
      <IdleLogout />
      <NotificationToasts go={go} />
      <a className="skip" href="#content" onClick={(e) => { e.preventDefault(); document.getElementById("content")?.focus(); }}>Skip to content</a>
      <aside className={menuOpen ? "open" : ""}>
        <div className="brand">
          <div className="brand-logo"><img src={LOGO_SRC} alt={ORG_NAME} /></div>
          <small>{PORTAL_NAME}</small>
          <button type="button" className="menu-toggle" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>{menuOpen ? "Close" : "Menu"}</button>
        </div>
        <nav>
          {groups.map(([label, items]) => {
            const shut = collapsed.includes(label) && !items.some(([id]) => id === current);
            return (
            <div className="group" key={label}>
              <button type="button" className="group-toggle" aria-expanded={!shut} onClick={() => toggleGroup(label)}>
                {label}<span aria-hidden="true">{shut ? "\u25B8" : "\u25BE"}</span>
              </button>
              {!shut && items.map(([id, text, soon]) => soon ? (
                <button key={id} className="soon" disabled title="Coming in a later step">
                  <Icon name={id} />{text}<small>Soon</small>
                </button>
              ) : (
                <button key={id} className={current === id ? "on" : ""} aria-current={current === id ? "page" : undefined} title={current === id ? "Click to reload this page" : undefined} onClick={() => openTab(id)}>
                  <Icon name={id} />{text}{id === "notifications" && <UnreadBadge />}
                </button>
              ))}
            </div>
            );
          })}
        </nav>
        <Credit light />
      </aside>
      <main key={reload} id="content" tabIndex={-1}>
        <header className="topbar">
          <div className="avatar">{initials(profile.full_name)}</div>
          <div className="me-text"><strong>{profile.full_name}</strong><small title={labelsFor(r)}>{labelsFor(r)}</small></div>
          <button className="ghost" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </header>
        <ProjectBar page={current} />
        <PageLinks page={current} pages={new Map(groups.flatMap(([, items]) => items))} onFollow={() => setFocus(null)} />
        <Suspense fallback={<div className="page-loading"><Spinner small /><span>Loading page</span></div>}>
        {NEEDS_PROJECT.includes(current) && !chosenProject && !(current === "frameworks" && chosenProgramme && chosenProgramme.id !== "none") ? <ChoosePrompt what={NEEDS_WHAT[current]} /> : <>
        {current === "attendance" && <Attendance profile={profile} approver={can.approveRequests(r)} reviewer={can.viewAllHours(r)} corrector={can.correctAttendance(r)} manager={can.manageAttendance(r)} />}
        {current === "requisitions" && <Requisitions profile={profile} reviewer={can.viewCosts(r) || can.viewFinance(r)} />}
        {current === "finance" && can.viewFinance(r) && <Finance profile={profile} role={r} />}
        {current === "finance-history" && can.viewFinance(r) && <FinanceHistory />}
        {current === "leave" && <Leave profile={profile} reviewer={can.approveRequests(r)} />}
        {current === "signatures" && <Signatures profile={profile} canManage={can.manageStamps(r)} />}
        {current === "appraisals" && <Appraisals profile={profile} isED={can.manageAppraisals(r)} />}
        {current === "calendar" && <Calendar profile={profile} reviewer={can.approveRequests(r)} />}
        {current === "myprogramme" && <MyProgramme userId={profile.id} seesAll={canDeleteProjects(profile)} go={go} />}
        {current === "projects" && <Projects canSeeCosts={can.viewCosts(r)} canCreate={canCreateProjects(profile)} canDelete={canDeleteProjects(profile)} canImport={can.editFrameworks(r)} canRecordSpend={can.recordSpend(r)} go={go} userId={profile.id} seesAll={canAssign(profile)} />}
        {current === "forms" && <Forms canManage={can.manageForms(r)} />}
        {current === "complaints" && <Complaints profile={profile} />}
        {current === "register" && can.useRegister(r) && <Register profile={profile} />}
        {current === "data" && <Data canViewAll={can.viewData(r)} profile={profile} canDelete={can.approveIndicators(r)} />}
        {current === "approvals" && <Approvals approver={can.approveIndicators(r)} canSeeCosts={can.viewCosts(r)} canLock={can.lockPeriods(r)} canUnlock={can.unlockPeriods(r)} />}
        {current === "risks" && <RisksLearning key={focus} profile={profile} initialProjectId={focus} />}
        {current === "workplan" && <Workplan key={focus} canEdit={can.editFrameworks(r)} initialProjectId={focus} />}
        {current === "frameworks" && <Frameworks key={focus} canEdit={can.editFrameworks(r)} canSignoff={can.signoffFrameworks(r)} myId={profile.id} initialProjectId={focus} />}
        {current === "indicators" && <Indicators reviewer={can.approveIndicators(r)} profile={profile} canManage={can.editFrameworks(r)} canDelete={can.admin(r)} />}
        {current === "notifications" && <Notifications profile={profile} go={go} isIT={can.admin(r)} />}
        {current === "reports" && <Reports profile={profile} canSeeCosts={can.viewCosts(r)} go={go} />}
        {current === "dashboard" && <Dashboard reviewer={can.viewCosts(r)} go={go} canAdmin={can.admin(r)} canEditPlan={can.editFrameworks(r)} />}
        {current === "audit" && (can.viewAudit(r) || managesProject) && <AuditLog />}
        {current === "admin" && (canAssign(profile) || can.manageRoles(r)) && <Admin me={profile} isAdmin={can.admin(r)} canInvite={canAssign(profile)} canManageRoles={can.manageRoles(r)} onPermissionsChanged={refreshPermissions} />}
        </>}
        </Suspense>
      </main>
    </div>
    </NotificationsProvider>
  );
}