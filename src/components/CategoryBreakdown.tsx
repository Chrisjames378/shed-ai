import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Filter,
  PieChart,
  ShieldCheck,
  X,
} from 'lucide-react';
import { STOCKTAKE_CATEGORIES, type StocktakeItem } from '../types/stocktake';

type ValuationScope = 'unsold' | 'all' | 'sold';

interface CategoryBreakdownProps {
  items: StocktakeItem[];
  activeCategoryFilter?: string;
  onFilterLedgerCategory?: (category: string) => void;
}

const CATEGORY_COLORS: Record<string, string> = {
  'Power Tools': '#10b981',
  'Hand Tools': '#0ea5e9',
  'Garden & Outdoor': '#84cc16',
  'Automotive & Mechanical': '#f59e0b',
  'Building & Hardware': '#f97316',
  'Electrical & Lighting': '#eab308',
  'Sports & Recreation': '#8b5cf6',
  'Household & Storage': '#ec4899',
  'Scrap / Spare Parts': '#14b8a6',
  Other: '#64748b',
};

function getCategoryColor(category: string, index: number): string {
  if (CATEGORY_COLORS[category]) return CATEGORY_COLORS[category];
  const palette = Object.values(CATEGORY_COLORS);
  return palette[index % palette.length];
}

function formatPct(pct: number): string {
  if (pct === 0) return '0%';
  if (pct < 1) return '<1%';
  return pct >= 10 || Number.isInteger(Math.round(pct * 10) / 10)
    ? `${pct.toFixed(1).replace(/\.0$/, '')}%`
    : `${pct.toFixed(1)}%`;
}

