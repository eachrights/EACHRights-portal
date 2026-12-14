import { useEffect, useState } from "react";
import { reportsWaiting } from "../lib/signatures.js";

const WHAT = { reviewed: "Needs your review", approved: "Needs your approval", prepared: "Figures changed: needs your signature again" };

// The reports that are waiting for the signed-in person's signature. Opening one generates the same report again, so its
// signatures are there. Shows nothing when nothing is waiting. `tick` changes after any signature, to refresh the list.
export default function ReportsWaiting({ tick, onOpen }) {
  const [list, setList] = useState([]);
  useEffect(() => { let live = true; reportsWaiting().then((l) => { if (live) setList(l); }); return () => { live = false; }; }, [tick]);
  if (!list.length) return null;
  return (
    <div className="card report-waiting no-print">
      <h3 style={{ marginTop: 0 }}>Waiting for you ({list.length})</h3>
      <ul>
        {list.map((w) => (
          <li key={w.report_key}>
            <div><b>{w.title}</b><br /><small>{WHAT[w.next_step] || "Needs your signature"}{w.prepared_by_name ? ` · prepared by ${w.prepared_by_name}` : ""}</small></div>
            <button onClick={() => onOpen(w.filters || {})}>Open</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
