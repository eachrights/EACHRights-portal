import { useEffect, useRef, useState } from "react";
import { HBars, Columns, Donut } from "./Charts";

function Slide({ s }) {
  if (s.type === "title") return <div className="slide title"><h1>{s.title}</h1><p>{s.subtitle}</p></div>;
  return (
    <div className="slide">
      <h2>{s.title}</h2>
      {s.subtitle && <p className="sub">{s.subtitle}</p>}
      <div className="slide-body">
        {s.type === "summary" && (
          <>
            <div className="kpi-row">{s.kpis.map((k) => <div className="kpi" key={k.label}><strong>{k.value}</strong><span>{k.label}</span></div>)}</div>
            <Donut label="Indicators by status" slices={s.bands} centre={s.bands.reduce((a, b) => a + b.value, 0)} sub="indicators" />
          </>
        )}
        {s.type === "bars" && <HBars rows={s.rows} max={s.max || 100} unit={s.unit ?? "%"} label={s.title} />}
        {s.type === "columns" && (
          <>
            <Columns labels={s.labels} series={s.series} label={s.title} height={300} />
            {s.series.length > 1 && <ul className="legend row-legend">{s.series.map((x) => <li key={x.name}><i style={{ background: x.color }} />{x.name}</li>)}</ul>}
          </>
        )}
        {s.type === "breakdown" && (
          <div className="slide-panels">
            {s.panels.map((pn) => <div key={pn.label}><h3>{pn.label}</h3><Columns labels={pn.labels} series={[{ name: pn.label, color: "#066f38", values: pn.values }]} label={`${s.title}: ${pn.label}`} height={280} /></div>)}
          </div>
        )}
        {s.type === "grid" && (
          <div className="scroll">
            <table className="slide-grid">
              <thead><tr>{s.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>{s.rows.map((r, i) => <tr key={i} className={i === s.rows.length - 1 ? "total" : ""}>{r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}</tr>)}</tbody>
            </table>
          </div>
        )}
        {s.type === "closing" && <ul className="attention">{s.items.map((t) => <li key={t}>{t}</li>)}</ul>}
      </div>
      {s.note && <p className="slide-note">{s.note}</p>}
    </div>
  );
}

// Full-screen presenter. Arrow keys / space move, Escape closes.
export default function Slideshow({ slides, onClose }) {
  const [i, setI] = useState(0);
  const root = useRef(null);
  const last = slides.length - 1;
  const move = (d) => setI((n) => Math.max(0, Math.min(last, n + d)));

  useEffect(() => {
    root.current?.focus();
    const key = (e) => {
      if (e.key === "Escape") onClose();
      else if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key)) { e.preventDefault(); move(1); }
      else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) { e.preventDefault(); move(-1); }
    };
    window.addEventListener("keydown", key);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = prev; };
  }, []);

  return (
    <div className="present" ref={root} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Presentation">
      <button className="ghost present-close" onClick={onClose}>Close (Esc)</button>
      <Slide s={slides[i]} />
      <div className="present-nav">
        <button className="ghost" onClick={() => move(-1)} disabled={i === 0}>Previous</button>
        <span aria-live="polite">{i + 1} / {slides.length}</span>
        <button className="ghost" onClick={() => move(1)} disabled={i === last}>Next</button>
      </div>
    </div>
  );
}