export const CategoryBreakdown: React.FC<CategoryBreakdownProps> = ({
  items,
  activeCategoryFilter = 'all',
  onFilterLedgerCategory,
}) => {
  const [scope, setScope] = useState<ValuationScope>('unsold');
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);
  const [pinnedCategory, setPinnedCategory] = useState<string | null>(null);

  const analytics = useMemo(() => {
    const map = new Map<
      string,
      {
        units: number;
        entries: number;
        value: number;
        topItemName: string;
        topItemValue: number;
      }
    >();

    let totalUnsold = 0;
    let totalSoldCash = 0;
    let safetyCount = 0;
    let scopedTotal = 0;

    for (const item of items) {
      if (item.safetyFlag.trim()) safetyCount += 1;

      const isSold = item.status === 'sold';
      const unsoldVal = isSold ? 0 : item.priceNzd * item.quantity;
      const soldVal = isSold ? item.soldPriceNzd : 0;

      totalUnsold += unsoldVal;
      totalSoldCash += soldVal;

      let lineVal = 0;
      let includeEntry = false;
      if (scope === 'unsold' && !isSold) {
        lineVal = unsoldVal;
        includeEntry = true;
      } else if (scope === 'sold' && isSold) {
        lineVal = soldVal;
        includeEntry = true;
      } else if (scope === 'all') {
        lineVal = isSold ? soldVal : unsoldVal;
        includeEntry = true;
      }

      if (!includeEntry) continue;

      scopedTotal += lineVal;
      const existing = map.get(item.category) || {
        units: 0,
        entries: 0,
        value: 0,
        topItemName: '',
        topItemValue: -1,
      };
      existing.units += item.quantity;
      existing.entries += 1;
      existing.value += lineVal;
      if (lineVal > existing.topItemValue) {
        existing.topItemValue = lineVal;
        existing.topItemName = item.name;
      }
      map.set(item.category, existing);
    }

    const totalPortfolio = totalUnsold + totalSoldCash;
    const recoveryPct =
      totalPortfolio > 0 ? Math.round((totalSoldCash / totalPortfolio) * 100) : 0;
    const insuranceEst = Math.round(totalUnsold * 1.75);

    const rows = Array.from(map.entries())
      .map(([category, data], idx) => {
        const rawShare = scopedTotal > 0 ? (data.value / scopedTotal) * 100 : 0;
        const catIndex = STOCKTAKE_CATEGORIES.indexOf(
          category as (typeof STOCKTAKE_CATEGORIES)[number]
        );
        return {
          category,
          units: data.units,
          entries: data.entries,
          value: data.value,
          topItemName: data.topItemName,
          sharePct: rawShare,
          color: getCategoryColor(category, catIndex >= 0 ? catIndex : idx),
        };
      })
      .sort((a, b) => b.value - a.value || b.units - a.units);

    return {
      rows,
      scopedTotal,
      totalUnsold,
      totalSoldCash,
      recoveryPct,
      insuranceEst,
      safetyCount,
    };
  }, [items, scope]);

  const activeCategory = useMemo(() => {
    const candidate = hoveredCategory ?? pinnedCategory;
    if (candidate && analytics.rows.some((r) => r.category === candidate)) {
      return candidate;
    }
    return null;
  }, [hoveredCategory, pinnedCategory, analytics.rows]);

  const activeRow = useMemo(
    () => analytics.rows.find((r) => r.category === activeCategory) ?? null,
    [analytics.rows, activeCategory]
  );

  // Compute SVG Donut segments
  const donutSegments = useMemo(() => {
    const radius = 80;
    const circumference = 2 * Math.PI * radius;
    const hasMultiplePositive = analytics.rows.filter((r) => r.value > 0).length > 1;
    let offset = 0;

    return analytics.rows
      .filter((r) => r.value > 0)
      .map((row) => {
        const rawLength = (row.sharePct / 100) * circumference;
        const gap = hasMultiplePositive ? Math.min(3.5, rawLength * 0.25) : 0;
        const arcLength = Math.max(1.5, rawLength - gap);
        const segment = {
          ...row,
          radius,
          circumference,
          arcLength,
          dashOffset: -offset,
        };
        offset += rawLength;
        return segment;
      });
  }, [analytics.rows]);

  if (items.length === 0) return null;

  const scopeLabel =
    scope === 'unsold'
      ? 'Unsold Valuation'
      : scope === 'sold'
        ? 'Sold Cash Earned'
        : 'Total Shed Value';

  function handleSelectCategory(category: string) {
    setPinnedCategory((prev) => (prev === category ? null : category));
  }

  return (
    <section
      id="breakdown"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4 shadow-xs dark:shadow-none print-card"
    >
      {/* Header + Valuation Scope Segmented Control */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <PieChart className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Category Valuation Breakdown
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {scopeLabel} across {analytics.rows.length}{' '}
              {analytics.rows.length === 1 ? 'category' : 'categories'}
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Valuation chart scope"
          className="inline-flex bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-[11px] font-medium no-print"
        >
          {(
            [
              { id: 'unsold', label: 'Unsold' },
              { id: 'all', label: 'All Value' },
              { id: 'sold', label: 'Sold Cash' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={scope === tab.id}
              onClick={() => setScope(tab.id)}
              className={`px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                scope === tab.id
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Sell-Through Progress + Insurance Guidance */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-600 dark:text-slate-400">Cash Recovery Progress</span>
            <span className="font-mono tabular-nums font-semibold text-sky-600 dark:text-sky-400">
              {analytics.recoveryPct}%
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-900 overflow-hidden">
            <div
              className="h-full bg-sky-500 rounded-full transition-all duration-300"
              style={{
                width: `${Math.max(analytics.totalSoldCash > 0 ? 4 : 0, analytics.recoveryPct)}%`,
              }}
            />
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
            ${Math.round(analytics.totalSoldCash).toLocaleString('en-NZ')} sold · $
            {Math.round(analytics.totalUnsold).toLocaleString('en-NZ')} remaining
          </div>
        </div>

        <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex items-start justify-between gap-2">
          <div>
            <div className="text-xs text-slate-600 dark:text-slate-400 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Est. New Replacement Value</span>
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
              ${analytics.insuranceEst.toLocaleString('en-NZ')} NZD
            </div>
            <div className="text-[11px] text-slate-500">
              NZ contents insurance benchmark (~1.75x used)
            </div>
          </div>
          {analytics.safetyCount > 0 && (
            <div className="text-[11px] font-medium text-amber-600 dark:text-amber-300 inline-flex items-center gap-1 shrink-0">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{analytics.safetyCount} flagged</span>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Donut Chart + Category Allocation List */}
      {analytics.scopedTotal <= 0 ? (
        <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center space-y-1.5">
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {scope === 'sold'
              ? 'No sold items recorded yet.'
              : 'All logged items are currently marked sold or valued at $0 NZD.'}
          </p>
          <p className="text-[11px] text-slate-500">
            Switch to{' '}
            <button
              type="button"
              onClick={() => setScope(scope === 'sold' ? 'unsold' : 'all')}
              className="text-emerald-600 dark:text-emerald-400 font-semibold underline"
            >
              {scope === 'sold' ? 'Unsold' : 'All Value'}
            </button>{' '}
            to view category percentages.
          </p>
        </div>
      ) : (
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-4">
          {/* Proportional Stacked Distribution Bar */}
          <div className="space-y-1.5">
            <div
              className="h-3 w-full rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-950 flex gap-px"
              role="img"
              aria-label={`Stacked valuation bar across ${donutSegments.length} categories`}
            >
              {donutSegments.map((seg) => {
                const isActive = activeCategory === seg.category;
                const isDimmed = activeCategory !== null && !isActive;
                return (
                  <button
                    key={`bar-${seg.category}`}
                    type="button"
                    aria-label={`${seg.category}: ${formatPct(seg.sharePct)}, $${Math.round(seg.value).toLocaleString('en-NZ')} NZD`}
                    onMouseEnter={() => setHoveredCategory(seg.category)}
                    onMouseLeave={() => setHoveredCategory(null)}
                    onFocus={() => setHoveredCategory(seg.category)}
                    onBlur={() => setHoveredCategory(null)}
                    onClick={() => handleSelectCategory(seg.category)}
                    style={{
                      width: `${Math.max(1.5, seg.sharePct)}%`,
                      backgroundColor: seg.color,
                      opacity: isDimmed ? 0.35 : 1,
                    }}
                    className="h-full transition-opacity duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    title={`${seg.category}: ${formatPct(seg.sharePct)} ($${Math.round(seg.value).toLocaleString('en-NZ')} NZD)`}
                  />
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            {/* Interactive SVG Donut Chart */}
            <div className="md:col-span-5 flex flex-col items-center justify-center gap-2.5">
              <div className="relative w-52 h-52 sm:w-56 sm:h-56">
                <svg
                  viewBox="0 0 220 220"
                  className="w-full h-full overflow-visible"
                  role="img"
                  aria-label="Tool category valuation donut chart"
                >
                  {/* Background Ring Track */}
                  <circle
                    cx="110"
                    cy="110"
                    r="80"
                    fill="none"
                    className="stroke-slate-100 dark:stroke-slate-800/80"
                    strokeWidth="22"
                  />

                  {/* Interactive Category Slices */}
                  <g transform="rotate(-90 110 110)">
                    {donutSegments.map((seg) => {
                      const isActive = activeCategory === seg.category;
                      const isDimmed = activeCategory !== null && !isActive;
                      return (
                        <circle
                          key={seg.category}
                          cx="110"
                          cy="110"
                          r={seg.radius}
                          fill="none"
                          stroke={seg.color}
                          strokeWidth={isActive ? 28 : 22}
                          strokeDasharray={`${seg.arcLength} ${seg.circumference}`}
                          strokeDashoffset={seg.dashOffset}
                          strokeLinecap="butt"
                          opacity={isDimmed ? 0.35 : 1}
                          tabIndex={0}
                          role="button"
                          aria-label={`Inspect ${seg.category}: ${formatPct(seg.sharePct)}`}
                          aria-pressed={pinnedCategory === seg.category}
                          onMouseEnter={() => setHoveredCategory(seg.category)}
                          onMouseLeave={() => setHoveredCategory(null)}
                          onFocus={() => setHoveredCategory(seg.category)}
                          onBlur={() => setHoveredCategory(null)}
                          onClick={() => handleSelectCategory(seg.category)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleSelectCategory(seg.category);
                            }
                          }}
                          className="cursor-pointer transition-all duration-200 focus:outline-none"
                        />
                      );
                    })}
                  </g>
                </svg>

                {/* Center Telemetry Readout */}
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-7">
                  {activeRow ? (
                    <>
                      <span
                        className="text-[11px] font-semibold leading-tight line-clamp-2 max-w-[125px]"
                        style={{ color: activeRow.color }}
                      >
                        {activeRow.category}
                      </span>
                      <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                        {formatPct(activeRow.sharePct)}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        ${Math.round(activeRow.value).toLocaleString('en-NZ')} NZD
                      </span>
                      <span className="text-[10px] text-slate-500 mt-0.5 font-mono tabular-nums">
                        {activeRow.units} {activeRow.units === 1 ? 'unit' : 'units'}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {scopeLabel}
                      </span>
                      <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                        ${Math.round(analytics.scopedTotal).toLocaleString('en-NZ')}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold">
                        NZD · 100%
                      </span>
                      <span className="text-[10px] text-slate-500 mt-0.5">
                        Tap a slice to inspect
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Active Selection / Ledger Filter Quick Action */}
              {activeRow && (
                <div className="w-full flex flex-wrap items-center justify-center gap-2 text-xs no-print">
                  {onFilterLedgerCategory && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextCat =
                          activeCategoryFilter === activeRow.category
                            ? 'all'
                            : activeRow.category;
                        onFilterLedgerCategory(nextCat);
                        if (nextCat !== 'all') {
                          document
                            .getElementById('ledger')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                      }}
                      className="min-h-[34px] px-3 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-500/40 text-emerald-800 dark:text-emerald-300 font-semibold inline-flex items-center gap-1.5 transition"
                    >
                      <Filter className="w-3 h-3" />
                      <span>
                        {activeCategoryFilter === activeRow.category
                          ? `Filtered: ${activeRow.category} (Clear)`
                          : `Filter Ledger`}
                      </span>
                      {activeCategoryFilter !== activeRow.category && (
                        <ArrowUpRight className="w-3 h-3" />
                      )}
                    </button>
                  )}
                  {pinnedCategory && (
                    <button
                      type="button"
                      onClick={() => setPinnedCategory(null)}
                      className="min-h-[34px] px-2.5 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-medium inline-flex items-center gap-1 transition"
                    >
                      <X className="w-3 h-3" />
                      <span>Reset Focus</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Interactive Category Breakdown Rows */}
            <div className="md:col-span-7 space-y-1.5">
              {analytics.rows.map((row) => {
                const isActive = activeCategory === row.category;
                const isPinned = pinnedCategory === row.category;
                const isLedgerFiltered = activeCategoryFilter === row.category;

                return (
                  <button
                    key={row.category}
                    type="button"
                    onMouseEnter={() => setHoveredCategory(row.category)}
                    onMouseLeave={() => setHoveredCategory(null)}
                    onFocus={() => setHoveredCategory(row.category)}
                    onBlur={() => setHoveredCategory(null)}
                    onClick={() => handleSelectCategory(row.category)}
                    aria-pressed={isPinned}
                    className={`w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                      isActive || isLedgerFiltered
                        ? 'bg-slate-50 dark:bg-slate-950 border-emerald-400 dark:border-emerald-500/50'
                        : 'bg-transparent border-transparent hover:bg-slate-50 dark:hover:bg-slate-950/60 hover:border-slate-200 dark:hover:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: row.color }}
                          aria-hidden="true"
                        />
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {row.category}
                        </span>
                        <span className="text-[11px] text-slate-500 font-mono tabular-nums shrink-0">
                          {row.units}u
                        </span>
                        {isLedgerFiltered && (
                          <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                            · Filtered
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                        <span className="text-slate-700 dark:text-slate-300">
                          ${Math.round(row.value).toLocaleString('en-NZ')}
                        </span>
                        <span
                          className="font-bold min-w-[42px] text-right"
                          style={{ color: row.color }}
                        >
                          {formatPct(row.sharePct)}
                        </span>
                      </div>
                    </div>

                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-950 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(2, row.sharePct)}%`,
                          backgroundColor: row.color,
                        }}
                      />
                    </div>

                    {isActive && row.topItemName && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        Top item: {row.topItemName} · {row.entries}{' '}
                        {row.entries === 1 ? 'entry' : 'entries'}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
