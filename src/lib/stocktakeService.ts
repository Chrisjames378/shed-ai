import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  ITEM_CONDITIONS,
  STOCKTAKE_CATEGORIES,
  type ItemCondition,
  type ItemStatus,
  type ScanMode,
  type ShedConfig,
  type StocktakeCategory,
  type StocktakeItem,
} from '../types/stocktake';

function sanitizeCategory(val: string): StocktakeCategory {
  return (STOCKTAKE_CATEGORIES as readonly string[]).includes(val)
    ? (val as StocktakeCategory)
    : 'Other';
}

function sanitizeCondition(val: string): ItemCondition {
  return (ITEM_CONDITIONS as readonly string[]).includes(val)
    ? (val as ItemCondition)
    : 'Good (Working)';
}

function sanitizeScanMode(val: string): ScanMode {
  const allowed: ScanMode[] = ['single', 'bulk', 'plate', 'voice', 'manual'];
  return allowed.includes(val as ScanMode) ? (val as ScanMode) : 'manual';
}

function sanitizeStatus(val: string): ItemStatus {
  const allowed: ItemStatus[] = ['unsold', 'listed', 'sold'];
  return allowed.includes(val as ItemStatus) ? (val as ItemStatus) : 'unsold';
}

function clampStr(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
}

function generateItemId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `item_${ts}_${rand}`;
}

