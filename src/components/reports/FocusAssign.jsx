import { useState } from "react";
import { FOCUS_AREAS, setFocusArea } from "../../lib/annualReport.js";

export default function FocusAssign({ items }) {
  const [areas, setAreas] = useState(() => Object.fromEntries(items.map((x) => [x.id, x.area])));
  const [error, setError] = useState("");
  async function change(id, area) {
    const before = areas[id];
    setAreas((a) => ({ ...a, [id]: area })); setError("");
    const err = await setFocusArea(id, area);
    if (err) { setAreas((a) => ({ ...a, [id]: before })); setError(err); }
  }
  return (
    <details className="card no-print">
      <summary>Assign indicators to focus areas</summary>
      <p><small>Save your draft first, then generate the report again to see changes in its tables.</small></p>
      {error && <p className="notice warn-note">{error}</p>}
      {items.map((x) => (
        <label key={x.id} style={{ display: "block", marginBottom: ".5rem" }}>{x.label}
          <select value={areas[x.id]} onChange={(e) => change(x.id, Number(e.target.value))}>
            <option value={0}>Not assigned</option>
            {FOCUS_AREAS.map(([n, name]) => <option key={n} value={n}>{n}. {name}</option>)}
          </select>
        </label>
      ))}
    </details>
  );
}
