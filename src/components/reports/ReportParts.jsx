// The pieces a generated report is made of: the tables, and the written sections whose text can be edited before download.
// Shared by the Reports page; nothing here talks to the database.
export const PREVIEW_ROWS = 500;

// Words in a "status" column and the colour of the tag they get.
export const TAGS = {
  "On track": "approved", "At risk": "pending", Behind: "rejected", Delayed: "rejected", Approved: "approved", Rejected: "rejected",
  "Awaiting review": "pending", "Waiting for Finance": "pending", "Waiting for executive director": "pending", "Needs correction": "pending",
  Locked: "approved", Low: "approved", Medium: "pending", High: "rejected", Critical: "rejected",
  "In line": "approved", "Ahead of time": "pending", "Behind time": "pending",
};

const isNum = (c) => c.kind === "num" || c.kind === "money" || c.kind === "pct";

export const show = (v, kind) => {
  if (v === "" || v == null) return "";
  if (kind === "pct") return `${v}%`;
  if (kind === "num" || kind === "money") return Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
  return String(v);
};

export function ReportTable({ t }) {
  const shown = t.rows.slice(0, PREVIEW_ROWS);
  return (
    <div className="rp-table-block">
      <h4 className="rp-table-title">{t.name}</h4>
      {t.rows.length === 0 ? <p className="empty">Nothing to show for these choices.</p> : (
        <div className="rp-tablewrap">
          <table className="report-table rp-table">
            <thead><tr>{t.columns.map((c) => <th key={c.h} className={isNum(c) ? "num" : ""}>{c.h}</th>)}</tr></thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={i}>
                  {t.columns.map((c, ci) => (
                    <td key={ci} className={isNum(c) ? "num" : ""}>
                      {c.kind === "status" && r[ci] !== "" ? <span className={"tag " + (TAGS[r[ci]] || "")}>{r[ci]}</span> : show(r[ci], c.kind)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {t.rows.length > PREVIEW_ROWS && <p><small>Showing the first {PREVIEW_ROWS} of {t.rows.length} rows. The Excel download has all of them.</small></p>}
    </div>
  );
}

// The written report: every block of text can be edited before it is downloaded or printed.
export function NarrativeBody({ sections, setSections }) {
  const edit = (si, bi, text) => setSections(sections.map((s, i) => (i !== si ? s : { ...s, blocks: s.blocks.map((b, j) => (j !== bi ? b : { ...b, text })) })));
  return sections.map((s, si) => {
    const tables = s.tables.filter((tb) => tb.rows.length);
    return (
      <section key={s.id} className="rp-section narr-section">
        <h3 className="rp-section-title narr-title">{s.title}</h3>
        {s.blocks.map((b, bi) => (
          <div key={b.id} className="narr-block">
            {b.card && b.card !== s.blocks[bi - 1]?.card && <h4 className="narr-card">{b.card}</h4>}
            {b.heading && <h4 className={b.text.trim() ? "" : "no-print"}>{b.heading}{b.save && <small className="narr-save no-print"> · your words, kept with the draft</small>}</h4>}
            <textarea
              className="edit-text no-print" value={b.text} placeholder={b.placeholder || ""}
              rows={Math.min(24, Math.max(3, Math.ceil(b.text.length / 100) + (b.text.match(/\n/g) || []).length))}
              onChange={(e) => edit(si, bi, e.target.value)}
            />
            {b.text.trim() && <div className="print-text">{b.text}</div>}
            {b.hint && <small className="no-print narr-hint">{b.hint}</small>}
          </div>
        ))}
        {tables.map((tb) => <ReportTable key={tb.name} t={tb} />)}
      </section>
    );
  });
}
