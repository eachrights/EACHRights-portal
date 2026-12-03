// Small dependency-free SVG charts. Colours come from the portal's palette; every chart has a text alternative.
const NAVY = "#053f22", ACCENT = "#066f38", MUTED = "#65758a", GRID = "#e4e9ef";
const nice = (max) => { if (max <= 0) return 1; const p = 10 ** Math.floor(Math.log10(max)); const m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
export const short = (n) => { n = Number(n || 0); const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M" : a >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k" : String(Math.round(n * 10) / 10); };
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// Horizontal bars with an optional 100% target line. rows: [{label, value, max?, color?, note?}]
export function HBars({ rows, max = 100, unit = "%", label }) {
  const rowH = 30, labelW = 190, W = 640, barW = W - labelW - 70;
  const H = rows.length * rowH + 8;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="chart">
      <title>{label}</title>
      {rows.map((r, i) => {
        const y = i * rowH + 4, w = r.value == null ? 0 : Math.max(2, (Math.min(r.value, max) / max) * barW);
        return (
          <g key={i}>
            <text x={labelW - 8} y={y + 16} textAnchor="end" fontSize="12" fill={NAVY}>{clip(r.label, 28)}</text>
            <rect x={labelW} y={y + 4} width={barW} height="14" rx="3" fill={GRID} />
            {r.value != null && <rect x={labelW} y={y + 4} width={w} height="14" rx="3" fill={r.color || ACCENT} />}
            <text x={labelW + barW + 8} y={y + 16} fontSize="12" fill={MUTED}>{r.value == null ? "No data" : r.value + unit}</text>
          </g>
        );
      })}
      <line x1={labelW + barW} x2={labelW + barW} y1="0" y2={H} stroke={NAVY} strokeDasharray="3 3" opacity=".4" />
    </svg>
  );
}

// Vertical columns, optionally several series side by side. series: [{name, color, values[]}]
export function Columns({ labels, series, label, format = short, height = 230 }) {
  const W = 640, H = height, L = 48, B = 34, T = 14, R = 12;
  const max = nice(Math.max(1, ...series.flatMap((s) => s.values)));
  const gw = (W - L - R) / Math.max(1, labels.length), bw = Math.min(46, (gw - 10) / series.length);
  const y = (v) => T + (H - T - B) * (1 - v / max);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="chart">
      <title>{label}</title>
      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}><line x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} stroke={GRID} /><text x={L - 6} y={y(max * f) + 4} textAnchor="end" fontSize="11" fill={MUTED}>{format(max * f)}</text></g>
      ))}
      {labels.map((lb, i) => {
        const x0 = L + i * gw + (gw - bw * series.length) / 2;
        return (
          <g key={i}>
            {series.map((s, k) => <rect key={k} x={x0 + k * bw} y={y(s.values[i] || 0)} width={bw - 2} height={Math.max(0, H - B - y(s.values[i] || 0))} rx="2" fill={s.color}><title>{`${s.name}: ${format(s.values[i] || 0)}`}</title></rect>)}
            <text x={L + i * gw + gw / 2} y={H - 14} textAnchor="middle" fontSize="11" fill={MUTED}>{clip(String(lb), 10)}</text>
          </g>
        );
      })}
    </svg>
  );
}

// Line chart with markers, optionally a flat target line. points: [{x: label, y: number}]
export function Line({ points, target, label, unit = "", height = 230 }) {
  const W = 640, H = height, L = 48, B = 34, T = 14, R = 16;
  if (points.length === 0) return <p className="empty">No approved values yet.</p>;
  const max = nice(Math.max(1, target || 0, ...points.map((p) => p.y)));
  const x = (i) => L + (points.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (points.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="chart">
      <title>{label}</title>
      {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - R} y1={y(max * f)} y2={y(max * f)} stroke={GRID} /><text x={L - 6} y={y(max * f) + 4} textAnchor="end" fontSize="11" fill={MUTED}>{short(max * f)}</text></g>)}
      {target ? <g><line x1={L} x2={W - R} y1={y(target)} y2={y(target)} stroke="#17794a" strokeDasharray="5 4" /><text x={W - R} y={y(target) - 5} textAnchor="end" fontSize="11" fill="#17794a">Target {short(target)}{unit}</text></g> : null}
      <polyline fill="none" stroke={ACCENT} strokeWidth="2.5" points={points.map((p, i) => `${x(i)},${y(p.y)}`).join(" ")} />
      {points.map((p, i) => <g key={i}><circle cx={x(i)} cy={y(p.y)} r="4" fill="#fff" stroke={ACCENT} strokeWidth="2"><title>{`${p.x}: ${short(p.y)}${unit}`}</title></circle>{(points.length <= 8 || i % Math.ceil(points.length / 8) === 0) && <text x={x(i)} y={H - 14} textAnchor="middle" fontSize="11" fill={MUTED}>{p.x}</text>}</g>)}
    </svg>
  );
}

// Donut with a centre figure and a legend. slices: [{label, value, color}]
export function Donut({ slices, centre, sub, label }) {
  const total = slices.reduce((s, x) => s + x.value, 0), R = 62, C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="donut">
      <svg viewBox="0 0 160 160" role="img" aria-label={label} width="160" height="160">
        <title>{label}</title>
        <circle cx="80" cy="80" r={R} fill="none" stroke={GRID} strokeWidth="22" />
        {total > 0 && slices.filter((s) => s.value > 0).map((s) => {
          const len = (s.value / total) * C, el = <circle key={s.label} cx="80" cy="80" r={R} fill="none" stroke={s.color} strokeWidth="22" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90 80 80)" />;
          acc += len; return el;
        })}
        <text x="80" y="82" textAnchor="middle" fontSize="26" fontWeight="600" fill={NAVY}>{centre}</text>
        <text x="80" y="100" textAnchor="middle" fontSize="11" fill={MUTED}>{sub}</text>
      </svg>
      <ul className="legend">{slices.map((s) => <li key={s.label}><i style={{ background: s.color }} />{s.label} <strong>{s.value}</strong></li>)}</ul>
    </div>
  );
}

// Progress ring: a single percentage in a circle. value: 0-100 or null.
export function Ring({ value, color = ACCENT, size = 64, label }) {
  const R = 26, C = 2 * Math.PI * R, v = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label={label || (value == null ? "No data" : value + "%")}>
      <circle cx="32" cy="32" r={R} fill="none" stroke={GRID} strokeWidth="7" />
      {value != null && <circle cx="32" cy="32" r={R} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(v / 100) * C} ${C}`} transform="rotate(-90 32 32)" />}
      <text x="32" y="36" textAnchor="middle" fontSize="14" fontWeight="600" fill={NAVY}>{value == null ? "–" : value + "%"}</text>
    </svg>
  );
}

// Tiny trend line for KPI cards and indicator rows. values: number[]
export function Spark({ values, color = ACCENT, width = 90, height = 28 }) {
  if (!values || values.length < 2) return null;
  const mx = Math.max(...values), mn = Math.min(...values), span = mx - mn || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * (width - 4) + 2},${height - 3 - ((v - mn) / span) * (height - 6)}`).join(" ");
  return <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true"><polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
