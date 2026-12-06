import { useEffect, useState, useCallback } from "react";
import { supabase } from "../supabaseClient";
import { findLock } from "./lockLookup";

// Which reporting periods are signed off and locked (schema_v31). The database refuses changes inside a locked
// period; this just lets the screens say so and hide the buttons that cannot work.
// If the step has not been run yet, nothing is treated as locked.
export function useLocks() {
  const [locks, setLocks] = useState([]);
  const load = useCallback(() => {
    supabase.from("reporting_periods").select("id, project_id, period_start, period_end, label, locked_by_name, locked_at")
      .eq("status", "locked").then(({ data, error }) => setLocks(error ? [] : data || []));
  }, []);
  useEffect(() => { load(); }, [load]);
  const lockOf = (projectId, day) => findLock(locks, projectId, day);
  return { locks, lockOf, reloadLocks: load };
}
