import type { ItemCondition, StocktakeCategory } from '../types/stocktake';

export function buildNzListingText(item: {
  name: string;
  category: StocktakeCategory;
  condition: ItemCondition;
  quantity: number;
  priceNzd: number;
  notes?: string;
}): string {
  const totalOrUnit =
    item.quantity > 1
      ? `$${Math.round(item.priceNzd)} NZD each (${item.quantity} available)`
      : `$${Math.round(item.priceNzd)} NZD`;

  const lines = [
    item.name.trim(),
    `Price: ${totalOrUnit}`,
    `Condition: ${item.condition}`,
    `Category: ${item.category}`,
  ];

  if (item.notes?.trim()) {
    lines.push(`Details: ${item.notes.trim()}`);
  }

  lines.push('Pickup preferred or buyer-paid courier within NZ.');
  return lines.join('\n');
}

export interface TradeMeDraftInput {
  listingFormat: 'auction_buynow' | 'fixed_price';
  title: string;
  subtitle: string;
  categoryPath: string;
  condition: 'Used' | 'New';
  startPriceNzd: number;
  reservePriceNzd: number;
  buyNowPriceNzd: number;
  duration: string;
  pickupLocation: string;
  shippingEstimate: string;
  description: string;
}

export const TRADE_ME_SELL_URL = 'https://www.trademe.co.nz/a/sell';

export function buildTradeMeDraftText(draft: TradeMeDraftInput): string {
  const pricingLines =
    draft.listingFormat === 'fixed_price'
      ? [`Buy Now Only: $${Math.round(draft.buyNowPriceNzd)} NZD`]
      : [
          `Start Price: $${Math.round(draft.startPriceNzd)} NZD`,
          `Reserve Price: $${Math.round(draft.reservePriceNzd)} NZD`,
          `Buy Now: $${Math.round(draft.buyNowPriceNzd)} NZD`,
        ];

  const lines = [
    `TITLE: ${draft.title.trim()}`,
    draft.subtitle.trim() ? `SUBTITLE: ${draft.subtitle.trim()}` : '',
    `CATEGORY: ${draft.categoryPath.trim()}`,
    `CONDITION: ${draft.condition}`,
    `DURATION: ${draft.duration}`,
    ...pricingLines,
    `PICKUP: ${draft.pickupLocation.trim()}`,
    `SHIPPING: ${draft.shippingEstimate.trim()}`,
    '',
    'DESCRIPTION:',
    draft.description.trim(),
  ].filter((line, idx, arr) => {
    if (line !== '') return true;
    return idx > 0 && arr[idx - 1] !== '';
  });

  return lines.join('\n');
}
