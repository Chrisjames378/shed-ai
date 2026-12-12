import { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Bot,
  Camera,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  ListChecks,
  LogOut,
  Moon,
  Sun,
  Warehouse,
} from 'lucide-react';
import { AnimatedNumber } from './components/AnimatedNumber';
import { CategoryBreakdown } from './components/CategoryBreakdown';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  ListingOptimizerModal,
  type ListingOptimizerTarget,
} from './components/ListingOptimizerModal';
import { ScannerPanel } from './components/ScannerPanel';
import { ShedStrategistPanel } from './components/ShedStrategistPanel';
import { SheetsExportModal } from './components/SheetsExportModal';
import { StocktakeLedger } from './components/StocktakeLedger';
import {
  formatAuthError,
  googleSignIn,
  googleSignInWithRedirect,
  initAuth,
  logout,
  testFirestoreConnection,
  type AuthFlowError,
} from './lib/firebase';
import { downloadStocktakeCsv } from './lib/googleSheets';
import { exportBrandedStocktakePdf } from './lib/pdfExport';
import {
  batchApplyAiReprice,
  batchDeleteStocktakeItems,
  batchUpdateStocktakeStatus,
  createStocktakeItem,
  deleteStocktakeItem,
  loadOrCreateShedConfig,
  subscribeStocktakeItems,
  updateShedConfig,
  updateStocktakeItem,
} from './lib/stocktakeService';
import type {
  AnalyzedItem,
  ItemStatus,
  ScanMode,
  ShedConfig,
  StocktakeItem,
} from './types/stocktake';

interface ToastState {
  message: string;
  tone: 'success' | 'info' | 'error';
}

function formatNzd(val: number): string {
  return `$${Math.round(val).toLocaleString('en-NZ')} NZD`;
}

function AppWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [cloudOnline, setCloudOnline] = useState<boolean>(true);

  const [items, setItems] = useState<StocktakeItem[]>([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [shedConfig, setShedConfig] = useState<ShedConfig | null>(null);
  const [editingItem, setEditingItem] = useState<StocktakeItem | null>(null);
  const [sheetsModalOpen, setSheetsModalOpen] = useState(false);
  const [listingModalState, setListingModalState] = useState<{
    target: ListingOptimizerTarget;
    itemId?: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [ledgerCategoryFilter, setLedgerCategoryFilter] = useState<string>('all');
  const [signingIn, setSigningIn] = useState(false);
  const [authErrorBanner, setAuthErrorBanner] = useState<AuthFlowError | null>(null);
  const [firestoreError, setFirestoreError] = useState<Error | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    }
    return 'dark';
  });

  if (firestoreError) {
    throw firestoreError;
  }

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', next === 'dark');
    }
    try {
      localStorage.setItem('shedstock_theme', next);
    } catch {
      // ignore storage errors
    }
  }

  const notify = useCallback((message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    testFirestoreConnection().then((res) => {
      setCloudOnline(res.online);
    });

    const unsub = initAuth(
      ({ user: authUser, accessToken: token, ready }) => {
        setUser(authUser);
        setAccessToken(token);
        setAuthReady(ready);
        if (authUser) {
          setAuthErrorBanner(null);
        }
      },
      (redirectErr) => {
        setAuthErrorBanner(redirectErr);
        notify(redirectErr.message, 'error');
      }
    );
    return unsub;
  }, [notify]);

  const uid = user?.uid ?? null;

  useEffect(() => {
    if (!authReady || !uid) {
      setItems([]);
      setShedConfig(null);
      setItemsLoading(false);
      return;
    }

    setItemsLoading(true);

    loadOrCreateShedConfig(uid)
      .then((cfg) => setShedConfig(cfg))
      .catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });

    const unsubItems = subscribeStocktakeItems(
      uid,
      (nextItems) => {
        setItems(nextItems);
        setItemsLoading(false);
      },
      (err) => {
        setItemsLoading(false);
        setFirestoreError(err);
      }
    );

    return unsubItems;
  }, [authReady, uid]);

  async function handleGoogleSignIn(includeSheetsScope = true) {
    if (signingIn) return;
    setSigningIn(true);
    setAuthErrorBanner(null);
    try {
      const res = await googleSignIn({ includeSheetsScope });
      if (res.redirected) {
        notify('Redirecting to Google Sign-In...', 'info');
        return;
      }
      if (res.user) {
        setUser(res.user);
        setAccessToken(res.accessToken);
        setAuthErrorBanner(null);
        if (includeSheetsScope && !res.accessToken) {
          notify(
            `Signed in as ${res.user.email || 'Google user'}. You can grant Google Sheets permission later in Sheets Export.`,
            'info'
          );
        } else {
          notify(`Signed in as ${res.user.email || 'Google user'}`, 'success');
        }
      }
    } catch (err) {
      const formatted = formatAuthError(err);
      setAuthErrorBanner(formatted);
      notify(formatted.message, 'error');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleLogout() {
    await logout();
    setUser(null);
    setAccessToken(null);
    setItems([]);
    setShedConfig(null);
    notify('Signed out.', 'info');
  }

  async function handleToggleAutoPilot(next: boolean) {
    setShedConfig((prev) => (prev ? { ...prev, autoPilotEnabled: next } : prev));
    if (uid) {
      await updateShedConfig(uid, { autoPilotEnabled: next });
    }
  }

  async function handleIncrementScanCount() {
    if (!uid) return;
    const nextCount = (shedConfig?.scanCount ?? 0) + 1;
    setShedConfig((prev) => (prev ? { ...prev, scanCount: nextCount } : prev));
    await updateShedConfig(uid, { scanCount: nextCount });
  }

  async function handleSaveItem(
    data: Omit<StocktakeItem, 'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs' | 'localPreviewUrl'>,
    existingId?: string
  ): Promise<string | void> {
    if (!uid) throw new Error('Please sign in first.');
    if (existingId) {
      await updateStocktakeItem(uid, existingId, {
        name: data.name,
        category: data.category,
        condition: data.condition,
        quantity: data.quantity,
        priceNzd: data.priceNzd,
        priceRangeLowNzd: data.priceRangeLowNzd,
        priceRangeHighNzd: data.priceRangeHighNzd,
        bestPlatform: data.bestPlatform,
        marketNotes: data.marketNotes,
        safetyFlag: data.safetyFlag,
        notes: data.notes,
        status: data.status,
        soldPriceNzd: data.soldPriceNzd,
      });
      return existingId;
    }
    return await createStocktakeItem(uid, data);
  }

  async function handleBatchSaveItems(detected: AnalyzedItem[], scanMode: ScanMode) {
    if (!uid) throw new Error('Please sign in first.');
    for (const item of detected) {
      await createStocktakeItem(uid, {
        ...item,
        scanMode,
        status: 'unsold',
        soldPriceNzd: 0,
      });
    }
  }

  async function handleUpdateStatus(
    item: StocktakeItem,
    status: ItemStatus,
    soldPriceNzd = 0
  ) {
    if (!uid) return;
    await updateStocktakeItem(uid, item.id, {
      status,
      soldPriceNzd: status === 'sold' ? soldPriceNzd : 0,
    });
    notify(
      status === 'sold'
        ? `Marked "${item.name}" sold (${formatNzd(soldPriceNzd)})`
        : `Updated "${item.name}" to ${status}`,
      'success'
    );
  }

  async function handleDeleteItem(itemId: string) {
    if (!uid) return;
    await deleteStocktakeItem(uid, itemId);
    if (editingItem?.id === itemId) setEditingItem(null);
    notify('Item removed from stocktake.', 'info');
  }

  async function handleAdjustQuantity(item: StocktakeItem, nextQty: number) {
    if (!uid) return;
    const clamped = Math.min(10000, Math.max(1, Math.round(nextQty)));
    await updateStocktakeItem(uid, item.id, { quantity: clamped });
  }

  async function handleDuplicateItem(item: StocktakeItem) {
    if (!uid) return;
    await createStocktakeItem(uid, {
      name: `${item.name} (Copy)`.slice(0, 200),
      category: item.category,
      condition: item.condition,
      quantity: item.quantity,
      priceNzd: item.priceNzd,
      priceRangeLowNzd: item.priceRangeLowNzd,
      priceRangeHighNzd: item.priceRangeHighNzd,
      bestPlatform: item.bestPlatform,
      marketNotes: item.marketNotes,
      safetyFlag: item.safetyFlag,
      scanMode: item.scanMode,
      status: 'unsold',
      soldPriceNzd: 0,
      notes: item.notes,
    });
    notify(`Duplicated "${item.name}".`, 'success');
  }

  async function handleBatchUpdateStatus(selected: StocktakeItem[], status: ItemStatus) {
    if (!uid || selected.length === 0) return;
    await batchUpdateStocktakeStatus(uid, selected, status);
    const label =
      status === 'sold' ? 'marked sold' : status === 'listed' ? 'marked listed' : 'reopened';
    notify(`${selected.length} item(s) ${label}.`, 'success');
  }

  async function handleBatchDeleteItems(itemIds: string[]) {
    if (!uid || itemIds.length === 0) return;
    await batchDeleteStocktakeItems(uid, itemIds);
    if (editingItem && itemIds.includes(editingItem.id)) {
      setEditingItem(null);
    }
    notify(`Deleted ${itemIds.length} item(s) from stocktake.`, 'info');
  }

  async function handleUpdateLinkedSheet(meta: {
    linkedSpreadsheetId: string;
    linkedSpreadsheetTitle: string;
    linkedSheetTab: string;
    lastSyncedAt: string;
  }) {
    setShedConfig((prev) => (prev ? { ...prev, ...meta } : prev));
    if (uid) {
      await updateShedConfig(uid, meta);
    }
  }

  async function handleBatchAiReprice(selected: StocktakeItem[]) {
    if (!uid || selected.length === 0) return;
    try {
      const res = await fetch('/api/ai/batch-reprice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: selected.map((i) => ({
            id: i.id,
            name: i.name,
            category: i.category,
            condition: i.condition,
            notes: i.notes,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Batch AI reprice failed.');
      }

      const updates = (
        data.updates as Array<{ id: string; valuation: AnalyzedItem }>
      ).map((u) => ({
        id: u.id,
        priceNzd: u.valuation.priceNzd,
        priceRangeLowNzd: u.valuation.priceRangeLowNzd,
        priceRangeHighNzd: u.valuation.priceRangeHighNzd,
        bestPlatform: u.valuation.bestPlatform,
        marketNotes: u.valuation.marketNotes,
        safetyFlag: u.valuation.safetyFlag,
      }));

      await batchApplyAiReprice(uid, updates);
      notify(`Hybrid AI Workers refreshed NZD valuations for ${updates.length} item(s).`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Batch AI reprice failed.';
      notify(msg, 'error');
    }
  }

  async function handleApplySuggestedPrice(
    itemId: string,
    suggestedPriceNzd: number,
    reason: string
  ) {
    if (!uid) return;
    await updateStocktakeItem(uid, itemId, {
      priceNzd: suggestedPriceNzd,
      marketNotes: reason.slice(0, 600),
    });
    notify(`Updated item price to $${suggestedPriceNzd} NZD.`, 'success');
  }

  function handleExportPdf(targetItems: StocktakeItem[] = items, filterSummary?: string) {
    exportBrandedStocktakePdf(targetItems, {
      ownerEmail: user?.email ?? null,
      linkedSheetTitle: shedConfig?.linkedSpreadsheetTitle || undefined,
      filterSummary,
    });
    notify(`Exported branded PDF report (${targetItems.length} entries).`, 'success');
  }

  const kpis = useMemo(() => {
    let totalUnits = 0;
    let unsoldValue = 0;
    let soldCash = 0;
    let soldCount = 0;

    for (const item of items) {
      totalUnits += item.quantity;
      if (item.status === 'sold') {
        soldCount += 1;
        soldCash += item.soldPriceNzd;
      } else {
        unsoldValue += item.priceNzd * item.quantity;
      }
    }

    return {
      totalUnits,
      uniqueEntries: items.length,
      unsoldValue,
      soldCash,
      soldCount,
      scanCount: shedConfig?.scanCount ?? 0,
    };
  }, [items, shedConfig?.scanCount]);

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col transition-colors">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 h-12 sm:h-14 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-safe lg:px-6 flex items-center justify-between gap-2 md:gap-4 lg:gap-8 no-print">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#top"
          className="inline-flex items-center gap-2 text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-600 flex items-center justify-center text-white">
            <Warehouse className="w-4 h-4" />
          </span>
          <span className="font-display">ShedStock AI</span>
        </a>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav className="hidden md:flex items-center gap-3.5 lg:gap-6 text-xs font-medium text-slate-600 dark:text-slate-400">
          <a
            href="#scanner"
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Scanner
          </a>
          <a
            href="#ledger"
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Ledger
          </a>
          <a
            href="#strategist"
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Strategist AI
          </a>
          <button
            type="button"
            onClick={() => handleExportPdf(items)}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Export PDF
          </button>
          <button
            type="button"
            onClick={() => downloadStocktakeCsv(items)}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Export CSV
          </button>
          {user && (
            <button
              type="button"
              onClick={handleLogout}
              className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          )}
        </nav>

        {/* Zone 3: Theme Toggle + Primary Action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-h-[38px] min-w-[38px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center transition shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-slate-700" />
            )}
          </button>

          {user ? (
            <button
              type="button"
              onClick={() => setSheetsModalOpen(true)}
              className="min-h-[38px] sm:min-h-[40px] px-2.5 sm:px-4 py-1.5 sm:py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] sm:text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 sm:gap-2 transition whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>Google Sheets</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={signingIn}
              onClick={() => handleGoogleSignIn(true)}
              className="gsi-material-button shrink-0 max-[380px]:!px-2.5 max-[380px]:!text-xs"
            >
              <div className="gsi-material-button-content-wrapper max-[380px]:!gap-1.5">
                <div className="gsi-material-button-icon">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">
                  {signingIn ? 'Signing in...' : 'Sign in with Google'}
                </span>
              </div>
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main id="top" className="flex-1 max-w-7xl w-full mx-auto px-safe lg:px-6 py-3.5 sm:py-5 space-y-4 sm:space-y-5">
        {/* Regional & Sync Context Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 no-print">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-slate-900 dark:text-slate-200">
              New Zealand Shed Stocktake
            </span>
            <span aria-hidden="true">·</span>
            <span>NZD Private-Sale Valuation</span>
            <span aria-hidden="true">·</span>
            <span>{cloudOnline ? 'Cloud Sync Active' : 'Offline Mode'}</span>
            {user?.email && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-700 dark:text-slate-300 truncate max-w-[200px] sm:max-w-none">
                  {user.email}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-3">
            {/* Compact inline section links in phone landscape when bottom nav hides */}
            <div className="hidden [@media(orientation:landscape)_and_(max-height:520px)]:flex md:hidden items-center gap-2.5 text-slate-700 dark:text-slate-300 font-medium">
              <a href="#scanner" className="hover:text-slate-950 dark:hover:text-white">
                Scanner
              </a>
              <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
                ·
              </span>
              <a href="#ledger" className="hover:text-slate-950 dark:hover:text-white">
                Ledger
              </a>
              <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
                ·
              </span>
              <a href="#strategist" className="hover:text-slate-950 dark:hover:text-white">
                Strategist
              </a>
            </div>
            {user && (
              <button
                type="button"
                onClick={handleLogout}
                className="md:hidden text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white underline whitespace-nowrap"
              >
                Sign Out
              </button>
            )}
          </div>
        </div>

        {/* Floating Viewport-Pinned Toast Notification (Always visible on mobile scroll) */}
        {toast && (
          <div
            role="status"
            className={`fixed top-14 sm:top-16 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,34rem)] px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-between gap-2.5 shadow-2xl backdrop-blur-md no-print ${
              toast.tone === 'error'
                ? 'bg-rose-50/95 dark:bg-rose-950/95 border-rose-300 dark:border-rose-500/50 text-rose-900 dark:text-rose-100'
                : toast.tone === 'success'
                  ? 'bg-emerald-50/95 dark:bg-emerald-950/95 border-emerald-300 dark:border-emerald-500/50 text-emerald-900 dark:text-emerald-100'
                  : 'bg-white/95 dark:bg-slate-900/95 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {toast.tone === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-rose-500 dark:text-rose-400 shrink-0" />
              ) : toast.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <Info className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              )}
              <span className="leading-snug">{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-[11px] opacity-75 hover:opacity-100 shrink-0 px-1.5 py-0.5"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Actionable Auth Recovery Banner when Google Sign-In Fails on Mobile/Iframe */}
        {!user && authErrorBanner && (
          <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/40 text-xs space-y-2.5 no-print">
            <div className="flex items-start gap-2 text-rose-900 dark:text-rose-100">
              <AlertTriangle className="w-4 h-4 text-rose-500 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold">Google Sign-In Issue ({authErrorBanner.code})</div>
                <p className="text-rose-700 dark:text-rose-200/90 leading-relaxed">
                  {authErrorBanner.message}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => handleGoogleSignIn(true)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition"
              >
                Try Again
              </button>
              <button
                type="button"
                disabled={signingIn}
                onClick={() => handleGoogleSignIn(false)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-medium border border-slate-200 dark:border-slate-700 transition"
              >
                Sign In (Ledger Only)
              </button>
              {authErrorBanner.isIframe ? (
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold inline-flex items-center transition"
                >
                  Open Full Tab to Sign In
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => googleSignInWithRedirect(true)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold transition"
                >
                  Use Redirect Sign-In
                </button>
              )}
            </div>
          </div>
        )}

        {/* 4-Column KPI Summary Strip (2x2 on narrow portrait phones, 4-across on landscape phones, tablets & desktop) */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
          <div className="print-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 shadow-xs dark:shadow-none">
            <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              Stocktake Items
            </div>
            <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5 sm:mt-1">
              <AnimatedNumber value={kpis.totalUnits} />
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 mt-0.5 font-mono tabular-nums truncate">
              <AnimatedNumber value={kpis.uniqueEntries} /> unique entries
            </div>
          </div>

          <div className="print-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 shadow-xs dark:shadow-none">
            <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              Unsold Shed Value
            </div>
            <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5 sm:mt-1 truncate">
              <AnimatedNumber value={kpis.unsoldValue} format={formatNzd} />
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
              Outright NZ resale est.
            </div>
          </div>

          <div className="print-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 shadow-xs dark:shadow-none">
            <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              Cash Earned (Sold)
            </div>
            <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400 mt-0.5 sm:mt-1 truncate">
              <AnimatedNumber value={kpis.soldCash} format={formatNzd} />
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 mt-0.5 font-mono tabular-nums truncate">
              <AnimatedNumber value={kpis.soldCount} /> items sold
            </div>
          </div>

          <div className="print-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 shadow-xs dark:shadow-none">
            <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              AI Scans Run
            </div>
            <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5 sm:mt-1">
              <AnimatedNumber value={kpis.scanCount} />
            </div>
            <div className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
              Visual, barcode &amp; voice
            </div>
          </div>
        </section>

        {/* Two-Column Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start pb-20 md:pb-6 lg:pb-0 [@media(orientation:landscape)_and_(max-height:520px)]:pb-4">
          <div className="lg:col-span-5">
            <ScannerPanel
              isSignedIn={Boolean(user)}
              autoPilotEnabled={shedConfig?.autoPilotEnabled ?? true}
              onToggleAutoPilot={handleToggleAutoPilot}
              existingItems={items}
              editingItem={editingItem}
              onCancelEdit={() => setEditingItem(null)}
              onSaveItem={handleSaveItem}
              onBatchSaveItems={handleBatchSaveItems}
              onUndoAutoSave={handleDeleteItem}
              onIncrementScanCount={handleIncrementScanCount}
              onRequestSignIn={() => handleGoogleSignIn(true)}
              onOpenListingOptimizer={(target) => setListingModalState({ target })}
              onNotify={notify}
            />
          </div>

          <div className="lg:col-span-7 space-y-5">
            <StocktakeLedger
              items={items}
              loading={itemsLoading}
              isSignedIn={Boolean(user)}
              linkedSheetTitle={shedConfig?.linkedSpreadsheetTitle}
              onOpenSheetsModal={() => setSheetsModalOpen(true)}
              onExportPdf={handleExportPdf}
              onEditItem={(item) => setEditingItem(item)}
              onUpdateStatus={handleUpdateStatus}
              onAdjustQuantity={handleAdjustQuantity}
              onDuplicateItem={handleDuplicateItem}
              onDeleteItem={handleDeleteItem}
              onBatchUpdateStatus={handleBatchUpdateStatus}
              onBatchDeleteItems={handleBatchDeleteItems}
              onBatchAiReprice={handleBatchAiReprice}
              onOpenListingOptimizer={(target, itemId) =>
                setListingModalState({ target, itemId })
              }
              onRequestSignIn={() => handleGoogleSignIn(true)}
              onNotify={notify}
              categoryFilter={ledgerCategoryFilter}
              onCategoryFilterChange={setLedgerCategoryFilter}
            />

            {user && (
              <CategoryBreakdown
                items={items}
                activeCategoryFilter={ledgerCategoryFilter}
                onFilterLedgerCategory={setLedgerCategoryFilter}
              />
            )}

            <ShedStrategistPanel
              uid={uid}
              items={items}
              onApplySuggestedPrice={handleApplySuggestedPrice}
              onRequestSignIn={() => handleGoogleSignIn(true)}
              onNotify={notify}
            />
          </div>
        </div>
      </main>

      {/* Mobile Touch Quick-Jump Navigation (< md portrait; hidden in short landscape & tablets) */}
      <nav
        aria-label="Mobile quick sections"
        className="md:hidden [@media(orientation:landscape)_and_(max-height:520px)]:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-safe pt-1.5 pb-safe-nav grid grid-cols-3 gap-2 no-print"
      >
        <a
          href="#scanner"
          className="min-h-[44px] rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition"
        >
          <Camera className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <span>Scanner</span>
        </a>
        <a
          href="#ledger"
          className="min-h-[44px] rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition"
        >
          <ListChecks className="w-4 h-4 text-sky-600 dark:text-sky-400" />
          <span>Ledger</span>
        </a>
        <a
          href="#strategist"
          className="min-h-[44px] rounded-xl flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition"
        >
          <Bot className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          <span>Strategist</span>
        </a>
      </nav>

      {/* Google Sheets & Export Modal */}
      <SheetsExportModal
        open={sheetsModalOpen}
        onClose={() => setSheetsModalOpen(false)}
        items={items}
        config={shedConfig}
        isSignedIn={Boolean(user)}
        accessToken={accessToken}
        onRequestGoogleSignIn={() => handleGoogleSignIn(true)}
        onUpdateLinkedSheet={handleUpdateLinkedSheet}
        onExportPdf={() => handleExportPdf(items)}
        onNotify={notify}
      />

      {/* Direct Trade Me Listing Draft & Negotiation Strategist Modal */}
      <ListingOptimizerModal
        open={Boolean(listingModalState)}
        target={listingModalState?.target ?? null}
        onClose={() => setListingModalState(null)}
        onApplyAskPrice={
          listingModalState?.itemId && uid
            ? async (newPriceNzd) => {
                await updateStocktakeItem(uid, listingModalState.itemId!, {
                  priceNzd: newPriceNzd,
                });
                notify(`Updated item price to $${newPriceNzd} NZD.`, 'success');
              }
            : undefined
        }
        onMarkListed={
          listingModalState?.itemId && uid
            ? async () => {
                await updateStocktakeItem(uid, listingModalState.itemId!, {
                  status: 'listed',
                });
                notify(`Copied Trade Me draft and marked item Listed.`, 'success');
              }
            : undefined
        }
        onNotify={notify}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppWorkspace />
    </ErrorBoundary>
  );
}
