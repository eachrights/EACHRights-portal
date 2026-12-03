import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";

// Pick indicators from the donor's library instead of writing them from scratch.
// The chosen entries become project indicators, linked to the framework item the person opened this from.
export default function LibraryPicker({ project, node, existingCodes, onDone, onCancel }) {
  const [donor, setDonor] = useState(null);
  const [lib, setLib] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [q, setQ] = useState("");
  const [coreOnly, setCoreOnly] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      if (!project.donor_id) return setLib([]);
      const [d, l] = await Promise.all([
        supabase.from("donors").select("*").eq("id", project.donor_id).single(),
        supabase.from("donor_indicators").select("*").eq("donor_id", project.donor_id).order("code"),
      ]);
      setDonor(d.data); setLib(l.data || []);
    })();
  }, [project.id]);

  const groups = useMemo(() => {
    const m = new Map();
    (lib || []).filter((x) => (!coreOnly || x.is_core) && (`${x.code} ${x.definition} ${x.group_name}`).toLowerCase().includes(q.toLowerCase()))
      .forEach((x) => { if (!m.has(x.group_name)) m.set(x.group_name, []); m.get(x.group_name).push(x); });
    return [...m.entries()];
  }, [lib, q, coreOnly]);

  const toggle = (id) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function add() {
    setBusy(true); setError("");
    const chosen = lib.filter((x) => picked.has(x.id));
    const { error } = await supabase.from("indicators").insert(chosen.map((x) => ({
      project_id: project.id, framework_node_id: node?.id || null, code: x.code, donor_indicator_id: x.id,
      name: `${x.code}: ${x.definition}`.slice(0, 300), aggregation: "sum", frequency: "biannual",
    })));
    if (error) { setBusy(false); return setError(explain(error)); }
    // start each reference sheet with the donor's definition, so it is never empty
    const { data: rows } = await supabase.from("indicators").select("id, donor_indicator_id").eq("project_id", project.id).in("donor_indicator_id", chosen.map((x) => x.id));
    await supabase.from("indicator_reference_sheets").upsert((rows || []).map((r) => ({ indicator_id: r.id, definition: chosen.find((c) => c.id === r.donor_indicator_id)?.definition })));
    setBusy(false);
    onDone(`${chosen.length} indicator${chosen.length === 1 ? "" : "s"} added${node ? ` under ${node.code || node.title}` : ""}.`);
  }

  if (lib === null) return <div className="card">Loading the indicator library…</div>;
  if (!project.donor_id || lib.length === 0) return (
    <div className="card"><p>This project's donor has no indicator library in the portal, so indicators are added by IT under Admin, Indicators.</p><button className="ghost" onClick={onCancel}>Close</button></div>
  );
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Pick from {donor?.name}'s indicator library{node ? ` for ${node.code} ${node.title}` : ""}</h3>
      {donor?.library_only && <p><small>{donor.name} only accepts indicators from this list{donor.own_code_prefix ? ` (plus your own, coded ${donor.own_code_prefix}…)` : ""}.</small></p>}
      <div className="row">
        <input style={{ flex: 1 }} placeholder="Search by code or wording" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="check"><input type="checkbox" checked={coreOnly} onChange={(e) => setCoreOnly(e.target.checked)} /> Core only</label>
      </div>
      <div className="library">
        {groups.map(([g, items]) => (
          <div key={g}>
            <div className="lib-group">{g}</div>
            {items.map((x) => {
              const have = existingCodes.has(x.code);
              return (
                <label key={x.id} className={"lib-item" + (have ? " have" : "")}>
                  <input type="checkbox" disabled={have} checked={picked.has(x.id)} onChange={() => toggle(x.id)} />
                  <span><strong>{x.code}</strong> {x.is_core && <span className="tag approved">Core</span>} {have && <small>already in this project</small>}<br />{x.definition}</span>
                </label>
              );
            })}
          </div>
        ))}
        {groups.length === 0 && <p className="empty">Nothing matches.</p>}
      </div>
      {error && <p className="error">{error}</p>}
      <p className="row">
        <button disabled={busy || picked.size === 0} onClick={add}>Add {picked.size || ""} selected</button>
        <button className="ghost" onClick={onCancel}>Cancel</button>
      </p>
    </div>
  );
}
