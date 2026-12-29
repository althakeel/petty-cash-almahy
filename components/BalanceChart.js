'use client';

import { useLanguage } from './Language';

import { useEffect, useRef, useState } from 'react';
import { formatAmount } from '@/lib/ledger';

export default function BalanceChart({ summary }) {
  const { tr, en } = useLanguage();
  const ref = useRef(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  const height = 150;
  const points = [summary.opening, ...summary.items.filter((r) => r.kind !== 'memo').map((r) => r.balance)];
  const peak = points.reduce((a, b) => Math.max(a, b), points[0]);
  const high = Math.max(peak, 1);
  const low = points.reduce((a, b) => Math.min(a, b), 0);
  const base = height - 24;
  const series = points.length > 1 ? points : [points[0], points[0]];
  const x = (i) => {
    const offset = 10 + (i / (series.length - 1)) * (width - 20);
    return en ? offset : width - offset;
  };
  const y = (v) => base - 6 - ((v - low) / (high - low)) * (base - 22);

  let line = `M${x(0)} ${y(series[0])}`;
  for (let i = 1; i < series.length; i++) {
    const mid = (x(i - 1) + x(i)) / 2;
    line += `C${mid} ${y(series[i - 1])} ${mid} ${y(series[i])} ${x(i)} ${y(series[i])}`;
  }
  const lastIndex = series.length - 1;

  return (
    <div className="chart-card">
      <div className="chart-head">
        <span>{tr("حركة الرصيد خلال الفترة")}</span>
        <span className="chip">{tr("أعلى رصيد")} <b className="num">{formatAmount(peak)}</b></span>
      </div>
      <svg ref={ref} className="chart" viewBox={`0 0 ${width || 1} ${height}`} role="img" aria-label={tr("حركة الرصيد خلال الفترة")}>
        {width > 0 && (
          <>
            <defs>
              <linearGradient id="area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#14b8a6" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="stroke" gradientUnits="userSpaceOnUse" x1={width} y1="0" x2="0" y2="0">
                <stop offset="0%" stopColor="#14b8a6" />
                <stop offset="100%" stopColor="#3b82f6" />
              </linearGradient>
            </defs>
            {[0, 0.5, 1].map((f) => (
              <line key={f} x1="10" x2={width - 10} y1={16 + f * (base - 22)} y2={16 + f * (base - 22)} className="grid" />
            ))}
            <path d={`${line}V${base}H${x(0)}Z`} fill="url(#area)" />
            <path d={line} fill="none" stroke="url(#stroke)" strokeWidth="3" strokeLinecap="round" />
            {series.length <= 30 && series.map((v, i) => i < lastIndex && (
              <circle key={i} cx={x(i)} cy={y(v)} r="3.5" fill="#fff" stroke="#14b8a6" strokeWidth="2" />
            ))}
            <circle cx={x(lastIndex)} cy={y(series[lastIndex])} r="6" fill="#f97316" stroke="#fff" strokeWidth="2.5" />
            <text x={en ? 10 : width - 10} y={height - 4} textAnchor="start" direction={en ? "ltr" : "rtl"}>{tr("أول المدة")}</text>
            <text x={en ? width - 10 : 10} y={height - 4} textAnchor="end" direction={en ? "ltr" : "rtl"}>{tr("آخر المدة")}</text>
          </>
        )}
      </svg>
    </div>
  );
}
