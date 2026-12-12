import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  CopyPlus,
  DollarSign,
  Edit3,
  FileSpreadsheet,
  FileText,
  Gavel,
  Loader2,
  Minus,
  PackageOpen,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { buildNzListingText } from '../lib/listingFormat';
import {
  ITEM_CONDITIONS,
  STOCKTAKE_CATEGORIES,
  type ItemStatus,
  type StocktakeItem,
} from '../types/stocktake';
import type { ListingOptimizerTarget } from './ListingOptimizerModal';

interface StocktakeLedgerProps {
  items: StocktakeItem[];
  loading: boolean;
  isSignedIn: boolean;
  linkedSheetTitle?: string;
  onOpenSheetsModal?: () => void;
  onExportPdf?: (targetItems: StocktakeItem[], filterSummary?: string) => void;
  onEditItem: (item: StocktakeItem) => void;
  onUpdateStatus: (item: StocktakeItem, status: ItemStatus, soldPriceNzd?: number) => Promise<void>;
  onAdjustQuantity: (item: StocktakeItem, nextQty: number) => Promise<void>;
  onDuplicateItem: (item: StocktakeItem) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onBatchUpdateStatus: (items: StocktakeItem[], status: ItemStatus) => Promise<void>;
  onBatchDeleteItems: (itemIds: string[]) => Promise<void>;
  onBatchAiReprice: (items: StocktakeItem[]) => Promise<void>;
  onOpenListingOptimizer: (target: ListingOptimizerTarget, itemId: string) => void;
  onRequestSignIn: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
  categoryFilter?: string;
  onCategoryFilterChange?: (next: string) => void;
}

type StatusFilter = 'all' | ItemStatus;
type SortOption = 'newest' | 'oldest' | 'value-desc' | 'value-asc' | 'name-asc';

function formatNzd(amount: number): string {
  return `$${Math.round(amount).toLocaleString('en-NZ')}`;
}