export function subscribeStocktakeItems(
  uid: string,
  onItems: (items: StocktakeItem[]) => void,
  onError: (err: Error) => void
) {
  const colPath = `users/${uid}/stocktakeItems`;
  const q = query(collection(db, colPath), orderBy('createdAt', 'desc'), limit(250));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: StocktakeItem[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        const createdTs = d.createdAt instanceof Timestamp ? d.createdAt.toMillis() : Date.now();
        const updatedTs = d.updatedAt instanceof Timestamp ? d.updatedAt.toMillis() : Date.now();
        return {
          id: docSnap.id,
          ownerId: String(d.ownerId || uid),
          name: String(d.name || 'Unnamed Item'),
          category: sanitizeCategory(String(d.category || 'Other')),
          condition: sanitizeCondition(String(d.condition || 'Good (Working)')),
          quantity: clampInt(d.quantity, 1, 10000, 1),
          priceNzd: clampNum(d.priceNzd, 0, 1000000, 0),
          priceRangeLowNzd: clampNum(d.priceRangeLowNzd, 0, 1000000, 0),
          priceRangeHighNzd: clampNum(d.priceRangeHighNzd, 0, 1000000, 0),
          bestPlatform: String(d.bestPlatform || 'FB Marketplace NZ'),
          marketNotes: String(d.marketNotes || ''),
          safetyFlag: String(d.safetyFlag || ''),
          scanMode: sanitizeScanMode(String(d.scanMode || 'manual')),
          status: sanitizeStatus(String(d.status || 'unsold')),
          soldPriceNzd: clampNum(d.soldPriceNzd, 0, 1000000, 0),
          notes: String(d.notes || ''),
          createdAtMs: createdTs,
          updatedAtMs: updatedTs,
        };
      });
      onItems(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export interface CreateItemPayload {
  name: string;
  category: StocktakeCategory;
  condition: ItemCondition;
  quantity: number;
  priceNzd: number;
  priceRangeLowNzd: number;
  priceRangeHighNzd: number;
  bestPlatform: string;
  marketNotes: string;
  safetyFlag: string;
  scanMode: ScanMode;
  status?: ItemStatus;
  soldPriceNzd?: number;
  notes: string;
}

export async function createStocktakeItem(uid: string, input: CreateItemPayload): Promise<string> {
  const itemId = generateItemId();
  const docPath = `users/${uid}/stocktakeItems/${itemId}`;
  const cleanName = clampStr(input.name, 200);
  if (!cleanName) {
    throw new Error('Item name cannot be empty.');
  }

  const price = clampNum(input.priceNzd, 0, 1000000, 0);
  const low = clampNum(input.priceRangeLowNzd, 0, 1000000, price);
  const high = Math.max(low, clampNum(input.priceRangeHighNzd, 0, 1000000, price));

  const payload = {
    ownerId: uid,
    name: cleanName,
    category: sanitizeCategory(input.category),
    condition: sanitizeCondition(input.condition),
    quantity: clampInt(input.quantity, 1, 10000, 1),
    priceNzd: price,
    priceRangeLowNzd: low,
    priceRangeHighNzd: high,
    bestPlatform: clampStr(input.bestPlatform, 80) || 'FB Marketplace NZ',
    marketNotes: clampStr(input.marketNotes, 600),
    safetyFlag: clampStr(input.safetyFlag, 300),
    scanMode: sanitizeScanMode(input.scanMode),
    status: sanitizeStatus(input.status || 'unsold'),
    soldPriceNzd: clampNum(input.soldPriceNzd ?? 0, 0, 1000000, 0),
    notes: clampStr(input.notes, 500),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', uid, 'stocktakeItems', itemId), payload);
    return itemId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export interface UpdateItemPayload {
  name?: string;
  category?: StocktakeCategory;
  condition?: ItemCondition;
  quantity?: number;
  priceNzd?: number;
  priceRangeLowNzd?: number;
  priceRangeHighNzd?: number;
  bestPlatform?: string;
  marketNotes?: string;
  safetyFlag?: string;
  notes?: string;
  status?: ItemStatus;
  soldPriceNzd?: number;
}

export async function updateStocktakeItem(
  uid: string,
  itemId: string,
  updates: UpdateItemPayload
): Promise<void> {
  const docPath = `users/${uid}/stocktakeItems/${itemId}`;
  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (updates.name !== undefined) {
    const cleanName = clampStr(updates.name, 200);
    if (!cleanName) throw new Error('Item name cannot be empty.');
    patch.name = cleanName;
  }
  if (updates.category !== undefined) patch.category = sanitizeCategory(updates.category);
  if (updates.condition !== undefined) patch.condition = sanitizeCondition(updates.condition);
  if (updates.quantity !== undefined) patch.quantity = clampInt(updates.quantity, 1, 10000, 1);
  if (updates.priceNzd !== undefined) patch.priceNzd = clampNum(updates.priceNzd, 0, 1000000, 0);
  if (updates.priceRangeLowNzd !== undefined)
    patch.priceRangeLowNzd = clampNum(updates.priceRangeLowNzd, 0, 1000000, 0);
  if (updates.priceRangeHighNzd !== undefined)
    patch.priceRangeHighNzd = clampNum(updates.priceRangeHighNzd, 0, 1000000, 0);
  if (updates.bestPlatform !== undefined) patch.bestPlatform = clampStr(updates.bestPlatform, 80);
  if (updates.marketNotes !== undefined) patch.marketNotes = clampStr(updates.marketNotes, 600);
  if (updates.safetyFlag !== undefined) patch.safetyFlag = clampStr(updates.safetyFlag, 300);
  if (updates.notes !== undefined) patch.notes = clampStr(updates.notes, 500);
  if (updates.status !== undefined) patch.status = sanitizeStatus(updates.status);
  if (updates.soldPriceNzd !== undefined)
    patch.soldPriceNzd = clampNum(updates.soldPriceNzd, 0, 1000000, 0);

  try {
    await updateDoc(doc(db, 'users', uid, 'stocktakeItems', itemId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteStocktakeItem(uid: string, itemId: string): Promise<void> {
  const docPath = `users/${uid}/stocktakeItems/${itemId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'stocktakeItems', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function batchUpdateStocktakeStatus(
  uid: string,
  items: StocktakeItem[],
  status: ItemStatus
): Promise<void> {
  if (items.length === 0) return;
  const cleanStatus = sanitizeStatus(status);
  const colPath = `users/${uid}/stocktakeItems`;

  try {
    const chunkSize = 400;
    for (let i = 0; i < items.length; i += chunkSize) {
      const chunk = items.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const ref = doc(db, 'users', uid, 'stocktakeItems', item.id);
        const soldPrice =
          cleanStatus === 'sold'
            ? item.soldPriceNzd > 0
              ? item.soldPriceNzd
              : clampNum(item.priceNzd * item.quantity, 0, 1000000, 0)
            : 0;
        batch.update(ref, {
          status: cleanStatus,
          soldPriceNzd: soldPrice,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, colPath);
  }
}

export async function batchDeleteStocktakeItems(
  uid: string,
  itemIds: string[]
): Promise<void> {
  if (itemIds.length === 0) return;
  const colPath = `users/${uid}/stocktakeItems`;

  try {
    const chunkSize = 400;
    for (let i = 0; i < itemIds.length; i += chunkSize) {
      const chunk = itemIds.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const itemId of chunk) {
        const ref = doc(db, 'users', uid, 'stocktakeItems', itemId);
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, colPath);
  }
}

export async function batchApplyAiReprice(
  uid: string,
  updates: Array<{
    id: string;
    priceNzd: number;
    priceRangeLowNzd: number;
    priceRangeHighNzd: number;
    bestPlatform: string;
    marketNotes: string;
    safetyFlag: string;
  }>
): Promise<void> {
  if (updates.length === 0) return;
  const colPath = `users/${uid}/stocktakeItems`;

  try {
    const chunkSize = 400;
    for (let i = 0; i < updates.length; i += chunkSize) {
      const chunk = updates.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const entry of chunk) {
        const ref = doc(db, 'users', uid, 'stocktakeItems', entry.id);
        const price = clampNum(entry.priceNzd, 0, 1000000, 0);
        const low = clampNum(entry.priceRangeLowNzd, 0, 1000000, price);
        const high = Math.max(low, clampNum(entry.priceRangeHighNzd, 0, 1000000, price));
        batch.update(ref, {
          priceNzd: price,
          priceRangeLowNzd: low,
          priceRangeHighNzd: high,
          bestPlatform: clampStr(entry.bestPlatform, 80) || 'FB Marketplace NZ',
          marketNotes: clampStr(entry.marketNotes, 600),
          safetyFlag: clampStr(entry.safetyFlag, 300),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, colPath);
  }
}

export async function loadOrCreateShedConfig(uid: string): Promise<ShedConfig> {
  const docPath = `users/${uid}/settings/shedConfig`;
  const ref = doc(db, 'users', uid, 'settings', 'shedConfig');
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data();
      return {
        ownerId: uid,
        scanCount: clampInt(d.scanCount, 0, 1000000, 0),
        linkedSpreadsheetId: clampStr(d.linkedSpreadsheetId, 128),
        linkedSpreadsheetTitle: clampStr(d.linkedSpreadsheetTitle, 200),
        linkedSheetTab: clampStr(d.linkedSheetTab, 100),
        autoPilotEnabled: typeof d.autoPilotEnabled === 'boolean' ? d.autoPilotEnabled : true,
        lastSyncedAt: clampStr(d.lastSyncedAt, 64),
      };
    }

    const initial: ShedConfig = {
      ownerId: uid,
      scanCount: 0,
      linkedSpreadsheetId: '',
      linkedSpreadsheetTitle: '',
      linkedSheetTab: 'ShedStock Ledger',
      autoPilotEnabled: true,
      lastSyncedAt: '',
    };

    await setDoc(ref, {
      ...initial,
      updatedAt: serverTimestamp(),
    });
    return initial;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

export async function updateShedConfig(
  uid: string,
  patch: Partial<Omit<ShedConfig, 'ownerId'>>
): Promise<void> {
  const docPath = `users/${uid}/settings/shedConfig`;
  const ref = doc(db, 'users', uid, 'settings', 'shedConfig');
  const cleanPatch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (patch.scanCount !== undefined) cleanPatch.scanCount = clampInt(patch.scanCount, 0, 1000000, 0);
  if (patch.autoPilotEnabled !== undefined) cleanPatch.autoPilotEnabled = Boolean(patch.autoPilotEnabled);
  if (patch.linkedSpreadsheetId !== undefined)
    cleanPatch.linkedSpreadsheetId = clampStr(patch.linkedSpreadsheetId, 128);
  if (patch.linkedSpreadsheetTitle !== undefined)
    cleanPatch.linkedSpreadsheetTitle = clampStr(patch.linkedSpreadsheetTitle, 200);
  if (patch.linkedSheetTab !== undefined)
    cleanPatch.linkedSheetTab = clampStr(patch.linkedSheetTab, 100);
  if (patch.lastSyncedAt !== undefined)
    cleanPatch.lastSyncedAt = clampStr(patch.lastSyncedAt, 64);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const initial: ShedConfig = {
        ownerId: uid,
        scanCount: patch.scanCount !== undefined ? clampInt(patch.scanCount, 0, 1000000, 0) : 0,
        linkedSpreadsheetId:
          patch.linkedSpreadsheetId !== undefined ? clampStr(patch.linkedSpreadsheetId, 128) : '',
        linkedSpreadsheetTitle:
          patch.linkedSpreadsheetTitle !== undefined
            ? clampStr(patch.linkedSpreadsheetTitle, 200)
            : '',
        linkedSheetTab:
          patch.linkedSheetTab !== undefined
            ? clampStr(patch.linkedSheetTab, 100)
            : 'ShedStock Ledger',
        autoPilotEnabled:
          patch.autoPilotEnabled !== undefined ? Boolean(patch.autoPilotEnabled) : true,
        lastSyncedAt:
          patch.lastSyncedAt !== undefined ? clampStr(patch.lastSyncedAt, 64) : '',
      };
      await setDoc(ref, {
        ...initial,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    await updateDoc(ref, cleanPatch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}
