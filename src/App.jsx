import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import { ORG_NAME, PORTAL_NAME, LOGO_SRC } from "./config";
import { ROLE_LABELS, can, canAssign, canCreateProjects, canDeleteProjects } from "./roles";
import Attendance from "./pages/Attendance.jsx";
import Travel from "./pages/Travel.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import Leave from "./pages/Leave.jsx";
import Expenses from "./pages/Expenses.jsx";
import Indicators from "./pages/Indicators.jsx";
import Admin from "./pages/Admin.jsx";
import Frameworks from "./pages/Frameworks.jsx";
import Projects from "./pages/Projects.jsx";
import Forms from "./pages/Forms.jsx";
import Data from "./pages/Data.jsx";
import Approvals from "./pages/Approvals.jsx";
import Workplan from "./pages/Workplan.jsx";
import Calendar from "./pages/Calendar.jsx";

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
  travel: <path d="M3 11l18-7-7 18-2-8-9-3z" />,
  leave: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  expenses: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></>,
  indicators: <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />,
  frameworks: <><circle cx="12" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="19" r="2" /><path d="M12 7v4M12 11H6v6M12 11h6v6" /></>,
  projects: <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z" />,
  forms: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  data: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 4v16" /></>,
  approvals: <path d="M5 12l4 4 10-10" />,
  workplan: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M8 13h5M8 16.5h8" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4M9 15l2 2 4-4" /></>,
  dashboard: <><rect x="3" y="3" width="8" height="8" rx="1" /><rect x="13" y="3" width="8" height="5" rx="1" /><rect x="13" y="10" width="8" height="11" rx="1" /><rect x="3" y="13" width="8" height="8" rx="1" /></>,
  admin: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />,
};
const Icon = ({ name }) => (
  <svg className="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {ICONS[name]}
  </svg>
);

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  async function signIn(e) {
    e.preventDefault();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setPassword(""); // never keep the typed password around after the attempt
    if (error) setError(error.message);
  }
  return (
    <div className="login-wrap">
      <div className="login-brand">
        <div className="login-logo"><img src={LOGO_SRC} alt={ORG_NAME} /></div>
        <h1>{PORTAL_NAME}</h1>
        <p>Time, travel, leave, and programme results in one place.</p>
      </div>
      <form className="login-form" onSubmit={signIn} autoComplete="off">
        <h2>Sign in</h2>
        <label>Work email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></label>
        {error && <p className="error">{error}</p>}
        <button type="submit">Sign in</button>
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
    setBusy(false);
    if (error) return setError(error.message);
    onDone(data.user);
  }
  return (
    <div className="login-wrap">
      <div className="login-brand">
        <div className="login-logo"><img src={LOGO_SRC} alt={ORG_NAME} /></div>
        <h1>{PORTAL_NAME}</h1>
        <p>Welcome. Please choose your own password before you continue.</p>
      </div>
      <form className="login-form" onSubmit={save}>
        <h2>Set a new password</h2>
        <p><small>You signed in with a temporary password. Choose a new one that only you know.</small></p>
        <label>New password<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" autoFocus /></label>
        <label>Confirm new password<input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" /></label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save and continue"}</button>
        <button type="button" className="link" onClick={() => supabase.auth.signOut()}>Sign out</button>
      </form>
    </div>
  );
}

// Every page has an address (#/projects, #/forms, ...) so the browser's Back and Forward buttons move between pages.
const TABS = ["attendance", "travel", "leave", "calendar", "expenses", "projects", "workplan", "dashboard", "frameworks", "indicators", "forms", "data", "approvals", "admin"];
const tabFromHash = () => {
  const t = window.location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  return TABS.includes(t) ? t : null;
};

