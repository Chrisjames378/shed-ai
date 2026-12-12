import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { StocktakeItem } from '../types/stocktake';

export interface BrandedPdfOptions {
  ownerEmail?: string | null;
  linkedSheetTitle?: string;
  filterSummary?: string;
}

function formatNzd(amount: number): string {
  return `$${Math.round(amount).toLocaleString('en-NZ')}`;
}

function formatNzdWithCurrency(amount: number): string {
  return `$${Math.round(amount).toLocaleString('en-NZ')} NZD`;
}

function sanitizePdfText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function drawBrandedEmblem(doc: jsPDF, x: number, y: number, size: number) {
  // Rounded emerald emblem square
  doc.setFillColor(16, 185, 129);
  doc.roundedRect(x, y, size, size, 2.2, 2.2, 'F');

  // Crisp shed roofline & frame inside emblem
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.7);
  const pad = size * 0.22;
  const left = x + pad;
  const right = x + size - pad;
  const midX = x + size / 2;
  const topY = y + pad + 0.3;
  const eaveY = y + size * 0.48;
  const baseY = y + size - pad;

  doc.line(left - 0.5, eaveY, midX, topY);
  doc.line(midX, topY, right + 0.5, eaveY);
  doc.line(left + 0.4, eaveY, left + 0.4, baseY);
  doc.line(right - 0.4, eaveY, right - 0.4, baseY);
  doc.line(left + 0.4, baseY, right - 0.4, baseY);
}

