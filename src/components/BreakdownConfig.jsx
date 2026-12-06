import { useState } from "react";
import { PRESETS, crossKey, crossLabel, crossOptions, isCross, slug, splitOptions, syncCross } from "../lib/disaggregation";

// Choose which breakdowns an indicator is reported by, and the groups in each.
// A grid (for example sex by age group) is made from two of the lists and lets staff enter one number per cell.
export default function BreakdownConfig({ config, onChange }) {
  const [custom, setCustom] = useState("");
  const [rowKey, setRowKey] = useState("");
  const [colKey, setColKey] = useState("");
  const commit = (c) => onChange(syncCross(c)); // grids follow the lists they are made from
  const simple = config.filter((d) => !isCross(d));
  const grids = config.filter(isCross);
  const find = (key) => simple.find((d) => d.key === key);
  const toggle = (p) => commit(find(p.key) ? config.filter((d) => d.key !== p.key) : [...config, { ...p }]);
  const setOptions = (key, text) => commit(config.map((d) => (d.key === key ? { ...d, options: splitOptions(text), _text: text } : d)));
  const addCustom = () => {
    const label = custom.trim(); const key = slug(label);
    if (!label || !key || config.some((d) => d.key === key)) return;
    commit([...config, { key, label, options: [] }]); setCustom("");
  };
  const extra = simple.filter((d) => !PRESETS.some((p) => p.key === d.key));

  const ready = simple.filter((d) => d.options.length > 0);
  const rk = rowKey && ready.some((d) => d.key === rowKey) ? rowKey : (ready.find((d) => d.key === "sex") || ready[0])?.key || "";
  const ck = colKey && colKey !== rk && ready.some((d) => d.key === colKey) ? colKey : (ready.find((d) => d.key === "age" && d.key !== rk) || ready.find((d) => d.key !== rk))?.key || "";
  const gridA = ready.find((d) => d.key === rk), gridB = ready.find((d) => d.key === ck);
  const gridKey = gridA && gridB ? crossKey(gridA, gridB) : "";
  const addGrid = () => {
    if (!gridA || !gridB || config.some((d) => d.key === gridKey)) return;
    commit([...config, { key: gridKey, label: crossLabel(gridA, gridB), cross: [gridA.key, gridB.key], options: crossOptions(gridA, gridB) }]);
  };

  return (
    <div className="wide breakdown-config">
      <strong>Breakdown groups</strong> <small>Tick the breakdowns staff must be able to enter for this indicator, and list the groups separated by commas.</small>
      {[...PRESETS.map((p) => ({ p, on: !!find(p.key) })), ...extra.map((d) => ({ p: d, on: true }))].map(({ p, on }) => {
        const d = find(p.key);
        return (
          <div key={p.key} className="breakdown-row">
            <label className="inline"><input type="checkbox" checked={on} onChange={() => (PRESETS.some((x) => x.key === p.key) ? toggle(p) : commit(config.filter((x) => x.key !== p.key)))} />{p.label}</label>
            {on && <input placeholder={p.key === "location" ? "Sub-counties, wards or sites, e.g. Kilifi North, Malindi" : "Groups, separated by commas"} value={d._text ?? d.options.join(", ")} onChange={(e) => setOptions(p.key, e.target.value)} />}
          </div>
        );
      })}
      <div className="breakdown-row">
        <input placeholder="Another breakdown, e.g. Refugee status" value={custom} onChange={(e) => setCustom(e.target.value)} />
        <button type="button" className="ghost" onClick={addCustom} disabled={!custom.trim()}>Add</button>
      </div>

      <div className="breakdown-grids">
        <strong>Grids</strong> <small>A grid asks for one number per combination, such as each sex within each age group. The plain lists it is made from are filled in automatically.</small>
        {grids.map((g) => (
          <div key={g.key} className="breakdown-row">
            <span>{g.label} <small>({g.options.length} cells)</small></span>
            <button type="button" className="ghost" onClick={() => commit(config.filter((x) => x.key !== g.key))}>Remove grid</button>
          </div>
        ))}
        {ready.length < 2 ? <p><small>Add at least two breakdowns with groups to make a grid.</small></p> : (
          <div className="breakdown-row">
            <label>Rows<select value={rk} onChange={(e) => setRowKey(e.target.value)}>{ready.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</select></label>
            <label>Columns<select value={ck} onChange={(e) => setColKey(e.target.value)}>{ready.filter((d) => d.key !== rk).map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</select></label>
            <button type="button" className="ghost" onClick={addGrid} disabled={!gridA || !gridB || config.some((d) => d.key === gridKey)}>Add grid</button>
          </div>
        )}
      </div>
    </div>
  );
}
