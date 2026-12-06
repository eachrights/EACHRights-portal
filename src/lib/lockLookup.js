// Finds the signed-off period that covers a day in a project, from the list of locked periods.
// Kept free of any imports so the tests can run it on its own; src/lib/locks.js wraps it for the screens.
// Dates are plain "YYYY-MM-DD" strings, and the first and last day of a period both count as inside it.
export function findLock(locks, projectId, day) {
  const d = String(day || "").slice(0, 10);
  return projectId && d ? locks.find((l) => l.project_id === projectId && d >= l.period_start && d <= l.period_end) || null : null;
}