export function exportBrandedStocktakePdf(
  items: StocktakeItem[],
  options: BrandedPdfOptions = {}
): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const now = new Date();
  const dateDisplay = now.toLocaleString('en-NZ', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const fileDate = now.toISOString().slice(0, 10);

  // --- Branded Dark Slate Header Banner ---
  doc.setFillColor(15, 23, 42); // #0f172a
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setFillColor(16, 185, 129); // #10b981 accent bar
  doc.rect(0, 34, pageWidth, 1.8, 'F');

  drawBrandedEmblem(doc, margin, 9, 13);

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('ShedStock AI', margin + 17, 15.5);

  doc.setTextColor(148, 163, 184);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('New Zealand Shed Stocktake & Resale Valuation Report', margin + 17, 21.5);

  // Right-aligned metadata block in header
  doc.setTextColor(203, 213, 225);
  doc.setFontSize(8.5);
  doc.text(`Generated: ${dateDisplay}`, pageWidth - margin, 13.5, { align: 'right' });

  const metaLines: string[] = [];
  if (options.ownerEmail) metaLines.push(`Account: ${options.ownerEmail}`);
  if (options.linkedSheetTitle) metaLines.push(`Sheet: ${options.linkedSheetTitle}`);
  if (options.filterSummary) metaLines.push(`Scope: ${options.filterSummary}`);
  if (metaLines.length > 0) {
    doc.setTextColor(110, 231, 183);
    doc.setFontSize(8);
    doc.text(metaLines.slice(0, 2).join('  |  '), pageWidth - margin, 19.5, { align: 'right' });
  }

  doc.setTextColor(148, 163, 184);
  doc.setFontSize(8);
  doc.text('Currency: New Zealand Dollars (NZD)', pageWidth - margin, 25.5, { align: 'right' });

  // --- Portfolio KPI Computation ---
  let totalUnits = 0;
  let unsoldValue = 0;
  let soldCash = 0;
  let soldEntries = 0;
  let unsoldOrListedEntries = 0;
  const safetyItems: StocktakeItem[] = [];

  const categoryMap = new Map<
    string,
    { entries: number; units: number; unsoldValue: number; soldCash: number }
  >();

  for (const item of items) {
    totalUnits += item.quantity;
    if (item.safetyFlag.trim()) {
      safetyItems.push(item);
    }

    const catEntry = categoryMap.get(item.category) ?? {
      entries: 0,
      units: 0,
      unsoldValue: 0,
      soldCash: 0,
    };
    catEntry.entries += 1;
    catEntry.units += item.quantity;

    if (item.status === 'sold') {
      soldEntries += 1;
      soldCash += item.soldPriceNzd;
      catEntry.soldCash += item.soldPriceNzd;
    } else {
      unsoldOrListedEntries += 1;
      const estTotal = item.priceNzd * item.quantity;
      unsoldValue += estTotal;
      catEntry.unsoldValue += estTotal;
    }

    categoryMap.set(item.category, catEntry);
  }

  const estReplacementNzd = Math.round(unsoldValue * 1.75);

  // --- 4 KPI Summary Cards ---
  const cardY = 42;
  const cardGap = 3.5;
  const cardWidth = (contentWidth - cardGap * 3) / 4;
  const cardHeight = 20;

  const kpiCards = [
    {
      label: 'TOTAL STOCK UNITS',
      value: `${totalUnits.toLocaleString('en-NZ')}`,
      sub: `${items.length} ledger entries`,
      accent: [15, 23, 42] as const,
    },
    {
      label: 'UNSOLD SHED VALUE',
      value: formatNzdWithCurrency(unsoldValue),
      sub: `${unsoldOrListedEntries} active listings/items`,
      accent: [5, 150, 105] as const,
    },
    {
      label: 'CASH EARNED (SOLD)',
      value: formatNzdWithCurrency(soldCash),
      sub: `${soldEntries} sold item(s)`,
      accent: [2, 132, 199] as const,
    },
    {
      label: 'EST. REPLACEMENT (~1.75x)',
      value: formatNzdWithCurrency(estReplacementNzd),
      sub: 'Indicative NZ retail cover',
      accent: [217, 119, 6] as const,
    },
  ];

  kpiCards.forEach((card, idx) => {
    const cx = margin + idx * (cardWidth + cardGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(cx, cardY, cardWidth, cardHeight, 1.8, 1.8, 'FD');

    doc.setFillColor(card.accent[0], card.accent[1], card.accent[2]);
    doc.rect(cx, cardY, cardWidth, 1.2, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(100, 116, 139);
    doc.text(card.label, cx + 2.8, cardY + 5.6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(card.accent[0], card.accent[1], card.accent[2]);
    doc.text(card.value, cx + 2.8, cardY + 12.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(card.sub, cx + 2.8, cardY + 17);
  });

  let cursorY = cardY + cardHeight + 8;

  // --- Category Valuation Summary ---
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Category Valuation Breakdown', margin, cursorY);
  cursorY += 2.5;

  const sortedCategories = Array.from(categoryMap.entries()).sort(
    (a, b) => b[1].unsoldValue - a[1].unsoldValue || b[1].units - a[1].units
  );

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    head: [['Category', 'Entries', 'Units', 'Unsold Est. (NZD)', 'Share %', 'Sold Cash (NZD)']],
    body:
      sortedCategories.length > 0
        ? sortedCategories.map(([cat, stats]) => {
            const sharePct =
              unsoldValue > 0 ? Math.round((stats.unsoldValue / unsoldValue) * 100) : 0;
            return [
              cat,
              String(stats.entries),
              String(stats.units),
              formatNzd(stats.unsoldValue),
              `${sharePct}%`,
              formatNzd(stats.soldCash),
            ];
          })
        : [['No items recorded', '0', '0', '$0', '0%', '$0']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [248, 250, 252],
      fontStyle: 'bold',
      fontSize: 7.8,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      1: { halign: 'right' },
      2: { halign: 'right' },
      3: { halign: 'right', fontStyle: 'bold' },
      4: { halign: 'right' },
      5: { halign: 'right' },
    },
  });

  const afterCategoryTableY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? cursorY + 25;
  cursorY = afterCategoryTableY + 8;

  // --- Complete Itemized Stocktake Ledger ---
  if (cursorY > pageHeight - 40) {
    doc.addPage();
    cursorY = 18;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Complete Itemized Stocktake Ledger (${items.length} entries)`, margin, cursorY);
  cursorY += 2.5;

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin, bottom: 18 },
    head: [
      [
        'Item & Specs / Notes',
        'Category',
        'Condition',
        'Qty',
        'Unit NZD',
        'Total Est.',
        'Status / Cash',
        'Best NZ Platform',
      ],
    ],
    body:
      items.length > 0
        ? items.map((item) => {
            const totalEst = item.priceNzd * item.quantity;
            const detailParts = [
              sanitizePdfText(item.name),
              item.notes ? `Specs: ${sanitizePdfText(item.notes)}` : '',
              item.safetyFlag ? `SAFETY: ${sanitizePdfText(item.safetyFlag)}` : '',
            ].filter(Boolean);

            const statusText =
              item.status === 'sold'
                ? `SOLD (${formatNzd(item.soldPriceNzd)})`
                : item.status === 'listed'
                  ? 'Listed'
                  : 'Unsold';

            return [
              detailParts.join('\n'),
              item.category,
              item.condition,
              String(item.quantity),
              formatNzd(item.priceNzd),
              formatNzd(totalEst),
              statusText,
              item.bestPlatform || 'FB Marketplace NZ',
            ];
          })
        : [['No shed items in scope', '-', '-', '0', '$0', '$0', '-', '-']],
    theme: 'striped',
    styles: {
      font: 'helvetica',
      fontSize: 7.4,
      cellPadding: 2.1,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.15,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 52 },
      1: { cellWidth: 24 },
      2: { cellWidth: 21 },
      3: { cellWidth: 10, halign: 'right' },
      4: { cellWidth: 17, halign: 'right' },
      5: { cellWidth: 18, halign: 'right', fontStyle: 'bold' },
      6: { cellWidth: 20 },
      7: { cellWidth: 20 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 0) {
        const txt = String(data.cell.text.join(' '));
        if (txt.includes('SAFETY:')) {
          data.cell.styles.textColor = [146, 64, 14];
        }
      }
      if (data.section === 'body' && data.column.index === 6) {
        const txt = String(data.cell.text.join(' '));
        if (txt.startsWith('SOLD')) {
          data.cell.styles.textColor = [2, 132, 199];
          data.cell.styles.fontStyle = 'bold';
        } else if (txt === 'Listed') {
          data.cell.styles.textColor = [180, 83, 9];
        }
      }
    },
  });

  // --- Safety & Compliance Summary Block (if any flags present) ---
  if (safetyItems.length > 0) {
    const afterLedgerY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 60;
    let safetyY = afterLedgerY + 8;
    if (safetyY > pageHeight - 36) {
      doc.addPage();
      safetyY = 18;
    }

    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(245, 158, 11);
    doc.setLineWidth(0.35);

    const lines = safetyItems.map(
      (s) => `• ${sanitizePdfText(s.name)}: ${sanitizePdfText(s.safetyFlag)}`
    );
    const wrappedLines: string[] = [];
    lines.forEach((l) => {
      const split = doc.splitTextToSize(l, contentWidth - 8) as string[];
      wrappedLines.push(...split);
    });
    const boxHeight = Math.min(80, 12 + wrappedLines.slice(0, 14).length * 4.2);

    doc.roundedRect(margin, safetyY, contentWidth, boxHeight, 1.8, 1.8, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(146, 64, 14);
    doc.text(
      `Safety & NZ Compliance Notices (${safetyItems.length} flagged item${safetyItems.length === 1 ? '' : 's'})`,
      margin + 4,
      safetyY + 6
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(120, 53, 15);
    doc.text(wrappedLines.slice(0, 14), margin + 4, safetyY + 11.2);
  }

  // --- Page Footers Across All Pages ---
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'ShedStock AI · New Zealand Shed Stocktake & Valuation Report',
      margin,
      pageHeight - 7.5
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 7.5, {
      align: 'right',
    });
  }

  doc.save(`ShedStock_NZ_Report_${fileDate}.pdf`);
}
