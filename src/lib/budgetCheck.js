// Turns the figures from requisition_budget_check() (schema_v36.sql) into what the review screen shows.
// "Left" is the budget minus what is already approved and what Finance has cleared for the executive director.
// "After" also takes off this requisition. Money is rounded to cents so a floating-point sliver never shows as "over budget".
const cents = (n) => Math.round(Number(n || 0) * 100) / 100;

export function summarise(d) {
  if (!d || !d.has_project || !d.has_budget) return null;
  const left = cents(d.budget - d.spent - d.cleared);
  const after = cents(left - d.this_total);
  const project = { budget: cents(d.budget), spent: cents(d.spent), cleared: cents(d.cleared), request: cents(d.this_total), left, after, over: after < 0, overBy: after < 0 ? -after : 0 };
  const l = (d.lines || []).find((x) => x.id === d.line_id);
  let line = null;
  if (l) {
    const lLeft = cents(l.budget - l.approved - l.cleared);
    const lAfter = cents(lLeft - d.this_total);
    line = { ...l, budget: cents(l.budget), approved: cents(l.approved), cleared: cents(l.cleared), request: cents(d.this_total), left: lLeft, after: lAfter, over: lAfter < 0, overBy: lAfter < 0 ? -lAfter : 0 };
  }
  return { project, line };
}
