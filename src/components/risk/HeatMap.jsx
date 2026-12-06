import { LIKELIHOOD, IMPACT, bandOf } from "../../lib/risks.js";

// A 5 x 5 grid of likelihood against impact. Each square shows how many open risks sit there; pressing one lists them.
export default function HeatMap({ risks, selected, onPick }) {
  const count = (l, i) => risks.filter((r) => r.likelihood === l && r.impact === i).length;
  const levels = [1, 2, 3, 4, 5];
  return (
    <div className="card">
      <div style={{ overflowX: "auto" }}>
        <table className="rk-heat" aria-label="Risk heat map: likelihood against impact">
          <thead><tr><th></th>{levels.map((l) => <th key={l} scope="col">{l} · {LIKELIHOOD[l]}</th>)}</tr></thead>
          <tbody>
            {[...levels].reverse().map((i) => (
              <tr key={i}>
                <th scope="row" className="side">{i} · {IMPACT[i]}</th>
                {levels.map((l) => {
                  const n = count(l, i);
                  const on = selected && selected.l === l && selected.i === i;
                  return (
                    <td key={l}>
                      <button type="button" className={`${bandOf(l * i)}${n ? "" : " zero"}${on ? " on" : ""}`} disabled={!n}
                        aria-label={`Likelihood ${l}, impact ${i}: ${n} ${n === 1 ? "risk" : "risks"}`} onClick={() => onPick(on ? null : { l, i })}>{n || ""}</button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="rk-axis">Impact runs up the side, likelihood along the bottom. Only risks that are not closed are counted.</p>
    </div>
  );
}
