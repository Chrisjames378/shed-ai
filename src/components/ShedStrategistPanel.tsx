import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Copy,
  ExternalLink,
  Layers,
  Loader2,
  MessageSquare,
  Send,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  ShedAuditReport,
  StocktakeItem,
  StrategistChatReply,
} from '../types/stocktake';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  groundingSources?: Array<{ title: string; url: string }>;
  durationMs?: number;
}

interface ShedStrategistPanelProps {
  uid: string | null;
  items: StocktakeItem[];
  onApplySuggestedPrice: (itemId: string, suggestedPriceNzd: number, reason: string) => Promise<void>;
  onRequestSignIn: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

const STARTER_PROMPTS = [
  'Which 5 items can get me fast cash this weekend in NZ?',
  'What shed items should I bundle together for higher value?',
  'Check which items look overpriced vs Trade Me NZ',
  'Draft a single bulk shed-clearance post for my fair items',
];

export const ShedStrategistPanel: React.FC<ShedStrategistPanelProps> = ({
  uid,
  items,
  onApplySuggestedPrice,
  onRequestSignIn,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'audit' | 'chat'>('audit');
  const [auditing, setAuditing] = useState(false);
  const [auditError, setAuditError] = useState('');
  const [auditReport, setAuditReport] = useState<ShedAuditReport | null>(null);
  const [applyingItemId, setApplyingItemId] = useState<string | null>(null);
  const [appliedItemIds, setAppliedItemIds] = useState<Set<string>>(new Set());

  // Multi-turn Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [interactionId, setInteractionId] = useState<string>('');
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);

  const unsoldCount = items.filter((i) => i.status !== 'sold').length;

  // Load cached shed audit per user
  useEffect(() => {
    if (!uid) {
      setAuditReport(null);
      setMessages([]);
      setInteractionId('');
      return;
    }
    try {
      const raw = localStorage.getItem(`shedstock_audit_${uid}`);
      if (raw) {
        setAuditReport(JSON.parse(raw) as ShedAuditReport);
      }
    } catch {
      // ignore storage errors
    }
  }, [uid]);

  async function handleRunFullAudit() {
    if (!uid) {
      await onRequestSignIn();
      return;
    }
    if (unsoldCount === 0) {
      onNotify('Add at least 1 unsold or listed item before running a Shed AI Audit.', 'info');
      return;
    }

    setAuditing(true);
    setAuditError('');
    setAppliedItemIds(new Set());
    try {
      const res = await fetch('/api/ai/shed-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Shed audit failed.');
      }
      const report = data as ShedAuditReport;
      setAuditReport(report);
      try {
        localStorage.setItem(`shedstock_audit_${uid}`, JSON.stringify(report));
      } catch {
        // ignore quota
      }
      onNotify(
        `Shed AI Audit complete: found ${report.bundles.length} bundle ideas & $${Math.round(report.quickCash7DayNzd).toLocaleString('en-NZ')} 7-day cash potential.`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to run Shed AI Audit.';
      setAuditError(msg);
      onNotify(msg, 'error');
    } finally {
      setAuditing(false);
    }
  }

  async function handleSendChat(questionText: string) {
    const q = questionText.trim();
    if (!q || chatBusy) return;
    if (!uid) {
      await onRequestSignIn();
      return;
    }

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: q,
    };
    setMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setChatBusy(true);

    try {
      const res = await fetch('/api/ai/shed-strategist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          items,
          previousInteractionId: interactionId || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Strategist could not reply.');
      }
      const reply = data as StrategistChatReply;
      if (reply.interactionId) {
        setInteractionId(reply.interactionId);
      }
      const totalMs = reply.workerTrace?.[0]?.durationMs;
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: reply.reply,
          groundingSources: reply.groundingSources,
          durationMs: totalMs,
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to contact Shed Strategist.';
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          text: `Error: ${msg}`,
        },
      ]);
    } finally {
      setChatBusy(false);
    }
  }

  return (
    <section
      id="strategist"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs dark:shadow-none no-print"
    >
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Hybrid Shed Strategist &amp; Bundle Agent
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Deep reasoning + Decisions triage across {unsoldCount} active shed items
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Shed Strategist views"
          className="inline-flex bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'audit'}
            onClick={() => setActiveTab('audit')}
            className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              activeTab === 'audit'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Bundles &amp; Audit</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chat'}
            onClick={() => setActiveTab('chat')}
            className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              activeTab === 'chat'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Ask Strategist</span>
          </button>
        </div>
      </div>

      {/* Tab 1: Full Shed Audit & Bundles */}
      {activeTab === 'audit' && (
        <div className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Cross-Inventory Bundle &amp; Cash-Out Optimizer
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                Pairs matching tools/batteries, checks Trade Me NZ pricing, and prioritizes quick weekend sales.
              </p>
            </div>
            <button
              type="button"
              disabled={auditing || unsoldCount === 0}
              onClick={handleRunFullAudit}
              className="min-h-[42px] px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-2 transition whitespace-nowrap shrink-0"
            >
              {auditing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Running Hybrid Workers...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>{auditReport ? 'Refresh Shed AI Audit' : 'Run Shed AI Audit'}</span>
                </>
              )}
            </button>
          </div>

          {auditError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/40 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-500 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>{auditError}</span>
            </div>
          )}

          {auditReport && (
            <div className="space-y-4">
              {/* Worker Trace Metadata */}
              {auditReport.workerTrace.length > 0 && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
                  {auditReport.workerTrace.map((w) => (
                    <div key={`${w.id}-${w.label}`} className="flex flex-wrap items-center gap-x-2">
                      <span className="font-medium text-emerald-600 dark:text-emerald-400">
                        {w.label}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{w.model}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{(w.durationMs / 1000).toFixed(1)}s</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-slate-700 dark:text-slate-300">{w.summary}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Forecast Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    7-Day Quick-Cash Target
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400 mt-0.5">
                    ${Math.round(auditReport.quickCash7DayNzd).toLocaleString('en-NZ')} NZD
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Priced to clear this week on FB / Trade Me
                  </div>
                </div>

                <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Patient Outright Potential
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                    ${Math.round(auditReport.patientTotalNzd).toLocaleString('en-NZ')} NZD
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Optimized with bundles &amp; price calibration
                  </div>
                </div>
              </div>

              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {auditReport.summary}
              </p>

              {/* Smart Bundles */}
              {auditReport.bundles.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Recommended NZ Tool &amp; Gear Bundles</span>
                  </h3>
                  <div className="grid grid-cols-1 gap-2.5">
                    {auditReport.bundles.map((bundle, idx) => (
                      <div
                        key={`${bundle.title}-${idx}`}
                        className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-slate-900 dark:text-white">
                              {bundle.title}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {bundle.platform} · {bundle.itemNames.join(' + ')}
                            </div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                              ${bundle.bundlePriceNzd} NZD
                            </div>
                            <div className="text-[11px] text-sky-600 dark:text-sky-400">
                              {bundle.upliftNzd >= 0 ? `+$${bundle.upliftNzd}` : `$${bundle.upliftNzd}`} vs separate
                            </div>
                          </div>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400">{bundle.rationale}</p>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={async () => {
                              const ad = `${bundle.title}\nBundle Price: $${bundle.bundlePriceNzd} NZD\nIncludes:\n${bundle.itemNames
                                .map((n) => `- ${n}`)
                                .join('\n')}\n\n${bundle.rationale}\nPickup preferred or courier NZ-wide.`;
                              try {
                                await navigator.clipboard.writeText(ad);
                                onNotify(`Copied "${bundle.title}" bundle listing.`, 'success');
                              } catch {
                                onNotify('Clipboard unavailable.', 'error');
                              }
                            }}
                            className="min-h-[34px] px-3 bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-medium rounded-lg inline-flex items-center gap-1.5 transition"
                          >
                            <Copy className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                            <span>Copy Bundle Listing</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Top Quick Cash Picks */}
              {auditReport.topQuickCashPicks.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span>Top Quick-Cash Weekend Picks</span>
                  </h3>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800/80 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {auditReport.topQuickCashPicks.map((pick, idx) => (
                      <div key={`${pick.itemId}-${idx}`} className="p-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 dark:text-white truncate">
                            {pick.itemName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {pick.channel} · {pick.whyFast}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums text-xs font-bold text-sky-600 dark:text-sky-400 shrink-0">
                          ${pick.quickPriceNzd}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Pricing Adjustments with 1-click Apply */}
              {auditReport.pricingAdjustments.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    AI Price Calibration Suggestions
                  </h3>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800/80 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {auditReport.pricingAdjustments.map((adj) => {
                      const alreadyApplied = appliedItemIds.has(adj.itemId);
                      const isBusy = applyingItemId === adj.itemId;
                      return (
                        <div
                          key={adj.itemId}
                          className="p-3 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-slate-900 dark:text-white truncate">
                              {adj.itemName}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              <span className="font-mono tabular-nums">
                                ${adj.currentPriceNzd} → ${adj.suggestedPriceNzd} NZD
                              </span>{' '}
                              · {adj.reason}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={alreadyApplied || isBusy}
                            onClick={async () => {
                              setApplyingItemId(adj.itemId);
                              try {
                                await onApplySuggestedPrice(
                                  adj.itemId,
                                  adj.suggestedPriceNzd,
                                  adj.reason
                                );
                                setAppliedItemIds((prev) => new Set(prev).add(adj.itemId));
                              } finally {
                                setApplyingItemId(null);
                              }
                            }}
                            className={`min-h-[34px] px-3 text-[11px] font-semibold rounded-lg inline-flex items-center gap-1 transition shrink-0 ${
                              alreadyApplied
                                ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30'
                                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                            }`}
                          >
                            {isBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : alreadyApplied ? (
                              <Check className="w-3 h-3" />
                            ) : null}
                            <span>
                              {alreadyApplied ? 'Applied' : `Apply $${adj.suggestedPriceNzd}`}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Safety Alerts */}
              {auditReport.safetyAlerts.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-500/35 space-y-1">
                  <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>NZ Safety &amp; Compliance Checks</span>
                  </div>
                  <ul className="text-[11px] text-amber-900/90 dark:text-amber-200/90 space-y-1 pl-5 list-disc">
                    {auditReport.safetyAlerts.map((alert, idx) => (
                      <li key={idx}>{alert}</li>
                    ))}
                  </ul>
                </div>
              )}

              {auditReport.groundingSources.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
                  {auditReport.groundingSources.map((src) => (
                    <a
                      key={src.url}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-300 transition truncate max-w-[220px]"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{src.title}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Multi-Turn Stateful Shed Strategist Chat */}
      {activeTab === 'chat' && (
        <div className="p-4 space-y-3">
          {messages.length === 0 && (
            <div className="space-y-2.5">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Ask anything about your shed stocktake. The Strategist remembers follow-ups and verifies NZ market comps via Google Search.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => handleSendChat(prompt)}
                    className="text-left p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800/80 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200 transition"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.length > 0 && (
            <div className="space-y-3 max-h-[48dvh] sm:max-h-[380px] overflow-y-auto pr-1">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl p-3 text-xs ${
                    msg.role === 'user'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-500/30 text-emerald-950 dark:text-emerald-100 ml-8'
                      : 'bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 mr-4 space-y-2'
                  }`}
                >
                  <div className="whitespace-pre-line leading-relaxed">{msg.text}</div>
                  {msg.durationMs !== undefined && (
                    <div className="text-[11px] text-slate-500 font-mono">
                      gemini-4-hydrogen (high + Search) · {(msg.durationMs / 1000).toFixed(1)}s
                    </div>
                  )}
                  {msg.groundingSources && msg.groundingSources.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
                      {msg.groundingSources.map((src) => (
                        <a
                          key={src.url}
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-300 transition truncate max-w-[200px]"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{src.title}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {chatBusy && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400 animate-spin" />
                  <span>Checking your shed inventory &amp; NZ market listings...</span>
                </div>
              )}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendChat(chatInput);
            }}
            className="flex gap-2 pt-1"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask about bundles, quick cash, or NZ resale pricing..."
              className="flex-1 min-h-[42px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-3 text-xs text-slate-900 dark:text-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={chatBusy || !chatInput.trim()}
              className="min-h-[42px] px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Ask</span>
            </button>
          </form>
        </div>
      )}
    </section>
  );
};
