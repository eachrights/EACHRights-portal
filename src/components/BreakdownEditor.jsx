import { dimSum, gridOf, isCross, SEP, touched, withMarginals } from "../lib/disaggregation";

// Entry grid for one value: one box per group in each dimension, with a running total that must match the value.
// A grid (for example sex by age group) has a box per cell. When a grid is filled in, the plain lists it is made from
// (Sex, Age group) are worked out from it, so the same numbers are never typed twice.
export default function BreakdownEditor({ config, value, breakdown, onChange }) {
  const covered = new Set(config.filter((d) => isCross(d) && touched(breakdown?.[d.key])).flatMap((d) => d.cross));

  function setCell(dim, option, raw) {
    const next = { ...breakdown, [dim.key]: { ...(breakdown?.[dim.key] || {}), [option]: raw === "" ? "" : Number(raw) } };
    if (!isCross(dim)) return onChange(next);
    if (!touched(next[dim.key])) { dim.cross.forEach((k) => { next[k] = {}; }); return onChange(next); }
    onChange(withMarginals(config, next));
  }
  const status = (d) => {
    const sum = dimSum(breakdown?.[d.key]);
    const t = touched(breakdown?.[d.key]);
    const ok = !t || sum === Number(value);
    return t && <small className={ok ? "breakdown-ok" : "breakdown-bad"}>Adds up to {sum}{ok ? " ✓" : `, value is ${value === "" ? "empty" : value}`}</small>;
  };

  return (
    <div className="breakdown-editor wide">
      <p><small>Break the value down by group. Each list must add up to the value; leave a list empty to skip it. The first list you fill also sets the value.{config.some(isCross) ? " A grid fills in the lists it is made from." : ""}</small></p>
      {config.map((d) => {
        if (isCross(d)) {
          const src = gridOf(config, d);
          if (!src) return null;
          const g = breakdown?.[d.key] || {};
          const n = (r, c) => Number(g[`${r}${SEP}${c}`] || 0);
          return (
            <fieldset key={d.key} className="breakdown-dim">
              <legend>{d.label}</legend>
              <div className="scroll">
                <table className="breakdown-grid">
                  <thead><tr><th>{src.a.label} / {src.b.label}</th>{src.b.options.map((c) => <th key={c}>{c}</th>)}<th className="num">Total</th></tr></thead>
                  <tbody>
                    {src.a.options.map((r) => (
                      <tr key={r}>
                        <th scope="row">{r}</th>
                        {src.b.options.map((c) => (
                          <td key={c}><input type="number" min="0" aria-label={`${r}, ${c}`} value={g[`${r}${SEP}${c}`] ?? ""} onChange={(e) => setCell(d, `${r}${SEP}${c}`, e.target.value)} /></td>
                        ))}
                        <td className="num">{src.b.options.reduce((s, c) => s + n(r, c), 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr><th scope="row">Total</th>{src.b.options.map((c) => <td key={c} className="num">{src.a.options.reduce((s, r) => s + n(r, c), 0)}</td>)}<td className="num">{dimSum(g)}</td></tr>
                  </tfoot>
                </table>
              </div>
              {status(d)}
            </fieldset>
          );
        }
        const fromGrid = covered.has(d.key);
        return (
          <fieldset key={d.key} className="breakdown-dim">
            <legend>{d.label}</legend>
            <div className="breakdown-cells">
              {d.options.map((o) => (
                <label key={o}>{o}
                  <input type="number" min="0" disabled={fromGrid} value={breakdown?.[d.key]?.[o] ?? ""} onChange={(e) => setCell(d, o, e.target.value)} />
                </label>
              ))}
            </div>
            {fromGrid && <small>Filled in from the grid.</small>} {status(d)}
          </fieldset>
        );
      })}
    </div>
  );
}