export default function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [tab, setTab] = useState(() => {
    try { return tabFromHash() || (sessionStorage.getItem("googleResult") ? "calendar" : "dashboard"); } catch { return tabFromHash() || "dashboard"; }
  });
  const [focus, setFocus] = useState(null);
  const [reload, setReload] = useState(0);
  // Changing the address adds a history entry; the hashchange listener below then shows that page.
  const navigate = (next) => { if (tabFromHash() === next) setTab(next); else window.location.hash = "/" + next; };
  const go = (next, projectId = null) => { setFocus(projectId); navigate(next); };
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

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "SIGNED_OUT") { window.history.replaceState(null, "", window.location.pathname + window.location.search); setTab("dashboard"); }
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return setProfile(null);
    supabase.from("profiles").select("*").eq("id", session.user.id).single()
      .then(({ data }) => setProfile(data));
  }, [session]);

  if (!session) return <Login />;
  if (session.user.user_metadata?.must_change_password) {
    return <ChangePassword onDone={(user) => setSession({ ...session, user })} />;
  }
  if (!profile) return <p className="loading">Loading your profile…</p>;
  if (profile.active === false) {
    supabase.auth.signOut();
    return <p className="loading">This account has been deactivated. Contact IT.</p>;
  }

  const r = profile.role;
  const groups = [
    ["Home", [["dashboard", "Dashboards"]]],
    ["My work", [["attendance", "Attendance"], ["travel", "Travel"], ["leave", "Leave"], ["calendar", "Calendar"], ["expenses", "Expenses"]]],
    ["M&E", [
      ["projects", "Projects"],
      ["workplan", "Workplan"],
      ["frameworks", "Frameworks"],
      ["indicators", "Indicators"],
      ["forms", "Forms"],
      ["data", "Data table"],
      ["approvals", "Approvals & portfolio"],
    ]],
    ...(canAssign(profile) ? [["Administration", [["admin", "Admin"]]]] : []),
  ];

  const allowed = groups.flatMap(([, items]) => items.map((x) => x[0]));
  const current = allowed.includes(tab) ? tab : "dashboard";

  return (
    <div className="shell">
      <aside>
        <div className="brand">
          <div className="brand-logo"><img src={LOGO_SRC} alt={ORG_NAME} /></div>
          <small>{PORTAL_NAME}</small>
        </div>
        <nav>
          {groups.map(([label, items]) => (
            <div className="group" key={label}>
              <span className="group-label">{label}</span>
              {items.map(([id, text, soon]) => soon ? (
                <button key={id} className="soon" disabled title="Coming in a later step">
                  <Icon name={id} />{text}<small>Soon</small>
                </button>
              ) : (
                <button key={id} className={current === id ? "on" : ""} aria-current={current === id ? "page" : undefined} title={current === id ? "Click to reload this page" : undefined} onClick={() => openTab(id)}>
                  <Icon name={id} />{text}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="me">
          <div className="avatar">{initials(profile.full_name)}</div>
          <div className="me-text"><strong>{profile.full_name}</strong><small>{ROLE_LABELS[profile.role] || profile.role}</small></div>
          <button className="link" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </aside>
      <main key={reload}>
        {current === "attendance" && <Attendance profile={profile} approver={can.approveRequests(r)} reviewer={can.viewAllHours(r)} corrector={can.correctAttendance(r)} manager={can.manageAttendance(r)} />}
        {current === "travel" && <Travel profile={profile} reviewer={can.viewCosts(r)} approver={can.approveRequests(r)} />}
        {current === "leave" && <Leave profile={profile} reviewer={can.approveRequests(r)} />}
        {current === "calendar" && <Calendar profile={profile} reviewer={can.approveRequests(r)} />}
        {current === "expenses" && <Expenses profile={profile} reviewer={can.viewCosts(r)} approver={can.approveExpenses(r)} />}
        {current === "projects" && <Projects canSeeCosts={can.viewCosts(r)} canCreate={canCreateProjects(profile)} canDelete={canDeleteProjects(profile)} canImport={can.editFrameworks(r)} go={go} />}
        {current === "forms" && <Forms canManage={can.manageForms(r)} />}
        {current === "data" && <Data canViewAll={can.viewData(r)} profile={profile} canDelete={can.approveIndicators(r)} />}
        {current === "approvals" && <Approvals approver={can.approveIndicators(r)} canSeeCosts={can.viewCosts(r)} />}
        {current === "workplan" && <Workplan key={focus} canEdit={can.editFrameworks(r)} initialProjectId={focus} />}
        {current === "frameworks" && <Frameworks key={focus} canEdit={can.editFrameworks(r)} canSignoff={can.signoffFrameworks(r)} myId={profile.id} initialProjectId={focus} />}
        {current === "indicators" && <Indicators reviewer={can.approveIndicators(r)} profile={profile} canManage={can.editFrameworks(r)} canDelete={can.admin(r)} />}
        {current === "dashboard" && <Dashboard reviewer={can.viewCosts(r)} go={go} canAdmin={can.admin(r)} canEditPlan={can.editFrameworks(r)} />}
        {current === "admin" && canAssign(profile) && <Admin me={profile} isAdmin={can.admin(r)} />}
      </main>
    </div>
  );
}
