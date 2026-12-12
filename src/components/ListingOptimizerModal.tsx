import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Gavel,
  Loader2,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { buildTradeMeDraftText, TRADE_ME_SELL_URL } from '../lib/listingFormat';
import type { OptimizedListingResult } from '../types/stocktake';

export interface ListingOptimizerTarget {
  name: string;
  category: string;
  condition: string;
  quantity: number;
  priceNzd: number;
  priceRangeLowNzd?: number;
  priceRangeHighNzd?: number;
  safetyFlag?: string;
  notes?: string;
  bestPlatform?: string;
}

interface ListingOptimizerModalProps {
  open: boolean;
  target: ListingOptimizerTarget | null;
  onClose: () => void;
  onApplyAskPrice?: (newPriceNzd: number) => Promise<void> | void;
  onMarkListed?: () => Promise<void> | void;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

export const ListingOptimizerModal: React.FC<ListingOptimizerModalProps> = ({
  open,
  target,
  onClose,
  onApplyAskPrice,
  onMarkListed,
  onNotify,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<OptimizedListingResult | null>(null);
  const [copiedField, setCopiedField] = useState<string>('');
  const [activeView, setActiveView] = useState<'trademe' | 'fb'>('trademe');
  const [markingListed, setMarkingListed] = useState(false);

  // Editable Trade Me Draft fields
  const [listingFormat, setListingFormat] = useState<'auction_buynow' | 'fixed_price'>('auction_buynow');
  const [tmTitle, setTmTitle] = useState('');
  const [tmSubtitle, setTmSubtitle] = useState('');
  const [tmCategory, setTmCategory] = useState('');
  const [tmCondition, setTmCondition] = useState<'Used' | 'New'>('Used');
  const [startPrice, setStartPrice] = useState(0);
  const [reservePrice, setReservePrice] = useState(0);
  const [buyNowPrice, setBuyNowPrice] = useState(0);
  const [duration, setDuration] = useState('7 days');
  const [pickupHint, setPickupHint] = useState('');
  const [shippingHint, setShippingHint] = useState('');
  const [draftDescription, setDraftDescription] = useState('');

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
      setActiveView('trademe');
      try {
        const res = await fetch('/api/ai/optimize-listing', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(target),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || 'Could not generate Trade Me draft.');
        }
        if (!cancelled) {
          const opt = data as OptimizedListingResult;
          setResult(opt);
          setListingFormat('auction_buynow');
          setTmTitle(opt.tradeMeTitle);
          setTmSubtitle(opt.tradeMeSubtitle || '');
          setTmCategory(opt.tradeMeCategoryPath || '');
          setTmCondition(opt.tradeMeCondition === 'New' ? 'New' : 'Used');
          setStartPrice(opt.startPriceNzd);
          setReservePrice(opt.reservePriceNzd);
          setBuyNowPrice(opt.buyNowPriceNzd);
          setDuration(opt.auctionDuration || '7 days');
          setPickupHint(opt.pickupLocationHint || 'Local pickup preferred');
          setShippingHint(opt.shippingEstimateNzd || 'Tracked NZ Post courier at buyer cost');
          setDraftDescription(opt.description);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to generate Trade Me draft.');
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

  function getFullTradeMeDraft() {
    return buildTradeMeDraftText({
      listingFormat,
      title: tmTitle,
      subtitle: tmSubtitle,
      categoryPath: tmCategory,
      condition: tmCondition,
      startPriceNzd: startPrice,
      reservePriceNzd: reservePrice,
      buyNowPriceNzd: buyNowPrice,
      duration,
      pickupLocation: pickupHint,
      shippingEstimate: shippingHint,
      description: draftDescription,
    });
  }

  async function handleCopyAndMarkListed() {
    setMarkingListed(true);
    try {
      await copyText('tm_full', getFullTradeMeDraft(), 'Trade Me listing draft');
      if (onMarkListed) {
        await onMarkListed();
      }
      onClose();
    } finally {
      setMarkingListed(false);
    }
  }

  const unitEquivAsk =
    target.quantity > 1
      ? Math.max(1, Math.round(buyNowPrice / target.quantity))
      : Math.max(1, Math.round(buyNowPrice));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="listing-optimizer-title"
      className="fixed inset-0 z-50 bg-slate-950/70 dark:bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-2 sm:p-4 no-print"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[92dvh] overflow-y-auto shadow-2xl">
        {/* Sticky Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 sticky top-0 bg-white dark:bg-slate-900 z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Gavel className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="listing-optimizer-title"
                className="text-sm font-semibold text-slate-900 dark:text-white truncate"
              >
                Direct Trade Me Draft &amp; Listing Generator
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {target.name} · Valued ${Math.round(target.priceNzd)} NZD
                {target.quantity > 1 ? ` × ${target.quantity}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close listing draft generator"
            className="min-h-[38px] min-w-[38px] rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {loading && (
            <div className="py-12 flex flex-col items-center justify-center text-center gap-2.5">
              <Loader2 className="w-7 h-7 text-emerald-500 dark:text-emerald-400 animate-spin" />
              <p className="text-xs font-medium text-slate-900 dark:text-white">
                Worker 4 building Trade Me NZ draft &amp; valuation pricing...
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Mapping category path, Start/Reserve/Buy Now NZD, and NZ Post shipping copy
              </p>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/40 text-xs text-rose-700 dark:text-rose-200">
              {error}
            </div>
          )}

          {!loading && result && (
            <>
              {/* Platform View Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Draft platform view"
                  className="inline-flex bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeView === 'trademe'}
                    onClick={() => setActiveView('trademe')}
                    className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      activeView === 'trademe'
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Gavel className="w-3.5 h-3.5" />
                    <span>Trade Me Draft</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeView === 'fb'}
                    onClick={() => setActiveView('fb')}
                    className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      activeView === 'fb'
                        ? 'bg-emerald-600 text-white font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>FB Marketplace &amp; Pricing</span>
                  </button>
                </div>

                {activeView === 'trademe' && (
                  <div
                    role="group"
                    aria-label="Trade Me format"
                    className="inline-flex bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-[11px] font-medium"
                  >
                    <button
                      type="button"
                      onClick={() => setListingFormat('auction_buynow')}
                      className={`px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap ${
                        listingFormat === 'auction_buynow'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs dark:shadow-none'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Auction + Buy Now
                    </button>
                    <button
                      type="button"
                      onClick={() => setListingFormat('fixed_price')}
                      className={`px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap ${
                        listingFormat === 'fixed_price'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs dark:shadow-none'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Buy Now Only
                    </button>
                  </div>
                )}
              </div>

              {activeView === 'trademe' ? (
                <div className="space-y-3">
                  {/* Title + Subtitle */}
                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="tm-draft-title"
                        className="text-[11px] font-semibold text-slate-600 dark:text-slate-400"
                      >
                        Trade Me Title ({tmTitle.length}/80)
                      </label>
                      <button
                        type="button"
                        onClick={() => copyText('tm_title', tmTitle, 'Trade Me title')}
                        className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                      >
                        {copiedField === 'tm_title' ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Copy Title</span>
                      </button>
                    </div>
                    <input
                      id="tm-draft-title"
                      type="text"
                      maxLength={80}
                      value={tmTitle}
                      onChange={(e) => setTmTitle(e.target.value)}
                      className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <div className="sm:col-span-6">
                        <label
                          htmlFor="tm-draft-subtitle"
                          className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                        >
                          Subtitle ({tmSubtitle.length}/50)
                        </label>
                        <input
                          id="tm-draft-subtitle"
                          type="text"
                          maxLength={50}
                          value={tmSubtitle}
                          onChange={(e) => setTmSubtitle(e.target.value)}
                          className="w-full min-h-[36px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label
                          htmlFor="tm-draft-cond"
                          className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                        >
                          Condition
                        </label>
                        <select
                          id="tm-draft-cond"
                          value={tmCondition}
                          onChange={(e) =>
                            setTmCondition(e.target.value === 'New' ? 'New' : 'Used')
                          }
                          className="w-full min-h-[36px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                        >
                          <option value="Used">Used</option>
                          <option value="New">New</option>
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <label
                          htmlFor="tm-draft-dur"
                          className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                        >
                          Duration
                        </label>
                        <select
                          id="tm-draft-dur"
                          value={duration}
                          onChange={(e) => setDuration(e.target.value)}
                          className="w-full min-h-[36px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                        >
                          <option value="3 days">3 days</option>
                          <option value="5 days">5 days</option>
                          <option value="7 days">7 days</option>
                          <option value="10 days">10 days</option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Category + Valuation-Anchored Pricing */}
                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="tm-draft-cat"
                        className="text-[11px] font-semibold text-slate-600 dark:text-slate-400"
                      >
                        Suggested Trade Me Category Path
                      </label>
                      <button
                        type="button"
                        onClick={() => copyText('tm_cat', tmCategory, 'category path')}
                        className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                      >
                        {copiedField === 'tm_cat' ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Copy</span>
                      </button>
                    </div>
                    <input
                      id="tm-draft-cat"
                      type="text"
                      value={tmCategory}
                      onChange={(e) => setTmCategory(e.target.value)}
                      className="w-full min-h-[36px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                    />

                    <div
                      className={`grid gap-2 ${
                        listingFormat === 'fixed_price'
                          ? 'grid-cols-1 sm:grid-cols-2'
                          : 'grid-cols-3'
                      }`}
                    >
                      {listingFormat === 'auction_buynow' && (
                        <>
                          <div>
                            <label
                              htmlFor="tm-start"
                              className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                            >
                              Start ($ NZD)
                            </label>
                            <input
                              id="tm-start"
                              type="number"
                              min={1}
                              max={1000000}
                              value={startPrice}
                              onChange={(e) =>
                                setStartPrice(Math.max(1, Number(e.target.value) || 1))
                              }
                              className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs font-mono tabular-nums font-bold text-sky-600 dark:text-sky-400 focus:outline-none focus:border-emerald-500"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="tm-reserve"
                              className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                            >
                              Reserve ($ NZD)
                            </label>
                            <input
                              id="tm-reserve"
                              type="number"
                              min={1}
                              max={1000000}
                              value={reservePrice}
                              onChange={(e) =>
                                setReservePrice(Math.max(1, Number(e.target.value) || 1))
                              }
                              className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs font-mono tabular-nums font-bold text-amber-600 dark:text-amber-300 focus:outline-none focus:border-emerald-500"
                            />
                          </div>
                        </>
                      )}

                      <div>
                        <label
                          htmlFor="tm-buynow"
                          className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                        >
                          Buy Now ($ NZD)
                        </label>
                        <input
                          id="tm-buynow"
                          type="number"
                          min={1}
                          max={1000000}
                          value={buyNowPrice}
                          onChange={(e) =>
                            setBuyNowPrice(Math.max(1, Number(e.target.value) || 1))
                          }
                          className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-emerald-500/50 rounded-lg px-2.5 text-xs font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label
                          htmlFor="tm-pickup"
                          className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                        >
                          Pickup Options
                        </label>
                        <input
                          id="tm-pickup"
                          type="text"
                          value={pickupHint}
                          onChange={(e) => setPickupHint(e.target.value)}
                          className="w-full min-h-[36px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="tm-shipping"
                          className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                        >
                          NZ Shipping / Courier
                        </label>
                        <input
                          id="tm-shipping"
                          type="text"
                          value={shippingHint}
                          onChange={(e) => setShippingHint(e.target.value)}
                          className="w-full min-h-[36px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Editable Description */}
                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="tm-draft-body"
                        className="text-[11px] font-semibold text-slate-600 dark:text-slate-400"
                      >
                        Trade Me Description Copy (Editable)
                      </label>
                      <button
                        type="button"
                        onClick={() => copyText('tm_body', draftDescription, 'listing description')}
                        className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                      >
                        {copiedField === 'tm_body' ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Copy Description</span>
                      </button>
                    </div>
                    <textarea
                      id="tm-draft-body"
                      rows={5}
                      value={draftDescription}
                      onChange={(e) => setDraftDescription(e.target.value)}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg p-2.5 text-xs text-slate-800 dark:text-slate-100 leading-relaxed focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Pricing Strategy Strip */}
                  <div className="grid grid-cols-1 min-[360px]:grid-cols-3 gap-2 sm:gap-2.5">
                    <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Quick-Sale Price
                      </div>
                      <div className="text-base font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400 mt-0.5">
                        ${result.quickSaleNzd} NZD
                      </div>
                    </div>
                    <div className="bg-slate-50 dark:bg-slate-950 border border-emerald-500/35 rounded-xl p-3">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Recommended Ask
                      </div>
                      <div className="text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                        ${result.askPriceNzd} NZD
                      </div>
                    </div>
                    <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Cash Walk-Away Floor
                      </div>
                      <div className="text-base font-bold font-mono tabular-nums text-amber-600 dark:text-amber-300 mt-0.5">
                        ${result.minAcceptNzd} NZD
                      </div>
                    </div>
                  </div>

                  {/* FB Marketplace Title */}
                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Facebook Marketplace NZ Title
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText('fb', result.fbMarketplaceTitle, 'FB title')}
                        className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                      >
                        {copiedField === 'fb' ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Copy</span>
                      </button>
                    </div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      {result.fbMarketplaceTitle}
                    </p>
                  </div>

                  {/* Ready-to-Paste Ad */}
                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Facebook Marketplace Ad Copy
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(
                            'full_fb',
                            `${result.fbMarketplaceTitle}\nPrice: $${result.askPriceNzd} NZD\n\n${draftDescription}`,
                            'full FB listing'
                          )
                        }
                        className="min-h-[32px] px-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold rounded-lg inline-flex items-center gap-1.5 transition"
                      >
                        {copiedField === 'full_fb' ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Copy FB Ad</span>
                      </button>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                      {draftDescription}
                    </p>
                  </div>
                </div>
              )}

              {/* Negotiation & Timing */}
              <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    Negotiation Strategy:{' '}
                  </span>
                  <span>{result.negotiationTip}</span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Best Time to List:{' '}
                  <span className="text-slate-800 dark:text-slate-200 font-medium">
                    {result.bestDayToList}
                  </span>
                  {result.keywords.length > 0 && (
                    <>
                      {' · '}
                      Keywords:{' '}
                      <span className="text-slate-800 dark:text-slate-200">
                        {result.keywords.join(', ')}
                      </span>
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
                      className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-300 transition truncate max-w-[220px]"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{src.title}</span>
                    </a>
                  ))}
                </div>
              )}

              {/* Bottom Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <a
                  href={TRADE_ME_SELL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] px-3.5 bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold rounded-xl inline-flex items-center gap-1.5 transition whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Trade Me Sell</span>
                </a>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      copyText('tm_full', getFullTradeMeDraft(), 'Trade Me listing draft')
                    }
                    className="min-h-[40px] px-3.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition whitespace-nowrap"
                  >
                    {copiedField === 'tm_full' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
                    )}
                    <span>Copy Full Draft</span>
                  </button>

                  {onMarkListed && (
                    <button
                      type="button"
                      disabled={markingListed}
                      onClick={handleCopyAndMarkListed}
                      className="min-h-[40px] px-3.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-1.5 transition whitespace-nowrap"
                    >
                      {markingListed ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Tag className="w-3.5 h-3.5" />
                      )}
                      <span>Copy &amp; Mark Listed</span>
                    </button>
                  )}

                  {onApplyAskPrice && unitEquivAsk !== Math.round(target.priceNzd) && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onApplyAskPrice(unitEquivAsk);
                        onClose();
                      }}
                      className="min-h-[40px] px-3.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold rounded-xl transition whitespace-nowrap"
                    >
                      Save Price ${unitEquivAsk}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
