import { useEffect, useState } from "react";
import type { Usage } from "../src/usage.js";
import { buckets, totals, type Period } from "../src/totals.js";
import { command, type Summary } from "./api";

const colors = ["var(--blue)", "var(--purple)", "var(--teal)", "var(--gold)", "var(--green)", "var(--red)"];
export const money = (cost: number | null) => cost === null ? "Cost unavailable" : `$${cost.toFixed(2)}`;
const name = (row: Usage) => row.role === "worker" ? row.agent : `${row.agent} (${row.role})`;

export function UsageChart({ tasks }: { tasks: Summary[] }) {
  const [period, choose] = useState<Period>("Week");
  const [rows, update] = useState<Usage[]>([]);
  useEffect(() => {
    let current = true;
    void command<Usage[]>("usage").then((value) => { if (current) update(value); });
    return () => { current = false; };
  }, [tasks]);
  const groups = buckets(rows, period);
  const all = groups.flatMap((v) => v.rows);
  const total = totals(all);
  const agents = [...new Set(all.map(name))];
  const metric = total.cost === null ? "tokens" : "cost";
  const maximum = Math.max(...groups.map((g) => totals(g.rows)[metric] ?? 0)) || 1;
  return <section className="usage">
    <div className="row"><h3>Usage</h3><div className="row push">{(["Week", "Month", "Year"] as const).map((p) => <button key={p} aria-pressed={p === period} onClick={() => choose(p)}>{p}</button>)}</div></div>
    <div className="card stack">
      {!all.length ? <p>No recorded usage for this period.</p> : <>
        <div className="row wrap"><h2>{money(total.cost)}</h2><small>{total.tokens.toLocaleString()} tokens · {period === "Year" ? new Date().getFullYear() : period === "Week" ? "last 7 days" : "last 4 weeks"}</small></div>
        <div className="row wrap">{agents.map((agent, i) => {
          const sum = totals(all.filter((v) => name(v) === agent));
          return <span key={agent} className="row"><i className="dot" style={{ background: colors[i % colors.length] }}/>{agent}<small>{money(sum.cost)} · {sum.tokens} tokens</small></span>;
        })}</div>
        <div className="chart" aria-label={`Usage in ${metric}`}>{groups.map((group) => {
          const sum = totals(group.rows);
          return <div className="bucket" key={group.label}>
            <small>{group.rows.length ? metric === "tokens" ? sum.tokens : money(sum.cost) : "—"}</small>
            {agents.map((agent, i) => {
              const value = totals(group.rows.filter((v) => name(v) === agent))[metric] ?? 0;
              return <div key={agent} title={`${agent}: ${value} ${metric}`} style={{ height: 120 * value / maximum, background: colors[i % colors.length] }}/>;
            })}
            <small>{group.label}</small>
          </div>;
        })}</div>
      </>}
    </div>
  </section>;
}
