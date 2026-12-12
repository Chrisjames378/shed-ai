import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, Sparkles, X } from 'lucide-react';
import type { OptimizedListingResult } from '../types/stocktake';

export interface ListingOptimizerTarget {
  name: string;
  category: string;
  condition: string;
  quantity: number;
  priceNzd: number;
  notes?: string;
  bestPlatform?: string;
}

interface ListingOptimizerModalProps {
  open: boolean;
  target: ListingOptimizerTarget | null;
  onClose: () => void;
  onApplyAskPrice?: (newPriceNzd: number) => Promise<void> | void;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

export const ListingOptimizerModal: React.FC<ListingOptimizerModalProps> = ({
  open,
  target,
  onClose,
  onApplyAskPrice,
  onNotify,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<OptimizedListingResult | null>(null);
  const [copiedField, setCopiedField] = useState<string>('');

  useEffect(() => {
    if (!open || !target) {
      setResult(null);
      setError('');
      return;
    }

    let cancelled = false;
    async function run() {
      setLoading(true);
      setError('');
      setResult(null);
      try {
        const res = await fetch('/api/ai/optimize-listing', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(target),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || 'Could not generate AI listing.');
        }
        if (!cancelled) {
          setResult(data as OptimizedListingResult);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to generate AI listing.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    run();
    return () => {
      cancelled = true;
    };
  }, [open, target]);

  if (!open || !target) return null;

  async function copyText(key: string, text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      onNotify(`Copied ${label} to clipboard.`, 'success');
      window.setTimeout(() => setCopiedField(''), 1800);
    } catch {
      onNotify('Clipboard access unavailable.', 'error');
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="listing-optimizer-title"
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4 no-print"
    >
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full max-h-[92dvh] overflow-y-auto shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3 sticky top-0 bg-slate-900 z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-600/20 text-emerald-400 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 id="listing-optimizer-title" className="text-sm font-semibold text-white truncate">
                AI Listing Copy &amp; Negotiation Strategist
              </h2>
              <p className="text-xs text-slate-400 truncate">{target.name}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close listing optimizer"
            className="min-h-[38px] min-w-[38px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {loading && (
            <div className="py-12 flex flex-col items-center justify-center text-center gap-2.5">
              <Loader2 className="w-7 h-7 text-emerald-400 animate-spin" />
              <p className="text-xs font-medium text-white">
                Worker 4 crafting NZ Trade Me &amp; FB Marketplace copy...
              </p>
              <p className="text-[11px] text-slate-400">
                Calibrating ask price, minimum cash floor, and Kiwi buyer keywords
              </p>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200">
              {error}
            </div>
          )}

          {!loading && result && (
            <>
              {/* Pricing Strategy Strip */}
              <div className="grid grid-cols-1 min-[360px]:grid-cols-3 gap-2 sm:gap-2.5">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">Quick-Sale Price</div>
                  <div className="text-base font-bold font-mono tabular-nums text-sky-400 mt-0.5">
                    ${result.quickSaleNzd} NZD
                  </div>
                </div>
                <div className="bg-slate-950 border border-emerald-500/30 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">Recommended Ask</div>
                  <div className="text-base font-bold font-mono tabular-nums text-emerald-400 mt-0.5">
                    ${result.askPriceNzd} NZD
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">Cash Walk-Away Floor</div>
                  <div className="text-base font-bold font-mono tabular-nums text-amber-300 mt-0.5">
                    ${result.minAcceptNzd} NZD
                  </div>
                </div>
              </div>

              {/* Titles */}
              <div className="space-y-2.5">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-400">
                      Trade Me NZ Title
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText('tm', result.tradeMeTitle, 'Trade Me title')}
                      className="text-[11px] text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1"
                    >
                      {copiedField === 'tm' ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>Copy</span>
                    </button>
                  </div>
                  <p className="text-xs font-semibold text-white">{result.tradeMeTitle}</p>
                </div>

                <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-400">
                      Facebook Marketplace NZ Title
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText('fb', result.fbMarketplaceTitle, 'FB title')}
                      className="text-[11px] text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1"
                    >
                      {copiedField === 'fb' ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>Copy</span>
                    </button>
                  </div>
                  <p className="text-xs font-semibold text-white">{result.fbMarketplaceTitle}</p>
                </div>
              </div>

              {/* Description */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-400">
                    Ready-to-Paste Listing Description
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'full',
                        `${result.fbMarketplaceTitle}\nPrice: $${result.askPriceNzd} NZD\n\n${result.description}`,
                        'full NZ listing'
                      )
                    }
                    className="min-h-[32px] px-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold rounded-lg inline-flex items-center gap-1.5 transition"
                  >
                    {copiedField === 'full' ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>Copy Full Ad</span>
                  </button>
                </div>
                <p className="text-xs text-slate-200 whitespace-pre-line leading-relaxed">
                  {result.description}
                </p>
              </div>

              {/* Negotiation & Timing */}
              <div className="space-y-1.5 text-xs text-slate-300 pt-1 border-t border-slate-800">
                <div>
                  <span className="font-semibold text-white">Negotiation Strategy: </span>
                  <span className="text-slate-300">{result.negotiationTip}</span>
                </div>
                <div className="text-[11px] text-slate-400">
                  Best Time to List: <span className="text-slate-200">{result.bestDayToList}</span>
                  {result.keywords.length > 0 && (
                    <>
                      {' · '}
                      Keywords:{' '}
                      <span className="text-slate-200">{result.keywords.join(', ')}</span>
                    </>
                  )}
                </div>
              </div>

              {result.groundingSources && result.groundingSources.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
                  {result.groundingSources.map((src) => (
                    <a
                      key={src.url}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-emerald-300 transition truncate max-w-[220px]"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{src.title}</span>
                    </a>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-800">
                {onApplyAskPrice && result.askPriceNzd !== target.priceNzd && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onApplyAskPrice(result.askPriceNzd);
                      onClose();
                    }}
                    className="min-h-[40px] px-4 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-xl transition"
                  >
                    Update Price to ${result.askPriceNzd} NZD
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-4 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-xl transition"
                >
                  Done
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
