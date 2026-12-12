export const STOCKTAKE_CATEGORIES = [
  'Power Tools',
  'Hand Tools',
  'Garden & Outdoor',
  'Automotive & Mechanical',
  'Building & Hardware',
  'Electrical & Lighting',
  'Sports & Recreation',
  'Household & Storage',
  'Scrap / Spare Parts',
  'Other',
] as const;

export type StocktakeCategory = (typeof STOCKTAKE_CATEGORIES)[number];

export const ITEM_CONDITIONS = [
  'Like New',
  'Good (Working)',
  'Fair (Used/Worn)',
  'For Parts / Untested',
] as const;

export type ItemCondition = (typeof ITEM_CONDITIONS)[number];

export type ScanMode = 'single' | 'bulk' | 'plate' | 'barcode' | 'voice' | 'manual';

export type AnalysisDepth = 'fast' | 'deep';

export type ItemStatus = 'unsold' | 'listed' | 'sold';

export interface StocktakeItem {
  id: string;
  ownerId: string;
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
  status: ItemStatus;
  soldPriceNzd: number;
  notes: string;
  createdAtMs: number;
  updatedAtMs: number;
  localPreviewUrl?: string;
}

export interface AnalyzedItem {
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
  notes: string;
}

export type WorkerStageId =
  | 'vision_extractor'
  | 'decision_gatekeeper'
  | 'nz_market_grounder'
  | 'listing_strategist'
  | 'shed_auditor';

export interface WorkerTraceStep {
  id: WorkerStageId;
  label: string;
  model: string;
  status: 'running' | 'done' | 'skipped' | 'error';
  durationMs: number;
  summary: string;
}

export interface DecisionGatekeeperAudit {
  sellableProb: number;
  safetyRiskProb: number;
  bundleOpportunityProb: number;
  recommendedChannel: string;
  channelConfidence: number;
  demandScorePct: number;
  demandTierLabel: string;
  demandConfidence: number;
  channelProbabilities: Record<string, number>;
}

export interface AnalyzeResponse {
  mode: ScanMode;
  primaryItem: AnalyzedItem;
  detectedItems: AnalyzedItem[];
  groundingSources?: Array<{ title: string; url: string }>;
  decisionAudit?: DecisionGatekeeperAudit | null;
  workerTrace?: WorkerTraceStep[];
  totalDurationMs?: number;
}

export interface AnalyzeStreamEvent {
  type: 'worker_start' | 'worker_done' | 'complete' | 'error';
  worker?: WorkerTraceStep;
  result?: AnalyzeResponse;
  error?: string;
}

export interface OptimizedListingResult {
  tradeMeTitle: string;
  tradeMeSubtitle: string;
  tradeMeCategoryPath: string;
  tradeMeCondition: 'Used' | 'New';
  startPriceNzd: number;
  reservePriceNzd: number;
  buyNowPriceNzd: number;
  auctionDuration: string;
  pickupLocationHint: string;
  shippingEstimateNzd: string;
  fbMarketplaceTitle: string;
  description: string;
  keywords: string[];
  quickSaleNzd: number;
  askPriceNzd: number;
  minAcceptNzd: number;
  negotiationTip: string;
  bestDayToList: string;
  groundingSources?: Array<{ title: string; url: string }>;
}

export interface ShedBundleSuggestion {
  title: string;
  itemIds: string[];
  itemNames: string[];
  individualSumNzd: number;
  bundlePriceNzd: number;
  upliftNzd: number;
  platform: string;
  rationale: string;
}

export interface ShedPriceAdjustment {
  itemId: string;
  itemName: string;
  currentPriceNzd: number;
  suggestedPriceNzd: number;
  reason: string;
}

export interface ShedAuditReport {
  generatedAt: string;
  quickCash7DayNzd: number;
  patientTotalNzd: number;
  summary: string;
  topQuickCashPicks: Array<{
    itemId: string;
    itemName: string;
    quickPriceNzd: number;
    channel: string;
    whyFast: string;
  }>;
  bundles: ShedBundleSuggestion[];
  pricingAdjustments: ShedPriceAdjustment[];
  safetyAlerts: string[];
  groundingSources: Array<{ title: string; url: string }>;
  workerTrace: WorkerTraceStep[];
}

export interface StrategistChatReply {
  reply: string;
  interactionId: string;
  groundingSources: Array<{ title: string; url: string }>;
  workerTrace: WorkerTraceStep[];
}

export interface ShedConfig {
  ownerId: string;
  scanCount: number;
  linkedSpreadsheetId: string;
  linkedSpreadsheetTitle: string;
  linkedSheetTab: string;
  autoPilotEnabled: boolean;
  lastSyncedAt: string;
}
