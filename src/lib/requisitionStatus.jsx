// Shared wording for the requisition approval steps: Finance first, then the executive director.
export const STATUS_LABEL = {
  pending: "Awaiting finance",
  finance_approved: "Awaiting executive director",
  approved: "Approved",
  rejected: "Rejected",
};
export const statusLabel = (r) =>
  r.status === "rejected" ? (r.rejected_stage === "finance" ? "Rejected by finance" : r.rejected_stage === "executive_director" ? "Rejected by executive director" : "Rejected")
  : STATUS_LABEL[r.status] || r.status;

// A small three-step tracker: Submitted > Finance > Executive director.
export function Pipeline({ r }) {
  const rej = r.status === "rejected";
  const fin = r.status === "finance_approved" || r.status === "approved" || (rej && r.rejected_stage === "executive_director");
  const done = r.status === "approved";
  const steps = [
    ["Submitted", "done"],
    ["Finance", fin ? "done" : rej && r.rejected_stage === "finance" ? "bad" : "now"],
    ["Executive director", done ? "done" : rej && r.rejected_stage === "executive_director" ? "bad" : fin ? "now" : "todo"],
  ];
  return (
    <ol className="req-steps" aria-label="Approval progress">
      {steps.map(([t, s]) => <li key={t} className={s}>{t}</li>)}
    </ol>
  );
}

// Money on a requisition. Lines are entered in the requisition's own currency; when that differs from the project's, the
// exchange rate (project-currency units per one unit of the requisition's currency) converts them. Older requisitions
// have no currency and count as the project's.
const num = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const reqLines = (r) => (r.requisition_lines || []).reduce((s, l) => s + Number(l.amount || 0), 0);
export const reqRate = (r) => (r.exchange_rate ? Number(r.exchange_rate) : 1);
export const reqProjectTotal = (r) => Math.round(reqLines(r) * reqRate(r) * 100) / 100;
export const reqCurrency = (r) => r.currency || r.projects?.currency || "";
export const projectCurrency = (r) => r.projects?.currency || r.currency || "";
export const reqMoney = (r) => {
  const own = `${reqCurrency(r)} ${num(reqLines(r))}`.trim();
  return r.exchange_rate ? `${own} (≈ ${projectCurrency(r)} ${num(reqProjectTotal(r))})` : own;
};
