import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabaseClient";

// One project choice for the whole portal. Pages read it with useProject() instead of keeping their own picker.
// "" means "All projects". The choice is remembered in this browser between visits.
// A programme can be chosen above the project (schema_v47): it narrows "All projects" to that programme's projects.
// "none" is the programme choice for projects that have no programme.
const KEY = "portalProjectId";
const PKEY = "portalProgrammeId";
export const NO_PROGRAMME = "none";
const ProjectContext = createContext({
  projects: [], scopeProjects: [], programmes: [], programmeId: "", programme: null, scopeIds: null, inProgramme: () => true, setProgrammeId: () => {}, isLeadOf: () => false,
  projectId: "", project: null, setProjectId: () => {}, loading: true, error: "",
});

const readSaved = (k) => () => { try { return localStorage.getItem(k) || ""; } catch { return ""; } };
const save = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* storage unavailable: the choice just is not remembered */ } };
const inProg = (p, pg) => !pg || (pg === NO_PROGRAMME ? !p.programme_id : p.programme_id === pg);

// programme_id exists only after schema_v47; before that, load the projects without it.
async function fetchProjects() {
  const r = await supabase.from("projects").select("id, code, name, programme_id").order("code");
  if (r.error && /programme_id/i.test(r.error.message || "")) return supabase.from("projects").select("id, code, name").order("code");
  return r;
}

export function ProjectProvider({ children }) {
  const [projects, setProjects] = useState([]);
  const [programmes, setProgrammes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [projectId, setId] = useState(readSaved(KEY));
  const [programmeId, setPid] = useState(readSaved(PKEY));
  const projectsRef = useRef(projects), projectIdRef = useRef(projectId), programmeIdRef = useRef(programmeId);
  projectsRef.current = projects; projectIdRef.current = projectId; programmeIdRef.current = programmeId;

  // Who is signed in. The project list is fetched only for a signed-in person and again whenever that changes;
  // fetching before sign-in runs as the anonymous role and fails with "permission denied for table projects".
  const [userId, setUserId] = useState(null);
  const [managed, setManaged] = useState([]);   // programmes where this person is a manager on the team
  const [authReady, setAuthReady] = useState(false);
  const [tick, setTick] = useState(0);   // bumped when the session token is renewed, so the list is fetched again with the fresh token
  useEffect(() => {
    let live = true;
    supabase.auth.getSession().then(({ data }) => { if (!live) return; setUserId(data.session?.user?.id || null); setAuthReady(true); });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setUserId(s?.user?.id || null); setAuthReady(true);
      if (event === "TOKEN_REFRESHED" || event === "SIGNED_IN") setTick((n) => n + 1);
    });
    return () => { live = false; sub.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!authReady) return undefined;
    if (!userId) { setProjects([]); setProgrammes([]); setManaged([]); setError(""); setLoading(false); return undefined; }
    let live = true, timer = null;
    setLoading(true);
    // A request sent while the sign-in token is still being renewed runs as the anonymous role and is refused with
    // "permission denied". That is temporary, so try again a few times before showing an error.
    const denied = (err) => err && (err.code === "42501" || /permission denied|JWT/i.test(err.message || ""));
    const load = (attempt) => {
      Promise.all([fetchProjects(), supabase.from("programmes").select("id, name, lead_id").order("sort_order").order("name"), supabase.from("programme_members").select("programme_id").eq("user_id", userId).eq("role", "manager")]).then(([{ data, error: err }, pr, mg]) => {
        if (!live) return;
        if (denied(err) && attempt < 4) { timer = setTimeout(() => load(attempt + 1), 1200 * (attempt + 1)); return; }
        setError(err ? err.message : "");   // an access-rule or network problem must not look like "no projects"
        const list = data || [];
        const plist = pr.error ? [] : (pr.data || []);   // before schema_v47 there are no programmes and the bar shows none
        setProjects(list);
        setProgrammes(plist);
        setManaged(mg.error ? [] : (mg.data || []).map((x) => x.programme_id));   // before schema_v56 there is no programme team
        setLoading(false);
        // Forget a saved project or programme that no longer exists or that this person cannot see.
        setId((cur) => (cur && !list.some((p) => p.id === cur) ? "" : cur));
        setPid((cur) => (cur && cur !== NO_PROGRAMME && !plist.some((p) => p.id === cur) ? "" : cur));
      });
    };
    load(0);
    return () => { live = false; clearTimeout(timer); };
  }, [authReady, userId, tick]);

  // Choosing a project outside the programme now in force moves the programme to that project's own, so the two never disagree.
  const setProjectId = useCallback((id) => {
    setId(id || "");
    save(KEY, id || "");
    if (!id) return;
    const p = projectsRef.current.find((x) => x.id === id);
    const pg = programmeIdRef.current;
    if (p && pg && !inProg(p, pg)) { const next = p.programme_id || ""; setPid(next); save(PKEY, next); }
  }, []);

  // Choosing a programme drops a chosen project that is not in it.
  const setProgrammeId = useCallback((id) => {
    const next = id || "";
    setPid(next); save(PKEY, next);
    const cur = projectsRef.current.find((x) => x.id === projectIdRef.current);
    if (cur && next && !inProg(cur, next)) setProjectId("");
  }, [setProjectId]);

  const inProgramme = useCallback((p) => inProg(p, programmeId), [programmeId]);
  // Is the signed-in person the lead of this programme? Leads can edit their programme's results (schema_v51).
  // Managers on the programme team have the same rights as the lead (schema_v56).
  const isLeadOf = useCallback((pid) => !!pid && !!userId && (programmes.find((x) => x.id === pid)?.lead_id === userId || managed.includes(pid)), [programmes, userId, managed]);

  const value = useMemo(() => {
    const scopeProjects = programmeId ? projects.filter((p) => inProg(p, programmeId)) : projects;
    const programme = programmeId === NO_PROGRAMME ? { id: NO_PROGRAMME, name: "Projects with no programme" } : programmes.find((p) => p.id === programmeId) || null;
    return {
      projects, scopeProjects, programmes, programmeId, programme, inProgramme, setProgrammeId, isLeadOf,
      scopeIds: programmeId ? scopeProjects.map((p) => p.id) : null,   // null means no programme narrowing
      projectId, project: projects.find((p) => p.id === projectId) || null, setProjectId, loading, error,
    };
  }, [projects, programmes, programmeId, inProgramme, setProgrammeId, isLeadOf, projectId, setProjectId, loading, error]);
  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}

export const useProject = () => useContext(ProjectContext);
