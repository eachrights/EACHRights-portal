// The report library: every report the portal can write, grouped by what it is about. Choosing a card selects it;
// the page below then asks only for what that report needs (a programme, a project, a period).
const ICONS = {
  programme: <><circle cx="12" cy="5" r="2.2" /><circle cx="5" cy="18" r="2.2" /><circle cx="19" cy="18" r="2.2" /><path d="M12 7.2v4M12 11.2H5v4.6M12 11.2h7v4.6" /></>,
  scorecard: <><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M3.5 9.5h17M9 9.5V20M7 13h.01M7 16.5h.01M13 13h5M13 16.5h3" /></>,
  donor: <><path d="M6 3h9l3 3v15H6z" /><path d="M14.5 3v4H18M9 12h6M9 16h4" /></>,
  narrative: <><path d="M5 4h14v16H5z" /><path d="M8 8h8M8 12h8M8 16h5" /></>,
  indicators: <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />,
  board: <><path d="M3 20h18M5 20V9l7-5 7 5v11" /><path d="M9 20v-6h6v6" /></>,
  data: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M9 4v16" /></>,
  risks: <><path d="M12 3.5l9.5 16.5h-19z" /><path d="M12 10v4.5M12 17.2v.3" /></>,
  money: <><circle cx="12" cy="12" r="9" /><path d="M14.5 9.5c-.5-1-1.5-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1 0-2-.5-2.5-1.5M12 6.5V8M12 16v1.5" /></>,
};
export const Glyph = ({ name }) => (
  <svg className="rp-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name] || ICONS.narrative}</svg>
);

export const GROUPS = [
  ["project", "Projects and donors", "Progress and donor reporting"],
  ["programme", "Programmes", "Performance across projects"],
  ["operations", "Monitoring and operations", "Data, risk and spending"],
  ["board", "Governance", "Reporting to the Board"],
];

export default function ReportLibrary({ types, selected, onPick }) {
  return (
    <div className="rp-library no-print">
      {GROUPS.map(([id, label, sub]) => {
        const items = types.filter(([, v]) => v.group === id);
        if (!items.length) return null;
        return (
          <div className="rp-group" key={id}>
            <div className="rp-group-head"><h2>{label}</h2><small>{sub}</small></div>
            <div className="rp-cards">
              {items.map(([k, v]) => (
                <button type="button" key={k} className={"rp-card" + (selected === k ? " on" : "")} aria-pressed={selected === k} onClick={() => onPick(k)}>
                  <span className="rp-card-icon"><Glyph name={v.icon} /></span>
                  <span className="rp-card-body">
                    <strong>{v.label}</strong>
                    <span>{v.short}</span>
                    <em>{v.needs}</em>
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
