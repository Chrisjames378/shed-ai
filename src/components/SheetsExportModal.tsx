import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  createStocktakeSpreadsheet,
  downloadStocktakeCsv,
  fetchSpreadsheetMetadata,
  syncItemsToSpreadsheet,
} from '../lib/googleSheets';
import type { ShedConfig, StocktakeItem } from '../types/stocktake';

interface SheetsExportModalProps {
  open: boolean;
  onClose: () => void;
  items: StocktakeItem[];
  config: ShedConfig | null;
  isSignedIn: boolean;
  accessToken: string | null;
  onRequestGoogleSignIn: () => Promise<void>;
  onUpdateLinkedSheet: (meta: {
    linkedSpreadsheetId: string;
    linkedSpreadsheetTitle: string;
    linkedSheetTab: string;
    lastSyncedAt: string;
  }) => Promise<void>;
  onExportPdf: () => void;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

export const SheetsExportModal: React.FC<SheetsExportModalProps> = ({
  open,
  onClose,
  items,
  config,
  isSignedIn,
  accessToken,
  onRequestGoogleSignIn,
  onUpdateLinkedSheet,
  onExportPdf,
  onNotify,
}) => {
  const defaultTitle = `ShedStock AI — NZ Stocktake ${new Date().toISOString().slice(0, 10)}`;
  const [newSheetTitle, setNewSheetTitle] = useState(defaultTitle);
  const [sheetInput, setSheetInput] = useState('');
  const [availableTabs, setAvailableTabs] = useState<string[]>([]);
  const [selectedTab, setSelectedTab] = useState<string>('ShedStock Ledger');
  const [loadedSheetMeta, setLoadedSheetMeta] = useState<{
    spreadsheetId: string;
    title: string;
    spreadsheetUrl: string;
  } | null>(null);

  const [busyAction, setBusyAction] = useState<'create' | 'inspect' | 'sync' | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);

