import { useMemo, useState } from "react";
import HeatMap from "./HeatMap.jsx";
import { CATEGORIES, STATUS, BAND_LABEL, bandOf, scoreOf, trendOf, TREND_TEXT, reviewState, isClosed, fmtDate } from "../../lib/risks.js";

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

// The register: stats, the list with filters, the heat map, and the framework assumptions that have no risk yet.
export default function RiskRegister({ risks, projects, staff, nodes, perms, onOpen, onAdd }) {
  const [sub, setSub] = useState("list");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("active");
  const [band, setBand] = useState("");
  const [category, setCategory] = useState("");
  const [mine, setMine] = useState(false);
  const [cell, setCell] = useState(null);

  const proj = (id) => projects.find((p) => p.id === id)?.code || "—";
  const owner = (id) => staff.find((p) => p.id === id);
  const live = risks.filter((r) => !isClosed(r));

  const stats = {
    open: live.length,
    top: live.filter((r) => ["high", "critical"].includes(bandOf(scoreOf(r)))).length,
    late: live.filter((r) => reviewState(r).late).length,
    rising: live.filter((r) => trendOf(r) === "up").length,
    bare: live.filter((r) => !(r.mitigation || "").trim()).length,
  };

  const ql = q.trim().toLowerCase();
  const list = useMemo(() => risks
    .filter((r) => (status === "all" ? true : status === "active" ? !isClosed(r) : r.status === status))
    .filter((r) => !band || bandOf(scoreOf(r)) === band)
    .filter((r) => !category || r.category === category)
    .filter((r) => !mine || r.owner_id === perms.me)
    .filter((r) => !cell || (r.likelihood === cell.l && r.impact === cell.i))
    .filter((r) => !ql || `${r.ref_no} ${r.title} ${r.description || ""}`.toLowerCase().includes(ql))
    .sort((a, b) => Number(isClosed(a)) - Number(isClosed(b)) || scoreOf(b) - scoreOf(a) || String(a.review_due || "").localeCompare(String(b.review_due || ""))),
  [risks, status, band, category, mine, cell, ql, perms.me]);

  // Assumptions written on the framework, and whether any risk is linked to the item they belong to
  const covered = new Set(risks.map((r) => r.framework_node_id).filter(Boolean));
  const assumptions = nodes.filter((n) => (n.assumptions || "").trim());
  const open = assumptions.filter((n) => !covered.has(n.id));

  const tile = (n, l) => <div className="stat" key={l}><span className="stat-n">{n}</span><span className="stat-l">{l}</span></div>;
  return (
    <div>
      <div className="data-stats">
        {tile(stats.open, "Open risks")}{tile(stats.top, "High or critical")}{tile(stats.late, "Reviews overdue")}{tile(stats.rising, "Rising since logged")}{tile(stats.bare, "With no mitigation yet")}
      </div>
      <div className="rk-sub">
        <button type="button" className={sub === "list" ? "on" : ""} onClick={() => setSub("list")}>Register ({risks.length})</button>
        <button type="button" className={sub === "heat" ? "on" : ""} onClick={() => setSub("heat")}>Heat map</button>
        <button type="button" className={sub === "assumptions" ? "on" : ""} onClick={() => setSub("assumptions")}>Assumptions without a risk ({open.length})</button>
      </div>

      {sub === "assumptions" ? (
        <div className="card">
          <p className="reg-note">Assumptions are written on the results framework. {assumptions.length ? `${assumptions.length - open.length} of ${assumptions.length} have a risk linked to their framework item.` : "None have been written yet."} An assumption nobody is watching is a risk nobody owns. Turn the ones that matter into risks, with an owner and a review date.</p>
          {open.length === 0 && <p className="empty">{assumptions.length ? "Every assumption has a risk linked to it." : "No assumptions to show for this selection."}</p>}
          {open.slice(0, 200).map((n) => (
            <div className="rk-row" key={n.id}>
              <div><b>{proj(n.project_id)}</b> · {cap(n.level)} {[n.code, n.title].filter(Boolean).join(" · ")}<p className="rk-assumption">{n.assumptions}</p></div>
              {perms.manage && <button type="button" className="ghost" onClick={() => onAdd({ project_id: n.project_id, framework_node_id: n.id, description: `The assumption may not hold: ${n.assumptions.trim()}` })}>Add as risk</button>}
            </div>
          ))}
          {open.length > 200 && <small>Showing the first 200. Choose a project to narrow the list.</small>}
        </div>
      ) : (<>
        {sub === "heat" && <HeatMap risks={live} selected={cell} onPick={(c) => { setCell(c); if (c) setSub("list"); }} />}
        {sub === "list" && (<>
          <div className="data-toolbar">
            <label className="grow">Search<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Reference (RK-0001), title or description" /></label>
            <label>Status<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="active">Not closed</option><option value="all">All</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Rating<select value={band} onChange={(e) => setBand(e.target.value)}><option value="">All</option>{Object.entries(BAND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Category<select value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label className="inline"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />Only risks I own</label>
          </div>
          {cell && <p className="notice">Showing risks with likelihood {cell.l} and impact {cell.i}. <button type="button" className="link-btn" onClick={() => setCell(null)}>Show all</button></p>}
          <div className="data-card"><div className="data-scroll"><table className="data-table">
            <thead><tr><th>Ref</th><th>Risk</th><th>Project</th><th>Rating</th><th>Owner</th><th>Status</th><th>Next review</th><th></th></tr></thead>
            <tbody>
              {list.length === 0 && <tr><td colSpan="8" className="empty">{risks.length ? "Nothing matches." : "No risks logged yet."}</td></tr>}
              {list.map((r) => { const b = bandOf(scoreOf(r)); const t = trendOf(r); const rs = reviewState(r); const o = owner(r.owner_id); return (
                <tr key={r.id}>
                  <td className="nowrap">{r.ref_no}</td>
                  <td>{r.title}<br /><small>{r.category}</small></td>
                  <td>{proj(r.project_id)}</td>
                  <td className="nowrap"><span className={"rk-chip " + b}>{BAND_LABEL[b]} · {scoreOf(r)}</span>{!isClosed(r) && t !== "same" && <><br /><span className={"rk-trend " + t}>{TREND_TEXT[t]}</span></>}</td>
                  <td>{o ? o.full_name : "—"}{o && o.active === false && <><br /><small>Inactive</small></>}</td>
                  <td><span className="chip-soft">{STATUS[r.status]}</span></td>
                  <td className={"nowrap" + (rs.late ? " overdue" : "")}>{isClosed(r) ? "—" : fmtDate(r.review_due) || "—"}{rs.late ? " (overdue)" : ""}</td>
                  <td className="act"><button type="button" className="ghost" onClick={() => onOpen(r.id)}>Open</button></td>
                </tr>
              ); })}
            </tbody></table></div></div>
        </>)}
      </>)}
    </div>
  );
}
