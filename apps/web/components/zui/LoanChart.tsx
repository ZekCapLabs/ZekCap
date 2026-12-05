"use client";

import React from "react";
import type { LoanRow } from "@/lib/v3-account";
import { fmtDate } from "@/lib/v3";
import { usdWhole } from "./data";

/** Bars of the wallet's loans in USD booked at origination, oldest to newest. */
export function LoanChart({ rows }: { rows: LoanRow[] }) {
  if (rows.length === 0) {
    return <p className="empty">No loans yet. Your first loan appears here.</p>;
  }
  const max = rows.reduce((m, r) => (r.loan.booked_usd > m ? r.loan.booked_usd : m), 1n);
  const top = Number(max) / 1e6;
  const scale = 140 / top;
  const labelsAt = [0, Math.floor((rows.length - 1) / 2), rows.length - 1].filter((v, i, a) => a.indexOf(v) === i);
  const step = Math.min(39, 590 / rows.length);
  return (
    <>
      <div className="chart-legend">
        <span>
          <i />
          Principal per loan, USD
        </span>
        <span>
          {fmtDate(rows[0].loan.opened_at)} – {fmtDate(rows[rows.length - 1].loan.opened_at)}
        </span>
      </div>
      <svg className="chart chart-peaks" viewBox="0 0 650 190" role="img" aria-label={`${rows.length} loans, largest ${usdWhole(max)}`} preserveAspectRatio="none">
        {[20, 55, 90, 125, 160].map((y, i) => (
          <React.Fragment key={y}>
            <path className="line" d={`M45 ${y}H640`} />
            <text x="2" y={y + 3}>
              ${Math.round((top * (4 - i)) / 4).toLocaleString("en-US")}
            </text>
          </React.Fragment>
        ))}
        {rows.map((r, i) => {
          const hgt = Math.max(2, (Number(r.loan.booked_usd) / 1e6) * scale);
          return (
            <rect
              key={`${r.asset.key}-${r.loan.id}`}
              x={50 + i * step}
              y={160 - hgt}
              width={Math.max(6, step - 14)}
              height={hgt}
              rx="3"
              fill={i === rows.length - 1 ? "var(--accent)" : "var(--violet-art)"}
            >
              <title>
                {r.asset.symbol} #{r.loan.id.toString()}: {usdWhole(r.loan.booked_usd)}
              </title>
            </rect>
          );
        })}
        {labelsAt.map((i) => (
          <text key={i} x={45 + i * step} y="185">
            {fmtDate(rows[i].loan.opened_at)}
          </text>
        ))}
      </svg>
    </>
  );
}