  useEffect(() => {
    if (open && config?.linkedSpreadsheetId) {
      setSheetInput(config.linkedSpreadsheetId);
      setLoadedSheetMeta({
        spreadsheetId: config.linkedSpreadsheetId,
        title: config.linkedSpreadsheetTitle || 'Linked Google Sheet',
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${config.linkedSpreadsheetId}/edit`,
      });
      if (config.linkedSheetTab) {
        setSelectedTab(config.linkedSheetTab);
        setAvailableTabs((prev) => (prev.length > 0 ? prev : [config.linkedSheetTab]));
      }
    }
    setConfirmOverwrite(false);
    setErrorMsg('');
  }, [open, config?.linkedSpreadsheetId, config?.linkedSpreadsheetTitle, config?.linkedSheetTab]);

  if (!open) return null;

  async function handleCreateNewSheet() {
    if (!accessToken) {
      await onRequestGoogleSignIn();
      return;
    }
    setBusyAction('create');
    setErrorMsg('');
    try {
      const created = await createStocktakeSpreadsheet(accessToken, newSheetTitle, items);
      const syncedAt = new Date().toISOString();
      setLoadedSheetMeta({
        spreadsheetId: created.spreadsheetId,
        title: created.title,
        spreadsheetUrl: created.spreadsheetUrl,
      });
      setAvailableTabs(created.sheetTabs);
      setSelectedTab(created.sheetTabs[0] || 'ShedStock Ledger');
      setSheetInput(created.spreadsheetId);

      await onUpdateLinkedSheet({
        linkedSpreadsheetId: created.spreadsheetId,
        linkedSpreadsheetTitle: created.title,
        linkedSheetTab: created.sheetTabs[0] || 'ShedStock Ledger',
        lastSyncedAt: syncedAt,
      });

      onNotify(`Created & synced "${created.title}" with ${items.length} items.`, 'success');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create Google Sheet.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleInspectExistingSheet() {
    if (!accessToken) {
      await onRequestGoogleSignIn();
      return;
    }
    setBusyAction('inspect');
    setErrorMsg('');
    setConfirmOverwrite(false);
    try {
      const meta = await fetchSpreadsheetMetadata(accessToken, sheetInput);
      setLoadedSheetMeta({
        spreadsheetId: meta.spreadsheetId,
        title: meta.title,
        spreadsheetUrl: meta.spreadsheetUrl,
      });
      setAvailableTabs(meta.sheetTabs);
      setSelectedTab(meta.sheetTabs[0] || 'Sheet1');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load Google Sheet metadata.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmedSync() {
    if (!accessToken || !loadedSheetMeta) return;
    setBusyAction('sync');
    setErrorMsg('');
    try {
      await syncItemsToSpreadsheet(
        accessToken,
        loadedSheetMeta.spreadsheetId,
        selectedTab,
        items
      );
      const syncedAt = new Date().toISOString();
      await onUpdateLinkedSheet({
        linkedSpreadsheetId: loadedSheetMeta.spreadsheetId,
        linkedSpreadsheetTitle: loadedSheetMeta.title,
        linkedSheetTab: selectedTab,
        lastSyncedAt: syncedAt,
      });
      setConfirmOverwrite(false);
      onNotify(
        `Synced ${items.length} items to "${loadedSheetMeta.title}" (${selectedTab}).`,
        'success'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to sync to Google Sheet.');
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sheets-modal-title"
      className="fixed inset-0 z-50 bg-slate-950/70 dark:bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4 no-print"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full max-h-[92dvh] overflow-y-auto shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <h2 id="sheets-modal-title" className="text-base font-bold text-slate-900 dark:text-white">
              Google Sheets &amp; Export
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Google Sheets Authorization Gate */}
          {(!isSignedIn || !accessToken) && (
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="space-y-1">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                  {isSignedIn
                    ? 'Reconnect Google Sheets Access'
                    : 'Sign in with Google to Export'}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Authorize ShedStock AI to create or update your Google Sheets spreadsheets.
                </p>
              </div>
              <button
                type="button"
                onClick={onRequestGoogleSignIn}
                className="gsi-material-button"
              >
                <div className="gsi-material-button-content-wrapper">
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
                  <span className="gsi-material-button-contents">Sign in with Google</span>
                </div>
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/40 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-500 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Create New Google Sheet */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Create New Google Sheet
            </h3>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newSheetTitle}
                onChange={(e) => setNewSheetTitle(e.target.value)}
                placeholder="Spreadsheet title"
                className="flex-1 min-h-[42px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-3 text-xs text-slate-900 dark:text-white focus:outline-none"
              />
              <button
                type="button"
                disabled={busyAction !== null || !accessToken}
                onClick={handleCreateNewSheet}
                className="min-h-[42px] px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs rounded-xl inline-flex items-center justify-center gap-2 transition whitespace-nowrap"
              >
                {busyAction === 'create' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-4 h-4" />
                )}
                <span>Create &amp; Export ({items.length})</span>
              </button>
            </div>
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800" />

          {/* Link & Sync Existing Google Sheet */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Sync to Existing Google Sheet
            </h3>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={sheetInput}
                onChange={(e) => setSheetInput(e.target.value)}
                placeholder="Paste Google Sheet URL or ID"
                className="flex-1 min-h-[42px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-3 text-xs text-slate-900 dark:text-white focus:outline-none"
              />
              <button
                type="button"
                disabled={busyAction !== null || !accessToken || !sheetInput.trim()}
                onClick={handleInspectExistingSheet}
                className="min-h-[42px] px-4 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-900 dark:text-white font-semibold text-xs rounded-xl border border-slate-200 dark:border-slate-700 inline-flex items-center justify-center gap-1.5 transition whitespace-nowrap"
              >
                {busyAction === 'inspect' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Load Tabs</span>
              </button>
            </div>

            {loadedSheetMeta && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="truncate">{loadedSheetMeta.title}</span>
                    </div>
                    {config?.lastSyncedAt && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Last synced {new Date(config.lastSyncedAt).toLocaleString('en-NZ')}
                      </p>
                    )}
                  </div>
                  <a
                    href={loadedSheetMeta.spreadsheetUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 shrink-0"
                  >
                    <span>Open</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    aria-label="Select worksheet tab"
                    value={selectedTab}
                    onChange={(e) => setSelectedTab(e.target.value)}
                    className="flex-1 min-h-[40px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 text-xs text-slate-900 dark:text-white focus:outline-none"
                  >
                    {availableTabs.map((tab) => (
                      <option key={tab} value={tab}>
                        Tab: {tab}
                      </option>
                    ))}
                  </select>

                  {!confirmOverwrite && (
                    <button
                      type="button"
                      disabled={busyAction !== null || !accessToken}
                      onClick={() => setConfirmOverwrite(true)}
                      className="min-h-[40px] px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs rounded-xl transition whitespace-nowrap"
                    >
                      Sync Ledger ({items.length} rows)
                    </button>
                  )}
                </div>

                {/* Explicit Confirmation Dialog before modifying existing Google Sheet data */}
                {confirmOverwrite && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-500/40 space-y-2.5">
                    <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                      Replace cells <span className="font-mono">A1:N{items.length + 1}</span> in tab{' '}
                      <span className="font-semibold">"{selectedTab}"</span> of{' '}
                      <span className="font-semibold">"{loadedSheetMeta.title}"</span> with{' '}
                      {items.length} stocktake item(s)?
                    </p>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmOverwrite(false)}
                        className="min-h-[38px] px-3 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-medium rounded-lg transition"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === 'sync'}
                        onClick={handleConfirmedSync}
                        className="min-h-[38px] px-3.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition"
                      >
                        {busyAction === 'sync' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>Confirm &amp; Update Sheet</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800" />

          {/* Offline CSV, Branded PDF & Print */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => {
                downloadStocktakeCsv(items);
                onNotify('Downloaded NZ stocktake CSV.', 'success');
              }}
              className="min-h-[44px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 font-semibold text-xs rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-2 transition"
            >
              <Download className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Download CSV</span>
            </button>

            <button
              type="button"
              onClick={onExportPdf}
              className="min-h-[44px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 font-semibold text-xs rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-2 transition"
            >
              <FileText className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Export PDF</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[44px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 font-semibold text-xs rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-2 transition"
            >
              <Printer className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>Print Summary</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
