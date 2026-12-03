import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../supabaseClient";
import { ORG_NAME, LOGO_SRC } from "../../config";
import { addDays, dayKey, fullDate, hoursText, isoWeekday, monthEnd } from "./attendanceUtils";

const DEFAULTS = { work_start: "09:00", work_end: "17:00", grace_minutes: 15, working_days: [1, 2, 3, 4, 5], timezone: "Africa/Nairobi" };
const NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const csv = (head, lines, name) => {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const blob = new Blob(["\uFEFF" + [head, ...lines].map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${name}.csv`; a.click(); URL.revokeObjectURL(a.href);
};

export default function ReportsTab() {
  const [cfg, setCfg] = useState(DEFAULTS);
  const tz = cfg.timezone;
  const today = dayKey(new Date().toISOString(), tz);
  const [mode, setMode] = useState("week");
  const [anchor, setAnchor] = useState(null);
  const [month, setMonth] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const isMonth = mode === "month";
  const a = anchor || today;
  const m = month || today.slice(0, 7);
  const weekStart = addDays(a, -(isoWeekday(a) - 1));

  useEffect(() => { document.body.dataset.print = "report"; return () => { delete document.body.dataset.print; }; }, []);
  useEffect(() => { supabase.from("attendance_settings").select("*").maybeSingle().then(({ data }) => data && setCfg({ ...DEFAULTS, ...data })); }, []);

  // Working days in the period
  const dates = useMemo(() => {
    const from = isMonth ? `${m}-01` : weekStart;
    const to = isMonth ? monthEnd(m) : addDays(weekStart, 6);
    const out = [];
    for (let k = from; k <= to; k = addDays(k, 1)) if (cfg.working_days.includes(isoWeekday(k))) out.push(k);
    return out;
  }, [isMonth, m, weekStart, cfg.working_days]);
  const first = dates[0], last = dates[dates.length - 1];

  useEffect(() => {
    if (!first) return;
    let on = true;
    setData(null); setError("");
    Promise.all([
      supabase.from("profiles").select("id, full_name").order("full_name"),
      supabase.from("attendance").select("user_id, clock_in, clock_out").gte("clock_in", `${addDays(first, -1)}T00:00:00Z`).lt("clock_in", `${addDays(last, 2)}T00:00:00Z`).limit(10000),
      supabase.from("leave_requests").select("user_id, start_date, end_date").eq("status", "approved").lte("start_date", last).gte("end_date", first),
    ]).then(([p, att, lv]) => {
      if (!on) return;
      const err = p.error || att.error || lv.error;
      if (err) return setError(err.message);
      const now = Date.now();
      const rows = (p.data || []).map((person) => {
        const mine = (att.data || []).filter((r) => r.user_id === person.id);
        const leave = (lv.data || []).filter((l) => l.user_id === person.id);
        const cells = {}; let hours = 0;
        dates.forEach((d) => {
          const recs = mine.filter((r) => dayKey(r.clock_in, tz) === d);
          if (recs.length) { cells[d] = "P"; hours += recs.reduce((h, r) => h + ((r.clock_out ? new Date(r.clock_out) : now) - new Date(r.clock_in)) / 36e5, 0); }
          else if (leave.some((l) => l.start_date <= d && d <= l.end_date)) cells[d] = "L";
          else if (d < today) cells[d] = "A";
        });
        const t = { A: 0, P: 0, L: 0 }; Object.values(cells).forEach((c) => (t[c] += 1));
        return { id: person.id, name: person.full_name || "Unnamed", cells, t, hours };
      });
      setData(rows);
    });
    return () => { on = false; };
  }, [first, last, tz, today]);

  const rows = data || [];
  const grand = rows.reduce((g, p) => ({ A: g.A + p.t.A, P: g.P + p.t.P, L: g.L + p.t.L }), { A: 0, P: 0, L: 0 });
  const perDay = dates.map((d) => rows.filter((p) => p.cells[d] === "P").length);
  const shiftMonth = (n) => { const [y, mo] = m.split("-").map(Number); setMonth(new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7)); };
  const period = isMonth ? `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` : `${fullDate(first || weekStart)} to ${fullDate(last || weekStart)}`;
  const dayName = (d) => NAMES[isoWeekday(d) - 1];

  function onCsv() {
    csv(["ID", "Name", ...dates.map((d) => `${dayName(d)} ${d}`), "Present", "Absent", "Leave", "Hours"],
      rows.map((p, i) => [i + 1, p.name, ...dates.map((d) => p.cells[d] || ""), p.t.P, p.t.A, p.t.L, p.hours.toFixed(1)]),
      isMonth ? `attendance-report-${m}` : `attendance-report-${weekStart}`);
  }

  return (
    <>
      <style>{`@media print { @page { size: A4 ${isMonth ? "landscape" : "portrait"}; margin: 8mm; } }`}</style>
      <div className="card row att-toolbar att-noprint">
        <select value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Report period"><option value="week">Weekly report</option><option value="month">Monthly report</option></select>
        {isMonth ? (
          <>
            <button className="ghost" onClick={() => shiftMonth(-1)}>Previous</button>
            <input type="month" value={m} max={today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" />
            <button className="ghost" onClick={() => shiftMonth(1)} disabled={m >= today.slice(0, 7)}>Next</button>
          </>
        ) : (
          <>
            <button className="ghost" onClick={() => setAnchor(addDays(weekStart, -7))}>Previous week</button>
            <input type="date" value={a} max={today} onChange={(e) => e.target.value && setAnchor(e.target.value)} aria-label="Pick any date in the week" />
            <button className="ghost" onClick={() => setAnchor(addDays(weekStart, 7))} disabled={addDays(weekStart, 7) > today}>Next week</button>
          </>
        )}
        <span className="att-grow" />
        <button className="ghost" onClick={onCsv} disabled={!rows.length}>Download CSV</button>
        <button onClick={() => window.print()} disabled={!rows.length}>Print</button>
      </div>
      {error && <p className="att-banner bad att-noprint" role="alert">{error}</p>}

      <div id="att-report" className="card att-sheet">
        <div className="att-sheet-title"><p className="big">Staff Attendance Sheet</p><p className="small">{isMonth ? "Monthly report, working days" : "Weekly report, working days"}</p></div>
        <div className="att-sheet-meta">
          <img src={LOGO_SRC} alt={ORG_NAME} />
          <div className="period">
            <small>{isMonth ? "Month of" : "Week of"}</small><b>{period}</b>
            <div className="att-legend"><span><i>P</i>Present</span><span><i>A</i>Absent</span><span><i>L</i>Leave</span></div>
          </div>
        </div>
        {!data && !error ? <p className="muted" style={{ padding: "2rem", textAlign: "center" }}>Loading…</p> : !rows.length ? (
          <p className="muted" style={{ padding: "2rem", textAlign: "center" }}>No staff found.</p>
        ) : (
          <table className={`ws-table ${isMonth ? "ws-month" : ""}`}>
            <thead>
              <tr>
                <th rowSpan={2} style={{ width: 40 }}>ID</th><th rowSpan={2} style={{ textAlign: "left", paddingLeft: ".8rem" }}>Name</th>
                {dates.map((d, i) => <th key={d} rowSpan={2} className={i === 0 ? "sep" : ""}>{isMonth ? d.slice(8) : dayName(d)}<div style={{ fontSize: ".7em", fontWeight: 400, opacity: .85 }}>{isMonth ? dayName(d).slice(0, 2) : `${d.slice(8)}/${d.slice(5, 7)}`}</div></th>)}
                <th colSpan={4} className="sep" style={{ borderBottom: "1px solid rgba(255,255,255,.45)" }}>Total</th>
              </tr>
              <tr>{["P", "A", "L", "Hrs"].map((t, i) => <th key={t} className={i === 0 ? "sep" : ""}>{t}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((p, i) => (
                <tr key={p.id}>
                  <td className="id">{i + 1}</td><td className="nm">{p.name}</td>
                  {dates.map((d, j) => <td key={d} className={`${j === 0 ? "sep" : ""} ${p.cells[d] || "none"}`}>{p.cells[d] || "–"}</td>)}
                  <td className="sep P">{p.t.P}</td><td className={p.t.A ? "A" : "none"}>{p.t.A}</td><td className={p.t.L ? "L" : "none"}>{p.t.L}</td><td>{hoursText(p.hours)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td /><td className="nm">Total present ({rows.length} staff)</td>
                {perDay.map((n, j) => <td key={j} className={j === 0 ? "sep" : ""}>{dates[j] <= today ? n : "–"}</td>)}
                <td className="sep">{grand.P}</td><td>{grand.A}</td><td>{grand.L}</td><td />
              </tr>
            </tfoot>
          </table>
        )}
        <div className="att-sheet-foot">
          <span>P: clocked in. A: working day with no record and no approved leave. L: approved leave. A dash means no record yet. Public holidays are not recorded in the portal yet, so they show as A.</span>
          <span>Printed {fullDate(today)}</span>
        </div>
      </div>
    </>
  );
}
