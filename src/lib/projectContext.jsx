import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";

// One project choice for the whole portal. Pages read it with useProject() instead of keeping their own picker.
// "" means "All projects". The choice is remembered in this browser between visits.
const KEY = "portalProjectId";
const ProjectContext = createContext({ projects: [], projectId: "", project: null, setProjectId: () => {}, loading: true, error: "" });

const readSaved = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };

export function ProjectProvider({ children }) {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [projectId, setId] = useState(readSaved);

  // Who is signed in. The project list is fetched only for a signed-in person and again whenever that changes;
  // fetching before sign-in runs as the anonymous role and fails with "permission denied for table projects".
  const [userId, setUserId] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  useEffect(() => {
    let live = true;
    supabase.auth.getSession().then(({ data }) => { if (!live) return; setUserId(data.session?.user?.id || null); setAuthReady(true); });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => { setUserId(s?.user?.id || null); setAuthReady(true); });
    return () => { live = false; sub.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!authReady) return undefined;
    if (!userId) { setProjects([]); setError(""); setLoading(false); return undefined; }
    let live = true;
    setLoading(true);
    supabase.from("projects").select("id, code, name").order("code").then(({ data, error: err }) => {
      if (!live) return;
      setError(err ? err.message : "");   // an access-rule or network problem must not look like "no projects"
      const list = data || [];
      setProjects(list);
      setLoading(false);
      // Forget a saved project that no longer exists or that this person cannot see.
      setId((cur) => (cur && !list.some((p) => p.id === cur) ? "" : cur));
    });
    return () => { live = false; };
  }, [authReady, userId]);

  const setProjectId = useCallback((id) => {
    setId(id || "");
    try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch { /* storage unavailable: the choice just is not remembered */ }
  }, []);

  const value = useMemo(
    () => ({ projects, projectId, project: projects.find((p) => p.id === projectId) || null, setProjectId, loading, error }),
    [projects, projectId, setProjectId, loading, error]
  );
  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}

export const useProject = () => useContext(ProjectContext);