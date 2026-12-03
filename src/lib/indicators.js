// One definition of "current value" so every page agrees.
export function currentValue(ind, values) {
  const vs = values.filter((v) => v.indicator_id === ind.id && v.status === "approved");
  if (vs.length === 0) return null;
  const nums = vs.map((v) => Number(v.value));
  if (ind.aggregation === "latest") {
    return Number([...vs].sort((a, b) => String(a.period).localeCompare(String(b.period))).at(-1).value);
  }
  const total = nums.reduce((s, x) => s + x, 0);
  return ind.aggregation === "average" ? Math.round((total / nums.length) * 100) / 100 : total;
}
export const percent = (ind, cur) =>
  ind.target && cur != null ? Math.min(100, Math.round((cur / ind.target) * 100)) : 0;
