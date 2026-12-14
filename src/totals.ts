import type { Usage } from "./usage.js";

export type Period = "Week" | "Month" | "Year";
export function totals(rows: Usage[]) {
  return {
    tokens: rows.reduce((n, r) => n + r.tokens, 0),
    cost: !rows.length || rows.some((r) => r.cost === null) ? null : rows.reduce((n, r) => n + r.cost!, 0),
  };
}

export function buckets(rows: Usage[], period: Period, now = new Date()) {
  const year = now.getFullYear();
  const count = period === "Year" ? 12 : period === "Month" ? 4 : 7;
  const days = period === "Month" ? 7 : 1;
  const boundary = (i: number) => period === "Year" ? new Date(year, i, 1) :
    new Date(year, now.getMonth(), now.getDate() + 1 - (count - i) * days);
  return Array.from({ length: count }, (_, i) => {
    const date = boundary(i), end = boundary(i + 1);
    const label = period === "Year" ? date.toLocaleString(undefined, { month: "short" }) :
      date.toLocaleString(undefined, { month: "short", day: "numeric" });
    return { label, rows: rows.filter((r) => r.time >= date.getTime() && r.time < end.getTime() && r.time <= now.getTime()) };
  });
}
