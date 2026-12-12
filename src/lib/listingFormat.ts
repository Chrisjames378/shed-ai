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
