import type { StocktakeItem } from '../types/stocktake';

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  sheetTabs: string[];
  spreadsheetUrl: string;
}

const SHEET_HEADERS = [
  'Item ID',
  'Item Name',
  'Category',
  'Condition',
  'Qty',
  'Unit Price (NZD)',
  'Line Value (NZD)',
  'NZ Market Low',
  'NZ Market High',
  'Status',
  'Cash Earned (NZD)',
  'Best NZ Platform',
  'Notes & Specs',
  'Updated (NZ)',
];

function buildSheetRows(items: StocktakeItem[]): (string | number)[][] {
  const rows: (string | number)[][] = [SHEET_HEADERS];

  for (const item of items) {
    const lineValue =
      item.status === 'sold' ? item.soldPriceNzd : Math.round(item.priceNzd * item.quantity * 100) / 100;

    rows.push([
      item.id,
      item.name,
      item.category,
      item.condition,
      item.quantity,
      item.priceNzd,
      lineValue,
      item.priceRangeLowNzd,
      item.priceRangeHighNzd,
      item.status.toUpperCase(),
      item.status === 'sold' ? item.soldPriceNzd : 0,
      item.bestPlatform,
      [item.notes, item.safetyFlag ? `Safety: ${item.safetyFlag}` : ''].filter(Boolean).join(' | '),
      new Date(item.updatedAtMs).toLocaleString('en-NZ'),
    ]);
  }

  return rows;
}

export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  return trimmed;
}

export async function fetchSpreadsheetMetadata(
  accessToken: string,
  spreadsheetIdOrUrl: string
): Promise<SpreadsheetMetadata> {
  const spreadsheetId = extractSpreadsheetId(spreadsheetIdOrUrl);
  if (!spreadsheetId) {
    throw new Error('Please enter a valid Google Sheet ID or URL.');
  }

  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Google Sheets returned ${res.status}`);
  }

  const sheetTabs: string[] = Array.isArray(data.sheets)
    ? data.sheets
        .map((s: { properties?: { title?: string } }) => s.properties?.title)
        .filter((t: unknown): t is string => typeof t === 'string' && t.length > 0)
    : [];

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title: data.properties?.title || 'Untitled Spreadsheet',
    sheetTabs: sheetTabs.length > 0 ? sheetTabs : ['Sheet1'],
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
  };
}

export async function createStocktakeSpreadsheet(
  accessToken: string,
  title: string,
  items: StocktakeItem[]
): Promise<SpreadsheetMetadata> {
  const tabName = 'ShedStock Ledger';
  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: {
        title: title.trim() || 'ShedStock AI — NZ Stocktake',
        locale: 'en_NZ',
      },
      sheets: [
        {
          properties: {
            title: tabName,
            gridProperties: {
              frozenRowCount: 1,
            },
          },
        },
      ],
    }),
  });

  const created = await createRes.json();
  if (!createRes.ok) {
    throw new Error(created?.error?.message || `Failed to create Google Sheet (${createRes.status}).`);
  }

  const spreadsheetId: string = created.spreadsheetId;
  const spreadsheetUrl: string =
    created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

  await syncItemsToSpreadsheet(accessToken, spreadsheetId, tabName, items);

  return {
    spreadsheetId,
    title: created.properties?.title || title,
    sheetTabs: [tabName],
    spreadsheetUrl,
  };
}

export async function syncItemsToSpreadsheet(
  accessToken: string,
  spreadsheetId: string,
  sheetTab: string,
  items: StocktakeItem[]
): Promise<{ updatedRows: number; spreadsheetUrl: string }> {
  const escapedTab = `'${sheetTab.replace(/'/g, "''")}'`;

  // Clear existing sheet values before writing the fresh ledger snapshot
  const clearRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(`${escapedTab}!A1:N2000`)}:clear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    }
  );

  if (!clearRes.ok) {
    const errBody = await clearRes.json().catch(() => ({}));
    throw new Error(errBody?.error?.message || `Failed to clear sheet tab (${clearRes.status}).`);
  }

  const rows = buildSheetRows(items);
  const range = `${escapedTab}!A1:N${rows.length}`;

  const updateRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range,
        majorDimension: 'ROWS',
        values: rows,
      }),
    }
  );

  const updateData = await updateRes.json();
  if (!updateRes.ok) {
    throw new Error(updateData?.error?.message || `Failed to write rows (${updateRes.status}).`);
  }

  return {
    updatedRows: rows.length,
    spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
  };
}

export function downloadStocktakeCsv(items: StocktakeItem[]): void {
  const rows = buildSheetRows(items);
  const csvContent = rows
    .map((row) =>
      row
        .map((cell) => {
          const str = String(cell ?? '');
          if (/[",\n\r]/.test(str)) {
            return `"${str.replace(/"/g, '""')}"`;
          }
          return str;
        })
        .join(',')
    )
    .join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `shedstock-nz-${dateStr}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
