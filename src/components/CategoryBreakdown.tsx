import React, { useMemo } from 'react';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import type { StocktakeItem } from '../types/stocktake';

interface CategoryBreakdownProps {
  items: StocktakeItem[];
}

export const CategoryBreakdown: React.FC<CategoryBreakdownProps> = ({ items }) => {
  const analytics = useMemo(() => {
    const map = new Map<string, { units: number; unsoldValue: number }>();
    let totalUnsold = 0;
    let totalSoldCash = 0;
    let safetyCount = 0;

    for (const item of items) {
      if (item.safetyFlag.trim()) safetyCount += 1;
      if (item.status === 'sold') {
        totalSoldCash += item.soldPriceNzd;
        continue;
      }
      const lineValue = item.priceNzd * item.quantity;
      totalUnsold += lineValue;
      const existing = map.get(item.category) || { units: 0, unsoldValue: 0 };
      existing.units += item.quantity;
      existing.unsoldValue += lineValue;
      map.set(item.category, existing);
    }

    const totalPortfolio = totalUnsold + totalSoldCash;
    const recoveryPct =
      totalPortfolio > 0 ? Math.round((totalSoldCash / totalPortfolio) * 100) : 0;
    const insuranceEst = Math.round(totalUnsold * 1.75);

    const rows = Array.from(map.entries())
      .map(([category, data]) => ({
        category,
        units: data.units,
        unsoldValue: data.unsoldValue,
        sharePct: totalUnsold > 0 ? Math.round((data.unsoldValue / totalUnsold) * 100) : 0,
      }))
      .sort((a, b) => b.unsoldValue - a.unsoldValue);

    return {
      rows,
      totalUnsold,
      totalSoldCash,
      recoveryPct,
      insuranceEst,
      safetyCount,
    };
  }, [items]);

  if (items.length === 0) return null;

  return (
    <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-4 print-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">
          Portfolio Breakdown &amp; Sell-Through
        </h3>
        <span className="text-xs font-mono tabular-nums text-emerald-400">
          ${Math.round(analytics.totalUnsold).toLocaleString('en-NZ')} NZD unsold
        </span>
      </div>

      {/* Sell-Through Progress + Insurance Guidance */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">Cash Recovery Progress</span>
            <span className="font-mono tabular-nums font-semibold text-sky-400">
              {analytics.recoveryPct}%
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-900 overflow-hidden">
            <div
              className="h-full bg-sky-500 rounded-full transition-all duration-300"
              style={{ width: `${Math.max(analytics.totalSoldCash > 0 ? 4 : 0, analytics.recoveryPct)}%` }}
            />
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
            ${Math.round(analytics.totalSoldCash).toLocaleString('en-NZ')} sold · $
            {Math.round(analytics.totalUnsold).toLocaleString('en-NZ')} remaining
          </div>
        </div>

        <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-xs text-slate-400 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Est. New Replacement Value</span>
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-white mt-0.5">
              ${analytics.insuranceEst.toLocaleString('en-NZ')} NZD
            </div>
            <div className="text-[11px] text-slate-500">
              NZ contents insurance benchmark (~1.75x used)
            </div>
          </div>
          {analytics.safetyCount > 0 && (
            <div className="text-[11px] font-medium text-amber-300 inline-flex items-center gap-1 shrink-0">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{analytics.safetyCount} flagged</span>
            </div>
          )}
        </div>
      </div>

      {/* Category Bars */}
      {analytics.rows.length > 0 && (
        <div className="space-y-2.5 pt-1 border-t border-slate-800">
          {analytics.rows.map((row) => (
            <div key={row.category} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-200 truncate">
                  {row.category}{' '}
                  <span className="text-slate-500 font-mono tabular-nums">({row.units})</span>
                </span>
                <span className="font-mono tabular-nums text-slate-300 shrink-0">
                  ${Math.round(row.unsoldValue).toLocaleString('en-NZ')}{' '}
                  <span className="text-slate-500">· {row.sharePct}%</span>
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-950 overflow-hidden">
                <div
                  className="h-full bg-emerald-500/80 rounded-full transition-all duration-300"
                  style={{ width: `${Math.max(3, row.sharePct)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