export const StocktakeLedger: React.FC<StocktakeLedgerProps> = ({
  items,
  loading,
  isSignedIn,
  linkedSheetTitle,
  onOpenSheetsModal,
  onExportPdf,
  onEditItem,
  onUpdateStatus,
  onAdjustQuantity,
  onDuplicateItem,
  onDeleteItem,
  onBatchUpdateStatus,
  onBatchDeleteItems,
  onBatchAiReprice,
  onOpenListingOptimizer,
  onRequestSignIn,
  onNotify,
  categoryFilter: controlledCategoryFilter,
  onCategoryFilterChange,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [internalCategoryFilter, setInternalCategoryFilter] = useState<string>('all');
  const categoryFilter = controlledCategoryFilter ?? internalCategoryFilter;
  const setCategoryFilter = (next: string) => {
    setInternalCategoryFilter(next);
    onCategoryFilterChange?.(next);
  };
  const [conditionFilter, setConditionFilter] = useState<string>('all');
  const [safetyOnly, setSafetyOnly] = useState<boolean>(false);
  const [minPriceInput, setMinPriceInput] = useState<string>('');
  const [maxPriceInput, setMaxPriceInput] = useState<string>('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState<boolean>(true);
  const [sortBy, setSortBy] = useState<SortOption>('newest');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);

  const [sellingItemId, setSellingItemId] = useState<string | null>(null);
  const [soldInputPrice, setSoldInputPrice] = useState<string>('0');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const statusCounts = useMemo(() => {
    const counts = { all: items.length, unsold: 0, listed: 0, sold: 0, safety: 0 };
    for (const item of items) {
      if (item.status === 'sold') counts.sold += 1;
      else if (item.status === 'listed') counts.listed += 1;
      else counts.unsold += 1;
      if (item.safetyFlag.trim()) counts.safety += 1;
    }
    return counts;
  }, [items]);

  const parsedMinPrice = minPriceInput.trim() === '' ? null : Number(minPriceInput);
  const parsedMaxPrice = maxPriceInput.trim() === '' ? null : Number(maxPriceInput);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    statusFilter !== 'all' ||
    categoryFilter !== 'all' ||
    conditionFilter !== 'all' ||
    safetyOnly ||
    minPriceInput.trim() !== '' ||
    maxPriceInput.trim() !== '';

  function resetAllFilters() {
    setSearchQuery('');
    setStatusFilter('all');
    setCategoryFilter('all');
    setConditionFilter('all');
    setSafetyOnly(false);
    setMinPriceInput('');
    setMaxPriceInput('');
  }

  function applyPricePreset(minVal: string, maxVal: string) {
    setMinPriceInput(minVal);
    setMaxPriceInput(maxVal);
  }

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const minP = parsedMinPrice !== null && Number.isFinite(parsedMinPrice) ? parsedMinPrice : null;
    const maxP = parsedMaxPrice !== null && Number.isFinite(parsedMaxPrice) ? parsedMaxPrice : null;

    const list = items.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (conditionFilter !== 'all' && item.condition !== conditionFilter) return false;
      if (safetyOnly && !item.safetyFlag.trim()) return false;

      const effectiveValue = item.status === 'sold' ? item.soldPriceNzd : item.priceNzd * item.quantity;
      if (minP !== null && effectiveValue < minP) return false;
      if (maxP !== null && effectiveValue > maxP) return false;

      if (q) {
        const hay = `${item.name} ${item.category} ${item.condition} ${item.notes} ${item.bestPlatform} ${item.safetyFlag}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      const aVal = a.status === 'sold' ? a.soldPriceNzd : a.priceNzd * a.quantity;
      const bVal = b.status === 'sold' ? b.soldPriceNzd : b.priceNzd * b.quantity;
      if (sortBy === 'value-desc') return bVal - aVal;
      if (sortBy === 'value-asc') return aVal - bVal;
      if (sortBy === 'name-asc') return a.name.localeCompare(b.name);
      if (sortBy === 'oldest') return a.createdAtMs - b.createdAtMs;
      return b.createdAtMs - a.createdAtMs;
    });
  }, [
    items,
    searchQuery,
    statusFilter,
    categoryFilter,
    conditionFilter,
    safetyOnly,
    parsedMinPrice,
    parsedMaxPrice,
    sortBy,
  ]);

  // Keep selectedIds synced with existing items
  useEffect(() => {
    const validIds = new Set(items.map((i) => i.id));
    setSelectedIds((prev) => {
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
      });
      return next.size === prev.size ? prev : next;
    });
  }, [items]);

  const selectedVisibleCount = useMemo(
    () => filteredItems.filter((item) => selectedIds.has(item.id)).length,
    [filteredItems, selectedIds]
  );

  const allVisibleSelected =
    filteredItems.length > 0 && selectedVisibleCount === filteredItems.length;
  const someVisibleSelected =
    selectedVisibleCount > 0 && selectedVisibleCount < filteredItems.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const selectedItems = useMemo(
    () => items.filter((item) => selectedIds.has(item.id)),
    [items, selectedIds]
  );

  const selectedTotalValue = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.priceNzd * item.quantity, 0),
    [selectedItems]
  );

  function toggleItemSelection(itemId: string) {
    setConfirmBatchDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setConfirmBatchDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredItems.forEach((item) => next.delete(item.id));
      } else {
        filteredItems.forEach((item) => next.add(item.id));
      }
      return next;
    });
  }

  function clearSelection() {
    setSelectedIds(new Set());
    setConfirmBatchDelete(false);
  }

  async function handleBatchStatus(status: ItemStatus) {
    if (selectedItems.length === 0) return;
    setBatchBusy(true);
    try {
      await onBatchUpdateStatus(selectedItems, status);
      clearSelection();
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleBatchDelete() {
    if (selectedItems.length === 0) return;
    setBatchBusy(true);
    try {
      await onBatchDeleteItems(selectedItems.map((i) => i.id));
      clearSelection();
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleBatchReprice() {
    if (selectedItems.length === 0) return;
    setBatchBusy(true);
    try {
      await onBatchAiReprice(selectedItems.slice(0, 15));
      clearSelection();
    } finally {
      setBatchBusy(false);
    }
  }

  async function handleConfirmSale(item: StocktakeItem) {
    setBusyId(item.id);
    try {
      const cash = Math.max(0, Number(soldInputPrice) || 0);
      await onUpdateStatus(item, 'sold', cash);
      setSellingItemId(null);
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickStatus(item: StocktakeItem, nextStatus: ItemStatus) {
    setBusyId(item.id);
    try {
      await onUpdateStatus(
        item,
        nextStatus,
        nextStatus === 'sold' ? item.priceNzd * item.quantity : 0
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete(itemId: string) {
    setBusyId(itemId);
    try {
      await onDeleteItem(itemId);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section
      id="ledger"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs dark:shadow-none print-card"
    >
      {/* Header & Controls */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-base text-slate-900 dark:text-white">
                Stocktake Ledger
              </h2>
              {isSignedIn && linkedSheetTitle && onOpenSheetsModal && (
                <button
                  type="button"
                  onClick={onOpenSheetsModal}
                  className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:text-emerald-600 dark:hover:text-emerald-300 inline-flex items-center gap-1 transition"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span className="truncate max-w-[140px]">Sync: {linkedSheetTitle}</span>
                </button>
              )}
              {onExportPdf && items.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const exportList = filteredItems.length > 0 ? filteredItems : items;
                    const summaryParts: string[] = [];
                    if (statusFilter !== 'all') summaryParts.push(`Status: ${statusFilter}`);
                    if (categoryFilter !== 'all') summaryParts.push(categoryFilter);
                    if (conditionFilter !== 'all') summaryParts.push(conditionFilter);
                    if (safetyOnly) summaryParts.push('Safety Flagged');
                    onExportPdf(
                      exportList,
                      summaryParts.length > 0 ? summaryParts.join(', ') : undefined
                    );
                  }}
                  className="min-h-[30px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    PDF Report{hasActiveFilters && filteredItems.length > 0 ? ` (${filteredItems.length})` : ''}
                  </span>
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Showing {filteredItems.length} of {items.length} entries
            </p>
          </div>

          {/* Status Segmented Tabs */}
          <div
            role="tablist"
            aria-label="Filter by status"
            className="inline-flex max-w-full overflow-x-auto bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium"
          >
            {(
              [
                { id: 'all', label: 'All', count: statusCounts.all },
                { id: 'unsold', label: 'Unsold', count: statusCounts.unsold },
                { id: 'listed', label: 'Listed', count: statusCounts.listed },
                { id: 'sold', label: 'Sold', count: statusCounts.sold },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={statusFilter === tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2.5 py-1.5 rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                  statusFilter === tab.id
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    statusFilter === tab.id ? 'text-emerald-100' : 'text-slate-500'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Row 1: Search, Category, Sort & Filters Toggle */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <div className="sm:col-span-5 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tools, brand, shelf..."
              className="w-full min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl pl-8 pr-3 text-xs text-slate-900 dark:text-white focus:outline-none"
            />
          </div>

          <div className="sm:col-span-3">
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-2.5 text-xs text-slate-900 dark:text-white focus:outline-none"
            >
              <option value="all">All Categories</option>
              {STOCKTAKE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <select
              aria-label="Sort stocktake items"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="w-full min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-2.5 text-xs text-slate-900 dark:text-white focus:outline-none"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="value-desc">Highest Value</option>
              <option value="value-asc">Lowest Value</option>
              <option value="name-asc">Name A–Z</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <button
              type="button"
              onClick={() => setShowAdvancedFilters((v) => !v)}
              aria-expanded={showAdvancedFilters}
              className={`w-full min-h-[40px] px-2.5 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap ${
                showAdvancedFilters || conditionFilter !== 'all' || minPriceInput || maxPriceInput
                  ? 'bg-emerald-50 dark:bg-slate-800 border-emerald-400 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Filters</span>
            </button>
          </div>
        </div>

        {/* Row 2: Condition & Price Range ($ NZD) Controls */}
        {showAdvancedFilters && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by condition"
              value={conditionFilter}
              onChange={(e) => setConditionFilter(e.target.value)}
              className="min-h-[38px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-2.5 text-xs text-slate-900 dark:text-white focus:outline-none"
            >
              <option value="all">All Conditions</option>
              {ITEM_CONDITIONS.map((cond) => (
                <option key={cond} value={cond}>
                  {cond}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">NZD:</span>
              <input
                type="number"
                min={0}
                max={1000000}
                aria-label="Minimum NZD price"
                value={minPriceInput}
                onChange={(e) => setMinPriceInput(e.target.value)}
                placeholder="Min $"
                className="w-20 min-h-[38px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none"
              />
              <span className="text-slate-400 dark:text-slate-600 text-xs">–</span>
              <input
                type="number"
                min={0}
                max={1000000}
                aria-label="Maximum NZD price"
                value={maxPriceInput}
                onChange={(e) => setMaxPriceInput(e.target.value)}
                placeholder="Max $"
                className="w-20 min-h-[38px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none"
              />
            </div>

            <div className="inline-flex bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-[11px] font-medium">
              {(
                [
                  { label: 'Any $', min: '', max: '' },
                  { label: '< $50', min: '', max: '50' },
                  { label: '$50–$200', min: '50', max: '200' },
                  { label: '$200+', min: '200', max: '' },
                ] as const
              ).map((preset) => {
                const isActive =
                  minPriceInput === preset.min && maxPriceInput === preset.max;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyPricePreset(preset.min, preset.max)}
                    className={`px-2 py-1 rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {statusCounts.safety > 0 && (
              <button
                type="button"
                onClick={() => setSafetyOnly((v) => !v)}
                className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap ${
                  safetyOnly
                    ? 'bg-amber-100 dark:bg-amber-500/20 border-amber-400 dark:border-amber-500/50 text-amber-800 dark:text-amber-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-amber-700 dark:text-amber-300/80 hover:text-amber-900 dark:hover:text-amber-200'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Safety ({statusCounts.safety})</span>
              </button>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="ml-auto text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 underline"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bulk Action Bar when >= 1 item is selected */}
      {isSignedIn && selectedItems.length > 0 && (
        <div className="px-4 py-3 bg-emerald-50 dark:bg-emerald-950/35 border-b border-emerald-200 dark:border-emerald-500/30 flex flex-wrap items-center justify-between gap-2.5 no-print">
          <div className="flex items-center gap-2.5 text-xs">
            <span className="font-semibold text-emerald-900 dark:text-emerald-200 font-mono tabular-nums">
              {selectedItems.length} selected ({formatNzd(selectedTotalValue)} NZD)
            </span>
            <button
              type="button"
              onClick={clearSelection}
              className="text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 underline"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>

          {!confirmBatchDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => handleBatchStatus('sold')}
                className="min-h-[38px] px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs rounded-xl inline-flex items-center gap-1.5 transition whitespace-nowrap"
              >
                {batchBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <DollarSign className="w-3.5 h-3.5" />
                )}
                <span>Mark Sold</span>
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={() => handleBatchStatus('listed')}
                className="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-900 dark:text-slate-100 font-semibold text-xs rounded-xl border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 transition whitespace-nowrap"
              >
                <Tag className="w-3.5 h-3.5 text-amber-600 dark:text-amber-300" />
                <span>Mark Listed</span>
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={() => handleBatchStatus('unsold')}
                className="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200 font-medium text-xs rounded-xl border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 transition whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reopen</span>
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={handleBatchReprice}
                title="Refresh NZ resale estimates using Hybrid AI Workers (up to 15 items)"
                className="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-emerald-700 dark:text-emerald-300 font-semibold text-xs rounded-xl border border-emerald-300 dark:border-emerald-500/35 inline-flex items-center gap-1.5 transition whitespace-nowrap"
              >
                {batchBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>AI Reprice{selectedItems.length > 15 ? ' (15)' : ''}</span>
              </button>

              <button
                type="button"
                disabled={batchBusy}
                onClick={() => setConfirmBatchDelete(true)}
                className="min-h-[38px] px-3 py-1.5 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/70 dark:hover:bg-rose-900/80 disabled:opacity-50 text-rose-700 dark:text-rose-200 font-semibold text-xs rounded-xl border border-rose-200 dark:border-rose-500/40 inline-flex items-center gap-1.5 transition whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete ({selectedItems.length})</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-rose-800 dark:text-rose-200 font-medium">
                Delete {selectedItems.length} selected item(s)?
              </span>
              <button
                type="button"
                disabled={batchBusy}
                onClick={handleBatchDelete}
                className="min-h-[38px] px-3.5 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold rounded-xl inline-flex items-center gap-1.5 transition"
              >
                {batchBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm Delete</span>
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => setConfirmBatchDelete(false)}
                className="min-h-[38px] px-3 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-transparent rounded-xl transition"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div className="p-6 space-y-3">
          {[1, 2, 3].map((row) => (
            <div
              key={row}
              className="h-14 rounded-xl bg-slate-100 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800/80 animate-pulse"
            />
          ))}
        </div>
      )}

      {/* Signed-Out / Empty State */}
      {!loading && !isSignedIn && (
        <div className="p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center mx-auto">
            <PackageOpen className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-sm mx-auto">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Sign in to load your cloud shed ledger
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Your stocktake syncs automatically between your phone in the shed and your desktop browser.
            </p>
          </div>
          <button
            type="button"
            onClick={onRequestSignIn}
            className="min-h-[44px] px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-xl transition"
          >
            Sign in with Google
          </button>
        </div>
      )}

      {!loading && isSignedIn && filteredItems.length === 0 && (
        <div className="p-8 text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center mx-auto">
            <PackageOpen className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            {items.length === 0 ? 'No shed items logged yet' : 'No matching items'}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-sm mx-auto">
            {items.length === 0
              ? 'Snap a photo, read a spec plate, or dictate an item on the left to start valuing your shed.'
              : 'No items match your active search, price range, condition, or status filters.'}
          </p>
          {items.length > 0 && hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="min-h-[40px] px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 transition"
            >
              Reset All Filters
            </button>
          )}
        </div>
      )}

      {/* Desktop High-Density Table */}
      {!loading && isSignedIn && filteredItems.length > 0 && (
        <>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-transparent">
                  <th className="py-2.5 pl-4 pr-2 w-10 no-print">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      aria-label="Select all visible items"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-emerald-500 focus:ring-emerald-500 cursor-pointer accent-emerald-500"
                    />
                  </th>
                  <th className="py-2.5 px-3">Item &amp; Notes</th>
                  <th className="py-2.5 px-3 text-right">Qty</th>
                  <th className="py-2.5 px-3 text-right">Est. NZD</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-4 text-right no-print">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80 text-xs">
                {filteredItems.map((item) => {
                  const totalEst = item.priceNzd * item.quantity;
                  const isSold = item.status === 'sold';
                  const isSellingThis = sellingItemId === item.id;
                  const isDeletingThis = confirmDeleteId === item.id;
                  const isSelected = selectedIds.has(item.id);

                  return (
                    <React.Fragment key={item.id}>
                      <tr
                        className={`transition-colors align-top ${
                          isSelected
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/20'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/35'
                        }`}
                      >
                        <td className="py-3 pl-4 pr-2 no-print">
                          <input
                            type="checkbox"
                            aria-label={`Select ${item.name}`}
                            checked={isSelected}
                            onChange={() => toggleItemSelection(item.id)}
                            className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 text-emerald-500 focus:ring-emerald-500 cursor-pointer accent-emerald-500 mt-0.5"
                          />
                        </td>

                        <td className="py-3 px-3 max-w-[290px]">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                            {item.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                            <span>{item.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.condition}</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.bestPlatform}</span>
                          </div>
                          {item.notes && (
                            <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                              {item.notes}
                            </p>
                          )}
                          {item.safetyFlag && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>{item.safetyFlag}</span>
                            </p>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1 no-print-qty">
                            <button
                              type="button"
                              disabled={item.quantity <= 1 || busyId === item.id}
                              onClick={() => onAdjustQuantity(item, item.quantity - 1)}
                              aria-label={`Decrease quantity of ${item.name}`}
                              className="w-6 h-6 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-35 text-slate-700 dark:text-slate-300 inline-flex items-center justify-center transition no-print"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-6 text-center">{item.quantity}</span>
                            <button
                              type="button"
                              disabled={item.quantity >= 10000 || busyId === item.id}
                              onClick={() => onAdjustQuantity(item, item.quantity + 1)}
                              aria-label={`Increase quantity of ${item.name}`}
                              className="w-6 h-6 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-35 text-slate-700 dark:text-slate-300 inline-flex items-center justify-center transition no-print"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatNzd(totalEst)}
                          </div>
                          {item.quantity > 1 && (
                            <div className="text-[11px] text-slate-500">
                              {formatNzd(item.priceNzd)} ea
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          {isSold ? (
                            <div>
                              <span className="text-sky-700 dark:text-sky-400 font-semibold">
                                Sold
                              </span>
                              <div className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                {formatNzd(item.soldPriceNzd)} cash
                              </div>
                            </div>
                          ) : item.status === 'listed' ? (
                            <span className="text-amber-700 dark:text-amber-300 font-medium">
                              Listed
                            </span>
                          ) : (
                            <span className="text-slate-600 dark:text-slate-300 font-medium">
                              Unsold
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 lg:px-4 text-right whitespace-nowrap no-print">
                          <div className="inline-flex items-center gap-1">
                            {!isSold ? (
                              <>
                                <button
                                  type="button"
                                  disabled={busyId === item.id}
                                  onClick={() => {
                                    setSellingItemId(item.id);
                                    setSoldInputPrice(String(Math.round(totalEst)));
                                    setConfirmDeleteId(null);
                                  }}
                                  title="Mark Sold"
                                  className="min-h-[38px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-600/15 dark:hover:bg-emerald-600/30 text-emerald-700 dark:text-emerald-300 font-medium text-[11px] inline-flex items-center gap-1 transition"
                                >
                                  <DollarSign className="w-3.5 h-3.5" />
                                  <span>Sold</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === item.id}
                                  onClick={() =>
                                    handleQuickStatus(
                                      item,
                                      item.status === 'listed' ? 'unsold' : 'listed'
                                    )
                                  }
                                  className="min-h-[38px] lg:min-h-[34px] px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[11px] transition"
                                >
                                  {item.status === 'listed' ? 'Unlist' : 'List'}
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => handleQuickStatus(item, 'unsold')}
                                title="Mark Unsold"
                                className="min-h-[38px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[11px] inline-flex items-center gap-1 transition"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Reopen</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                onOpenListingOptimizer(
                                  {
                                    name: item.name,
                                    category: item.category,
                                    condition: item.condition,
                                    quantity: item.quantity,
                                    priceNzd: item.priceNzd,
                                    priceRangeLowNzd: item.priceRangeLowNzd,
                                    priceRangeHighNzd: item.priceRangeHighNzd,
                                    notes: item.notes,
                                    bestPlatform: item.bestPlatform,
                                    safetyFlag: item.safetyFlag,
                                  },
                                  item.id
                                )
                              }
                              aria-label={`Direct Trade Me draft & AI listing for ${item.name}`}
                              title="Direct Trade Me draft & AI listing"
                              className="min-h-[38px] min-w-[38px] lg:min-h-[34px] lg:min-w-[34px] rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-emerald-700 dark:text-emerald-300 inline-flex items-center justify-center transition"
                            >
                              <Gavel className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(buildNzListingText(item));
                                  onNotify(`Copied NZ listing for "${item.name}".`, 'success');
                                } catch {
                                  onNotify('Clipboard unavailable.', 'error');
                                }
                              }}
                              aria-label={`Copy listing for ${item.name}`}
                              title="Copy NZ listing text"
                              className="min-h-[38px] min-w-[38px] lg:min-h-[34px] lg:min-w-[34px] rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 inline-flex items-center justify-center transition"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => onEditItem(item)}
                              aria-label={`Edit ${item.name}`}
                              title="Edit item"
                              className="min-h-[38px] min-w-[38px] lg:min-h-[34px] lg:min-w-[34px] rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 inline-flex items-center justify-center transition"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => onDuplicateItem(item)}
                              aria-label={`Duplicate ${item.name}`}
                              title="Duplicate item"
                              className="min-h-[38px] min-w-[38px] lg:min-h-[34px] lg:min-w-[34px] rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 inline-flex items-center justify-center transition"
                            >
                              <CopyPlus className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(isDeletingThis ? null : item.id);
                                setSellingItemId(null);
                              }}
                              aria-label={`Delete ${item.name}`}
                              className="min-h-[38px] min-w-[38px] lg:min-h-[34px] lg:min-w-[34px] rounded-lg bg-slate-100 hover:bg-rose-100 dark:bg-slate-800 dark:hover:bg-rose-950 text-slate-500 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-300 inline-flex items-center justify-center transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isSellingThis && (
                        <tr className="bg-slate-50 dark:bg-slate-950/70 no-print">
                          <td colSpan={6} className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
                              <span className="text-slate-700 dark:text-slate-300 font-medium">
                                Cash earned ($ NZD):
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={1000000}
                                value={soldInputPrice}
                                onChange={(e) => setSoldInputPrice(e.target.value)}
                                className="w-28 min-h-[36px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                              />
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => handleConfirmSale(item)}
                                className="min-h-[36px] px-3 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg inline-flex items-center gap-1 transition"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Confirm Sale</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setSellingItemId(null)}
                                className="min-h-[36px] px-3 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-transparent rounded-lg transition"
                              >
                                Cancel
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}

                      {isDeletingThis && (
                        <tr className="bg-rose-50 dark:bg-rose-950/25 no-print">
                          <td colSpan={6} className="px-4 py-2.5">
                            <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
                              <span className="text-rose-800 dark:text-rose-200">
                                Remove "{item.name}" from stocktake?
                              </span>
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => handleConfirmDelete(item.id)}
                                className="min-h-[36px] px-3 bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-lg transition"
                              >
                                Delete Item
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="min-h-[36px] px-3 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-transparent rounded-lg transition"
                              >
                                Cancel
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Touch-First List (< md): 1-col in Portrait, 2-col Cards in Landscape */}
          <div className="md:hidden">
            <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 no-print">
              <label className="inline-flex items-center gap-2.5 min-h-[36px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 accent-emerald-500"
                />
                <span className="font-medium">
                  {allVisibleSelected ? 'Deselect all' : 'Select all visible'}
                </span>
              </label>
              <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {selectedIds.size} selected
              </span>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800/80 sm:divide-y-0 sm:grid sm:grid-cols-2 sm:gap-2.5 sm:p-3">
            {filteredItems.map((item) => {
              const totalEst = item.priceNzd * item.quantity;
              const isSold = item.status === 'sold';
              const isSellingThis = sellingItemId === item.id;
              const isDeletingThis = confirmDeleteId === item.id;
              const isSelected = selectedIds.has(item.id);

              return (
                <div
                  key={item.id}
                  className={`p-3.5 sm:p-3.5 sm:rounded-xl sm:border sm:border-slate-200 dark:sm:border-slate-800/90 space-y-2.5 transition-colors ${
                    isSelected
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/20'
                      : 'sm:bg-slate-50/70 dark:sm:bg-slate-950/40'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <label className="min-h-[44px] min-w-[32px] flex items-start justify-center pt-1 cursor-pointer no-print">
                      <input
                        type="checkbox"
                        aria-label={`Select ${item.name}`}
                        checked={isSelected}
                        onChange={() => toggleItemSelection(item.id)}
                        className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-950 accent-emerald-500"
                      />
                    </label>

                    <div className="flex-1 min-w-0 flex items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                          {item.name}
                        </h3>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {item.category} · {item.condition}
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono tabular-nums">
                        <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                          {formatNzd(totalEst)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {isSold
                            ? `Sold ${formatNzd(item.soldPriceNzd)}`
                            : item.status === 'listed'
                              ? 'Listed'
                              : 'Unsold'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {item.notes && <p className="text-xs text-slate-600 dark:text-slate-400 pl-9">{item.notes}</p>}
                  {item.safetyFlag && (
                    <p className="text-xs text-amber-700 dark:text-amber-300 pl-9 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{item.safetyFlag}</span>
                    </p>
                  )}

                  {/* Inline Quantity Stepper + Quick Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 pl-9 no-print">
                    <div className="inline-flex items-center bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-0.5">
                      <button
                        type="button"
                        disabled={item.quantity <= 1 || busyId === item.id}
                        onClick={() => onAdjustQuantity(item, item.quantity - 1)}
                        aria-label={`Decrease quantity of ${item.name}`}
                        className="min-h-[38px] min-w-[34px] rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-35 text-slate-700 dark:text-slate-300 inline-flex items-center justify-center transition"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-1.5 text-xs font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={item.quantity >= 10000 || busyId === item.id}
                        onClick={() => onAdjustQuantity(item, item.quantity + 1)}
                        aria-label={`Increase quantity of ${item.name}`}
                        className="min-h-[38px] min-w-[34px] rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-35 text-slate-700 dark:text-slate-300 inline-flex items-center justify-center transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {!isSold ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSellingItemId(item.id);
                          setSoldInputPrice(String(Math.round(totalEst)));
                          setConfirmDeleteId(null);
                        }}
                        className="min-h-[42px] flex-1 min-w-[92px] bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-600/20 dark:hover:bg-emerald-600/30 text-emerald-700 dark:text-emerald-300 font-semibold text-xs rounded-xl px-2.5 flex items-center justify-center gap-1 transition whitespace-nowrap"
                      >
                        <DollarSign className="w-3.5 h-3.5" />
                        <span>Sold</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleQuickStatus(item, 'unsold')}
                        className="min-h-[42px] flex-1 min-w-[92px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-xs rounded-xl px-2.5 flex items-center justify-center gap-1 transition whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reopen</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        onOpenListingOptimizer(
                          {
                            name: item.name,
                            category: item.category,
                            condition: item.condition,
                            quantity: item.quantity,
                            priceNzd: item.priceNzd,
                            priceRangeLowNzd: item.priceRangeLowNzd,
                            priceRangeHighNzd: item.priceRangeHighNzd,
                            notes: item.notes,
                            bestPlatform: item.bestPlatform,
                            safetyFlag: item.safetyFlag,
                          },
                          item.id
                        )
                      }
                      aria-label={`Direct Trade Me draft & AI listing for ${item.name}`}
                      title="Direct Trade Me draft & AI listing"
                      className="min-h-[42px] min-w-[42px] bg-emerald-50 hover:bg-emerald-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-emerald-700 dark:text-emerald-300 rounded-xl flex items-center justify-center transition"
                    >
                      <Gavel className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(buildNzListingText(item));
                          onNotify(`Copied NZ listing for "${item.name}".`, 'success');
                        } catch {
                          onNotify('Clipboard unavailable.', 'error');
                        }
                      }}
                      aria-label={`Copy listing for ${item.name}`}
                      className="min-h-[42px] min-w-[42px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl flex items-center justify-center transition"
                    >
                      <Copy className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onEditItem(item)}
                      aria-label={`Edit ${item.name}`}
                      className="min-h-[42px] min-w-[42px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl flex items-center justify-center transition"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDuplicateItem(item)}
                      aria-label={`Duplicate ${item.name}`}
                      className="min-h-[42px] min-w-[42px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl flex items-center justify-center transition"
                    >
                      <CopyPlus className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteId(isDeletingThis ? null : item.id);
                        setSellingItemId(null);
                      }}
                      aria-label={`Delete ${item.name}`}
                      className="min-h-[42px] min-w-[42px] bg-slate-100 hover:bg-rose-100 dark:bg-slate-800 dark:hover:bg-rose-950 text-slate-600 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-300 rounded-xl flex items-center justify-center transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {isSellingThis && (
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 no-print">
                      <label className="block text-xs text-slate-700 dark:text-slate-300">
                        Actual Cash Earned ($ NZD)
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="number"
                          min={0}
                          max={1000000}
                          value={soldInputPrice}
                          onChange={(e) => setSoldInputPrice(e.target.value)}
                          className="flex-1 min-h-[44px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => handleConfirmSale(item)}
                          className="min-h-[44px] px-4 bg-emerald-600 text-white font-semibold text-xs rounded-xl"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setSellingItemId(null)}
                          className="min-h-[44px] px-3 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-transparent text-xs rounded-xl"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {isDeletingThis && (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 flex items-center justify-between gap-2 no-print">
                      <span className="text-xs text-rose-800 dark:text-rose-200">
                        Delete this item?
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleConfirmDelete(item.id)}
                          className="min-h-[40px] px-3 bg-rose-600 text-white font-semibold text-xs rounded-lg"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[40px] px-3 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-transparent text-xs rounded-lg"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            </div>
          </div>

          {/* Print-only Full Report Table (ensures clean A4 printout on both mobile & desktop) */}
          <div className="hidden print:block p-4 space-y-3">
            <div className="flex items-baseline justify-between border-b border-slate-300 pb-2">
              <h2 className="text-lg font-bold">ShedStock AI — Stocktake Ledger</h2>
              <span className="text-xs">
                Printed {new Date().toLocaleString('en-NZ')} · {filteredItems.length} entries
              </span>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-300 font-semibold">
                  <th className="py-1.5 pr-2">Item</th>
                  <th className="py-1.5 px-2">Category</th>
                  <th className="py-1.5 px-2">Condition</th>
                  <th className="py-1.5 px-2 text-right">Qty</th>
                  <th className="py-1.5 px-2 text-right">Est. NZD</th>
                  <th className="py-1.5 pl-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredItems.map((item) => (
                  <tr key={`print-${item.id}`}>
                    <td className="py-1.5 pr-2 font-medium">{item.name}</td>
                    <td className="py-1.5 px-2">{item.category}</td>
                    <td className="py-1.5 px-2">{item.condition}</td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums">{item.quantity}</td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                      {formatNzd(item.priceNzd * item.quantity)}
                    </td>
                    <td className="py-1.5 pl-2">
                      {item.status === 'sold'
                        ? `Sold (${formatNzd(item.soldPriceNzd)})`
                        : item.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
};
