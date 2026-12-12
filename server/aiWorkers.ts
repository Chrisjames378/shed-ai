import { GoogleGenAI, Type } from '@google/genai';
import {
  ITEM_CONDITIONS,
  STOCKTAKE_CATEGORIES,
  type AnalysisDepth,
  type AnalyzedItem,
  type AnalyzeResponse,
  type DecisionGatekeeperAudit,
  type OptimizedListingResult,
  type ScanMode,
  type ShedAuditReport,
  type StocktakeItem,
  type StrategistChatReply,
  type WorkerTraceStep,
} from '../src/types/stocktake.ts';

export class AiServiceError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { statusCode?: number; status?: number; message?: string; code?: string };
  if (e.statusCode === 429 || e.status === 429 || e.code === 'too_many_requests') return true;
  const msg = String(e.message || '').toLowerCase();
  return msg.includes('429') || msg.includes('quota') || msg.includes('too_many_requests');
}

function wrapAiError(err: unknown, fallbackMsg: string): AiServiceError {
  if (err instanceof AiServiceError) return err;
  if (isRateLimitError(err)) {
    return new AiServiceError(
      'AI worker quota limit reached. Wait 15–30 seconds and try again.',
      429
    );
  }
  const msg = err instanceof Error ? err.message : fallbackMsg;
  return new AiServiceError(msg || fallbackMsg, 500);
}

async function withRateLimitRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isRateLimitError(err)) {
      await new Promise((r) => setTimeout(r, 2500));
      try {
        return await fn();
      } catch (retryErr) {
        throw wrapAiError(retryErr, 'AI rate limit exceeded.');
      }
    }
    throw wrapAiError(err, 'AI worker request failed.');
  }
}

function requireApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AiServiceError('GEMINI_API_KEY is not configured in the server environment.', 500);
  }
  return apiKey;
}

function getInteractionsClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: requireApiKey(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getDecisionsClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: requireApiKey(),
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function clampCategory(cat: unknown): AnalyzedItem['category'] {
  if (typeof cat === 'string' && (STOCKTAKE_CATEGORIES as readonly string[]).includes(cat)) {
    return cat as AnalyzedItem['category'];
  }
  return 'Other';
}

function clampCondition(cond: unknown): AnalyzedItem['condition'] {
  if (typeof cond === 'string' && (ITEM_CONDITIONS as readonly string[]).includes(cond)) {
    return cond as AnalyzedItem['condition'];
  }
  return 'Good (Working)';
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen);
}

function clampNumber(val: unknown, min: number, max: number, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function normalizeAnalyzedItem(raw: Record<string, unknown>): AnalyzedItem {
  const low = clampNumber(raw.priceRangeLowNzd, 0, 1000000, 0);
  const high = Math.max(low, clampNumber(raw.priceRangeHighNzd, 0, 1000000, low));
  const price = clampNumber(raw.priceNzd, 0, 1000000, Math.round((low + high) / 2));

  return {
    name: clampString(raw.name, 200, 'Unidentified Shed Item') || 'Unidentified Shed Item',
    category: clampCategory(raw.category),
    condition: clampCondition(raw.condition),
    quantity: clampNumber(raw.quantity, 1, 10000, 1),
    priceNzd: price,
    priceRangeLowNzd: low || price,
    priceRangeHighNzd: high || price,
    bestPlatform: clampString(raw.bestPlatform, 80, 'FB Marketplace NZ') || 'FB Marketplace NZ',
    marketNotes:
      clampString(raw.marketNotes, 600, 'Estimated New Zealand second-hand resale value.') ||
      'Estimated New Zealand second-hand resale value.',
    safetyFlag: clampString(raw.safetyFlag, 300, ''),
    notes: clampString(raw.notes, 500, ''),
  };
}

interface AnnotationLike {
  url?: string;
  title?: string;
  source?: string;
}

interface InteractionLike {
  id?: string;
  output_text?: string | null;
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: string;
      annotations?: AnnotationLike[];
    }>;
    result?: Array<{ title?: string; url?: string }> | string;
    queries?: string[];
  }>;
}

function extractTextFromInteraction(interaction: InteractionLike): string {
  if (Array.isArray(interaction.steps) && interaction.steps.length > 0) {
    let combined = '';
    for (const step of interaction.steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const part of step.content) {
          if (part.type === 'text' && typeof part.text === 'string') {
            combined += part.text;
          }
        }
      }
    }
    if (combined.trim()) {
      return combined.trim();
    }
  }
  return (interaction.output_text ?? '').trim();
}

function extractGroundingSources(interaction: InteractionLike): Array<{ title: string; url: string }> {
  const sources: Array<{ title: string; url: string }> = [];
  const seen = new Set<string>();
  if (!Array.isArray(interaction.steps)) return sources;

  const pushUrl = (url: unknown, title: unknown) => {
    if (typeof url !== 'string' || !url.startsWith('http') || seen.has(url)) return;
    seen.add(url);
    sources.push({
      title: typeof title === 'string' && title.trim() ? title.trim() : url,
      url,
    });
  };

  for (const step of interaction.steps) {
    if (
      (step.type === 'google_search_result' || step.type === 'url_context_result') &&
      Array.isArray(step.result)
    ) {
      for (const item of step.result) {
        if (item && typeof item === 'object') {
          pushUrl(item.url, item.title);
        }
      }
    }
    if (Array.isArray(step.content)) {
      for (const part of step.content) {
        if (Array.isArray(part.annotations)) {
          for (const ann of part.annotations) {
            if (ann && typeof ann === 'object') {
              pushUrl(ann.url, ann.title || ann.source);
            }
          }
        }
      }
    }
  }
  return sources.slice(0, 6);
}

function parseJsonFromText(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const match =
      trimmed.match(/```json\s*([\s\S]*?)\s*```/) || trimmed.match(/(\{[\s\S]*\})/);
    if (match?.[1]) {
      try {
        return JSON.parse(match[1]) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

const ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    name: {
      type: Type.STRING,
      description: 'Specific item name, brand, and model number if visible or mentioned.',
    },
    category: {
      type: Type.STRING,
      enum: [...STOCKTAKE_CATEGORIES],
    },
    condition: {
      type: Type.STRING,
      enum: [...ITEM_CONDITIONS],
    },
    quantity: {
      type: Type.INTEGER,
      description: 'Count of identical items in this entry (minimum 1).',
    },
    priceNzd: {
      type: Type.INTEGER,
      description: 'Realistic outright private sale price in New Zealand Dollars (NZD).',
    },
    priceRangeLowNzd: {
      type: Type.INTEGER,
      description: 'Quick-sale 7-day low price in NZD.',
    },
    priceRangeHighNzd: {
      type: Type.INTEGER,
      description: 'Top realistic patient second-hand price in NZD.',
    },
    bestPlatform: {
      type: Type.STRING,
      description:
        'Best NZ platform to sell, e.g. Trade Me, FB Marketplace NZ, Cash Converters, or Keep / Workshop.',
    },
    marketNotes: {
      type: Type.STRING,
      description:
        'Concise 1-2 sentence NZ resale advice referencing Trade Me/FB sold trends, RRP context, or bundle opportunity.',
    },
    safetyFlag: {
      type: Type.STRING,
      description:
        'Empty string unless there is an NZ safety/compliance issue (e.g. non-RCD electrical, gas bottle expiry, recall, damaged lithium pack, hazmat).',
    },
    notes: {
      type: Type.STRING,
      description: 'Extracted model/serial specs, voltage, dimensions, or included accessories.',
    },
  },
  required: [
    'name',
    'category',
    'condition',
    'quantity',
    'priceNzd',
    'priceRangeLowNzd',
    'priceRangeHighNzd',
    'bestPlatform',
    'marketNotes',
    'safetyFlag',
    'notes',
  ],
};

const ANALYZE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      items: ITEM_SCHEMA,
      description: 'List of identified shed items (1 item for single/plate, 1-10 items for bulk/voice).',
    },
  },
  required: ['items'],
};

const FUSED_NZ_VALUATOR_INSTRUCTION = `You are ShedStock AI (Vision, Spec-Plate & NZ Market Grounder) for New Zealand shed stocktakes.
Analyze the photo, spec plate, voice recording, or Kiwi shed description, search New Zealand second-hand & retail markets (Trade Me NZ, Facebook Marketplace NZ, Bunnings NZ, Mitre 10 NZ, Repco NZ, Supercheap Auto NZ), and output realistic New Zealand Dollar (NZD) valuations.

Rules:
- Choose category strictly from: ${STOCKTAKE_CATEGORIES.join(', ')}.
- Choose condition strictly from: ${ITEM_CONDITIONS.join(', ')}.
- Never quote brand-new RRP as used price unless sealed/Like New; good used tools in NZ typically sell at 45–65% of current Bunnings/Mitre 10 NZ retail.
- In "bulk" shelf mode OR when voice/manual notes mention multiple distinct tools/items, return separate item entries (up to 10 items).
- In "plate" mode, prioritize reading exact brand, model number, serial, voltage/wattage/amp rating into "name" and "notes".
- In "barcode" mode, decode or use the scanned UPC/EAN/QR/SKU code and packaging box label to identify the exact retail product, kit inclusions (e.g. skin vs battery kit), NZ RRP (Bunnings NZ / Mitre 10 NZ / Repco NZ), and realistic second-hand NZD resale value.
- Only populate "safetyFlag" if there is a genuine hazard or NZ compliance warning (frayed cord, expired LPG cylinder, swollen lithium pack, recalled model, hazmat); otherwise "".
- Respond strictly with valid raw JSON (no prose outside JSON): {"items": [{ "name": string, "category": string, "condition": string, "quantity": integer, "priceNzd": integer, "priceRangeLowNzd": integer, "priceRangeHighNzd": integer, "bestPlatform": string, "marketNotes": string, "safetyFlag": string, "notes": string }]}.`;

const EXTRACTOR_ONLY_INSTRUCTION = `You are Worker 1 (Vision & Spec-Plate Extractor) in Deep Hybrid Mode for New Zealand shed stocktakes.
Extract exact hardware identity, brand, model numbers, voltage/wattage/amp ratings, quantities, visible accessories, and physical condition cues.
Rules:
- Choose category strictly from: ${STOCKTAKE_CATEGORIES.join(', ')}.
- Choose condition strictly from: ${ITEM_CONDITIONS.join(', ')}.
- Respond strictly with valid JSON matching {"items": [...]}.`;

const GROUNDING_REFINER_INSTRUCTION = `You are Worker 3 (NZ Market Pricing & Grounding Specialist) in Deep Hybrid Mode.
Verify live New Zealand resale and retail pricing (Trade Me NZ, Facebook Marketplace NZ, Bunnings NZ, Mitre 10 NZ, Repco NZ) using Google Search for the extracted candidates and calibrated Decisions Gatekeeper signals.
Return ONLY valid raw JSON matching {"items": [...]}.`;

const DEMAND_RUBRIC = [
  'Niche or slow mover in New Zealand: specialized, obsolete, or low local buyer demand.',
  'Steady local NZ mover: sells within 2-4 weeks on FB Marketplace or Trade Me at fair price.',
  'High-demand Kiwi shed staple: strong buyer searches for brand/category across NZ.',
  'Fast mover / hot seller in NZ: mainstream brand (Makita, DeWalt, Milwaukee, Stihl, Masport) with immediate buyer demand.',
];

const CHANNEL_LABEL_MAP: Record<string, string> = {
  trade_me: 'Trade Me',
  fb_marketplace: 'FB Marketplace NZ',
  cash_converters: 'Cash Converters',
  keep_workshop: 'Keep / Workshop',
};

export interface AnalyzeProgressCallbacks {
  onWorkerStart?: (step: WorkerTraceStep) => void;
  onWorkerDone?: (step: WorkerTraceStep) => void;
}

/**
 * Worker 2: Calibrated Decisions Gatekeeper (gemini-decision-1 on v1beta, 0 output tokens)
 */
async function runDecisionGatekeeperWorker(params: {
  imageBase64?: string;
  mimeType?: string;
  textInput?: string;
  extractedSummary?: Record<string, unknown>;
}): Promise<{ audit: DecisionGatekeeperAudit | null; step: WorkerTraceStep }> {
  const started = Date.now();
  try {
    const decisionsAi = getDecisionsClient();
    const inputBlocks: Array<Record<string, unknown>> = [];

    const contextText = params.extractedSummary
      ? `New Zealand Shed Stocktake item assessment:\n${JSON.stringify(params.extractedSummary)}\n`
      : `New Zealand Shed Stocktake raw input assessment:\n${params.textInput || 'Inspect attached shed photo'}\n`;

    inputBlocks.push({ type: 'text', text: contextText });

    if (params.imageBase64 && params.mimeType) {
      inputBlocks.push({
        type: 'image',
        data: params.imageBase64,
        mime_type: params.mimeType,
        resolution: 'low',
      });
    }

    const result = await decisionsAi.decisions.create({
      model: 'gemini-decision-1',
      input: inputBlocks as never,
      questions: {
        is_sellable: {
          type: 'noul',
          instructions:
            'Is this item worth listing for private resale in New Zealand ($15+ NZD realistic value) rather than low-value clutter or scrap?',
          criteria: {
            true_description: 'Working or sought-after parts item buyers in NZ will pay at least $15 NZD for.',
            false_description: 'Broken low-value item, obsolete junk, or worth under $15 NZD.',
          },
        },
        has_safety_risk: {
          type: 'noul',
          instructions:
            'Does the item or photo indicate an NZ safety, electrical cord/RCD, gas cylinder expiry, recall, or damaged lithium battery hazard?',
          criteria: {
            true_description: 'Visible damage, exposed wiring, expired gas cylinder, swollen battery, or hazardous chemical.',
            false_description: 'Appears intact and normal for second-hand hardware resale.',
          },
        },
        needs_accessory_check: {
          type: 'noul',
          instructions:
            'Would resale value increase notably if paired as a bundle with a compatible battery, charger, case, or attachment?',
          criteria: {
            true_description: 'Bare cordless tool skin, body-only tool, or item that pairs strongly with shed accessories.',
            false_description: 'Standalone complete hand tool, corded item, or self-contained unit.',
          },
        },
        best_channel: {
          type: 'choice',
          instructions: 'Which New Zealand selling or retention channel maximizes net return and speed for this item?',
          criteria: {
            trade_me: 'Specialized, high-value, shippable, or enthusiast tools/parts suited to Trade Me NZ auctions or Buy Now.',
            fb_marketplace: 'Bulky tools, lawn/garden gear, ladders, or mainstream local pickup items suited to Facebook Marketplace NZ.',
            cash_converters: 'Urgent liquidation or common consumer hardware better off traded quickly.',
            keep_workshop: 'Negligible resale value or indispensable everyday shed consumable better kept.',
          },
        },
        nz_demand_tier: {
          type: 'score',
          instructions: 'Rate New Zealand second-hand buyer demand for this brand and item type.',
          criteria: DEMAND_RUBRIC,
        },
      },
    });

    const answers = result.answers;
    if (!answers) {
      return {
        audit: null,
        step: {
          id: 'decision_gatekeeper',
          label: 'Decisions Gatekeeper',
          model: 'gemini-decision-1 (v1beta)',
          status: 'error',
          durationMs: Date.now() - started,
          summary: 'Decision audit withheld by safety feedback.',
        },
      };
    }

    const sellableAns = answers.is_sellable;
    const safetyAns = answers.has_safety_risk;
    const bundleAns = answers.needs_accessory_check;
    const channelAns = answers.best_channel;
    const demandAns = answers.nz_demand_tier;

    const sellableProb = sellableAns?.type === 'noul' ? sellableAns.noul : 0.5;
    const safetyRiskProb = safetyAns?.type === 'noul' ? safetyAns.noul : 0.05;
    const bundleOpportunityProb = bundleAns?.type === 'noul' ? bundleAns.noul : 0.3;

    const rawChannelKey = channelAns?.type === 'choice' ? channelAns.choice : 'fb_marketplace';
    const recommendedChannel = CHANNEL_LABEL_MAP[rawChannelKey] || 'FB Marketplace NZ';
    const channelConfidence = channelAns?.type === 'choice' ? channelAns.confidence : 0.5;
    const channelProbabilities =
      channelAns?.type === 'choice' ? channelAns.probabilities : { [rawChannelKey]: 1 };

    const rawDemandScore = demandAns?.type === 'score' ? demandAns.score : 1.5;
    const demandScorePct = Math.round((rawDemandScore / (DEMAND_RUBRIC.length - 1)) * 100);
    const demandConfidence = demandAns?.type === 'score' ? demandAns.confidence : 0.5;
    const topDemandLevel =
      demandAns?.type === 'score'
        ? Object.entries(demandAns.probabilities).sort(([, a], [, b]) => b - a)[0]?.[0]
        : undefined;
    const tierShortLabels = ['Niche / Slow', 'Steady Local', 'High Demand', 'Fast Mover'];
    const demandTierLabel =
      topDemandLevel !== undefined && tierShortLabels[Number(topDemandLevel)]
        ? tierShortLabels[Number(topDemandLevel)]
        : tierShortLabels[Math.min(3, Math.max(0, Math.round(rawDemandScore)))];

    const audit: DecisionGatekeeperAudit = {
      sellableProb,
      safetyRiskProb,
      bundleOpportunityProb,
      recommendedChannel,
      channelConfidence,
      demandScorePct,
      demandTierLabel,
      demandConfidence,
      channelProbabilities,
    };

    return {
      audit,
      step: {
        id: 'decision_gatekeeper',
        label: 'Decisions Gatekeeper',
        model: 'gemini-decision-1 (v1beta)',
        status: 'done',
        durationMs: Date.now() - started,
        summary: `${demandTierLabel} (${demandScorePct}%) · ${recommendedChannel} (${Math.round(channelConfidence * 100)}% conf)`,
      },
    };
  } catch (err) {
    console.warn('Decisions Gatekeeper warning:', err instanceof Error ? err.message : err);
    return {
      audit: null,
      step: {
        id: 'decision_gatekeeper',
        label: 'Decisions Gatekeeper',
        model: 'gemini-decision-1 (v1beta)',
        status: 'error',
        durationMs: Date.now() - started,
        summary: isRateLimitError(err) ? 'Decision quota throttled.' : 'Decision audit skipped.',
      },
    };
  }
}

function buildInputParts(params: {
  mode: ScanMode;
  imageBase64?: string;
  mimeType?: string;
  audioBase64?: string;
  audioMimeType?: string;
  textInput?: string;
}): Array<Record<string, unknown>> {
  const { mode, imageBase64, mimeType, audioBase64, audioMimeType, textInput } = params;
  const modePromptMap: Record<ScanMode, string> = {
    single:
      'Identify the main shed item in this photo, search NZ pricing, and return realistic NZD resale values.',
    bulk:
      'Scan this shelf or workbench photo, list every distinct sellable tool or hardware item visible (up to 10 items), and estimate NZD resale values for each.',
    plate:
      'Read the specification plate, model sticker, barcode label, or rating plate in this photo. Extract exact brand, model number, specs, and NZD resale value.',
    barcode:
      'Identify this boxed tool or manufactured item from its barcode/QR code payload and/or packaging label photo. Include exact SKU/barcode, brand, model, whether sealed/new or boxed, NZ retail context, and realistic NZD resale price.',
    voice: `Parse this spoken New Zealand shed stocktake note into structured item entries (split multiple items if several are mentioned) and estimate NZD resale values: "${textInput || ''}"`,
    manual: `Identify and evaluate this shed item specification for NZ resale (split multiple items if several are listed): "${textInput || ''}"`,
  };

  const promptText =
    modePromptMap[mode] +
    (textInput && mode !== 'voice' && mode !== 'manual' ? ` Extra user note: "${textInput}".` : '');

  const parts: Array<Record<string, unknown>> = [{ type: 'text', text: promptText }];
  if (imageBase64 && mimeType) {
    parts.push({ type: 'image', data: imageBase64, mime_type: mimeType });
  }
  if (audioBase64 && audioMimeType) {
    parts.push({ type: 'audio', data: audioBase64, mime_type: audioMimeType });
  }
  return parts;
}

/**
 * Full Hybrid Multi-Worker Orchestrator (Supports Fast Parallel & Deep Verification modes)
 */
export async function runHybridShedAnalysis(
  params: {
    mode: ScanMode;
    depth?: AnalysisDepth;
    imageBase64?: string;
    mimeType?: string;
    audioBase64?: string;
    audioMimeType?: string;
    textInput?: string;
  },
  callbacks?: AnalyzeProgressCallbacks
): Promise<AnalyzeResponse> {
  const overallStart = Date.now();
  const depth: AnalysisDepth = params.depth === 'deep' ? 'deep' : 'fast';
  const ai = getInteractionsClient();
  const inputParts = buildInputParts(params);
  const trace: WorkerTraceStep[] = [];

  if (depth === 'fast') {
    // Fast Hybrid Mode: Run structured gemini-4-hydrogen IN PARALLEL with Decisions Gatekeeper (~4s, Search-quota safe)
    const w1Label =
      params.mode === 'plate'
        ? 'Spec-Plate Extractor'
        : params.mode === 'barcode'
          ? 'Barcode & QR Lookup'
          : params.mode === 'bulk'
            ? 'Shelf Bulk Extractor'
            : 'Vision & NZ Valuator';
    const thinkingLevel =
      params.mode === 'plate' || params.mode === 'bulk' || params.mode === 'barcode'
        ? 'medium'
        : 'low';

    callbacks?.onWorkerStart?.({
      id: 'vision_extractor',
      label: w1Label,
      model: `gemini-4-hydrogen (${thinkingLevel})`,
      status: 'running',
      durationMs: 0,
      summary: 'Identifying hardware & estimating NZD resale value...',
    });
    callbacks?.onWorkerStart?.({
      id: 'decision_gatekeeper',
      label: 'Decisions Gatekeeper',
      model: 'gemini-decision-1 (v1beta)',
      status: 'running',
      durationMs: 0,
      summary: 'Scoring NZ buyer demand, channel & safety risk...',
    });

    const runFusedWorker = async () => {
      const started = Date.now();
      const structured = await withRateLimitRetry(() =>
        ai.interactions.create({
          model: 'gemini-4-hydrogen',
          input: inputParts as never,
          system_instruction: FUSED_NZ_VALUATOR_INSTRUCTION,
          response_format: ANALYZE_RESPONSE_SCHEMA as never,
          generation_config: { thinking_level: thinkingLevel },
        })
      );
      const parsed = parseJsonFromText(
        extractTextFromInteraction(structured as unknown as InteractionLike)
      );

      if (!parsed || !Array.isArray(parsed.items) || parsed.items.length === 0) {
        throw new AiServiceError('Could not identify structured shed items from scan.', 422);
      }

      const items = parsed.items
        .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === 'object')
        .slice(0, 10)
        .map(normalizeAnalyzedItem);

      const step: WorkerTraceStep = {
        id: 'vision_extractor',
        label: w1Label,
        model: `gemini-4-hydrogen (${thinkingLevel})`,
        status: 'done',
        durationMs: Date.now() - started,
        summary:
          items.length > 1
            ? `Extracted ${items.length} items`
            : `${items[0].name} · $${items[0].priceNzd} NZD`,
      };
      callbacks?.onWorkerDone?.(step);
      return { items, groundingSources: [] as Array<{ title: string; url: string }>, step };
    };

    const runDecisionParallel = async () => {
      const res = await runDecisionGatekeeperWorker({
        imageBase64: params.imageBase64,
        mimeType: params.mimeType,
        textInput: params.textInput,
      });
      callbacks?.onWorkerDone?.(res.step);
      return res;
    };

    const [w1, w2] = await Promise.all([runFusedWorker(), runDecisionParallel()]);
    trace.push(w1.step, w2.step);

    const finalItems = [...w1.items];
    if (w2.audit && finalItems[0]) {
      if (w2.audit.channelConfidence >= 0.72) {
        finalItems[0] = { ...finalItems[0], bestPlatform: w2.audit.recommendedChannel };
      }
      if (w2.audit.safetyRiskProb >= 0.75 && !finalItems[0].safetyFlag) {
        finalItems[0] = {
          ...finalItems[0],
          safetyFlag: 'AI Safety Gate flagged potential hazard — inspect cord/battery/compliance before listing.',
        };
      }
    }

    return {
      mode: params.mode,
      primaryItem: finalItems[0],
      detectedItems: finalItems,
      groundingSources: w1.groundingSources,
      decisionAudit: w2.audit,
      workerTrace: trace,
      totalDurationMs: Date.now() - overallStart,
    };
  }

  // Deep Hybrid Mode: Worker 1 (high) -> Worker 2 (Decisions) -> Worker 3 (Search & Grounding Refiner)
  callbacks?.onWorkerStart?.({
    id: 'vision_extractor',
    label:
      params.mode === 'plate'
        ? 'Deep Spec Extractor'
        : params.mode === 'barcode'
          ? 'Deep Barcode & SKU Lookup'
          : 'Deep Vision Extractor',
    model: 'gemini-4-hydrogen (high)',
    status: 'running',
    durationMs: 0,
    summary: 'Running deep multimodal spec & condition extraction...',
  });

  const w1Started = Date.now();
  const w1Interaction = await withRateLimitRetry(() =>
    ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: inputParts as never,
      system_instruction: EXTRACTOR_ONLY_INSTRUCTION,
      response_format: ANALYZE_RESPONSE_SCHEMA as never,
      generation_config: { thinking_level: 'high' },
    })
  );
  const w1Parsed = parseJsonFromText(
    extractTextFromInteraction(w1Interaction as unknown as InteractionLike)
  );
  if (!w1Parsed || !Array.isArray(w1Parsed.items) || w1Parsed.items.length === 0) {
    throw new AiServiceError('Deep Vision Extractor could not identify shed items.', 422);
  }
  const w1Items = w1Parsed.items
    .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === 'object')
    .slice(0, 10)
    .map(normalizeAnalyzedItem);

  const w1Step: WorkerTraceStep = {
    id: 'vision_extractor',
    label: params.mode === 'plate' ? 'Deep Spec Extractor' : 'Deep Vision Extractor',
    model: 'gemini-4-hydrogen (high)',
    status: 'done',
    durationMs: Date.now() - w1Started,
    summary:
      w1Items.length > 1
        ? `Extracted ${w1Items.length} items`
        : `${w1Items[0].name} · ${w1Items[0].condition}`,
  };
  trace.push(w1Step);
  callbacks?.onWorkerDone?.(w1Step);

  // Worker 2: Decisions Gatekeeper enriched with Worker 1 specs
  callbacks?.onWorkerStart?.({
    id: 'decision_gatekeeper',
    label: 'Decisions Gatekeeper',
    model: 'gemini-decision-1 (v1beta)',
    status: 'running',
    durationMs: 0,
    summary: 'Calibrating NZ demand, optimal channel & safety gate...',
  });
  const w2 = await runDecisionGatekeeperWorker({
    imageBase64: params.imageBase64,
    mimeType: params.mimeType,
    textInput: params.textInput,
    extractedSummary: {
      primaryItem: w1Items[0],
      totalItemsDetected: w1Items.length,
    },
  });
  trace.push(w2.step);
  callbacks?.onWorkerDone?.(w2.step);

  // Worker 3: Deep NZ Market Grounder
  callbacks?.onWorkerStart?.({
    id: 'nz_market_grounder',
    label: 'NZ Market Grounder',
    model: 'gemini-4-hydrogen (medium + Search)',
    status: 'running',
    durationMs: 0,
    summary: 'Verifying live Trade Me NZ & Bunnings/Mitre 10 comps...',
  });

  const w3Started = Date.now();
  const groundPrompt = `Verify live New Zealand resale & retail pricing for:\n${JSON.stringify({
    extractedItems: w1Items,
    decisionSignals: w2.audit,
  })}\nReturn ONLY valid raw JSON matching {"items": [...]}.`;

  let w3Parsed: Record<string, unknown> | null = null;
  let w3Sources: Array<{ title: string; url: string }> = [];

  let searchNote = '';
  try {
    const grounded = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: groundPrompt,
      system_instruction: GROUNDING_REFINER_INSTRUCTION,
      tools: [{ type: 'google_search' }],
      generation_config: { thinking_level: 'medium' },
    });
    const like = grounded as unknown as InteractionLike;
    w3Parsed = parseJsonFromText(extractTextFromInteraction(like));
    w3Sources = extractGroundingSources(like);
  } catch (err) {
    searchNote = isRateLimitError(err) ? ' (Search quota throttled — used Worker 1 valuation)' : '';
    console.warn('Deep Worker 3 search fallback:', err instanceof Error ? err.message : err);
  }

  const finalItems =
    w3Parsed && Array.isArray(w3Parsed.items) && w3Parsed.items.length > 0
      ? w3Parsed.items
          .filter((e): e is Record<string, unknown> => Boolean(e) && typeof e === 'object')
          .slice(0, 10)
          .map(normalizeAnalyzedItem)
      : w1Items;

  if (w2.audit && w2.audit.channelConfidence >= 0.72 && finalItems[0]) {
    finalItems[0] = { ...finalItems[0], bestPlatform: w2.audit.recommendedChannel };
  }

  const w3Step: WorkerTraceStep = {
    id: 'nz_market_grounder',
    label: 'NZ Market Grounder',
    model: 'gemini-4-hydrogen (medium + Search)',
    status: searchNote ? 'skipped' : 'done',
    durationMs: Date.now() - w3Started,
    summary: searchNote
      ? `Kept Worker 1 $${finalItems[0].priceNzd} NZD${searchNote}`
      : `Grounded $${finalItems[0].priceNzd} NZD · ${w3Sources.length} NZ sources`,
  };
  trace.push(w3Step);
  callbacks?.onWorkerDone?.(w3Step);

  return {
    mode: params.mode,
    primaryItem: finalItems[0],
    detectedItems: finalItems,
    groundingSources: w3Sources,
    decisionAudit: w2.audit,
    workerTrace: trace,
    totalDurationMs: Date.now() - overallStart,
  };
}

/**
 * Worker 4: AI Listing Copy & Negotiation Strategist
 */
export async function runListingOptimizerWorker(item: {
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
}): Promise<OptimizedListingResult> {
  const ai = getInteractionsClient();

  const listingSchema = {
    type: Type.OBJECT,
    properties: {
      tradeMeTitle: {
        type: Type.STRING,
        description: 'Punchy Trade Me NZ title <= 80 chars (brand, model, voltage/spec).',
      },
      tradeMeSubtitle: {
        type: Type.STRING,
        description: 'Concise <= 50 char Trade Me subtitle highlight (inclusions/condition).',
      },
      tradeMeCategoryPath: {
        type: Type.STRING,
        description:
          'Recommended Trade Me category path, e.g. "Home & living > Tools & hardware > Power tools > Drills".',
      },
      tradeMeCondition: {
        type: Type.STRING,
        enum: ['Used', 'New'],
        description: 'Trade Me condition toggle: Used or New.',
      },
      startPriceNzd: {
        type: Type.INTEGER,
        description: 'Recommended Trade Me auction start price in NZD.',
      },
      reservePriceNzd: {
        type: Type.INTEGER,
        description: 'Recommended Trade Me reserve price in NZD.',
      },
      buyNowPriceNzd: {
        type: Type.INTEGER,
        description: 'Recommended Trade Me Buy Now price in NZD.',
      },
      auctionDuration: {
        type: Type.STRING,
        description: 'Optimal Trade Me listing duration, e.g. "7 days".',
      },
      pickupLocationHint: {
        type: Type.STRING,
        description: 'Pickup / viewing guidance for NZ buyers.',
      },
      shippingEstimateNzd: {
        type: Type.STRING,
        description: 'Realistic NZ Post courier / pickup guidance based on size & weight.',
      },
      fbMarketplaceTitle: { type: Type.STRING, description: 'Natural FB Marketplace NZ title.' },
      description: {
        type: Type.STRING,
        description:
          'Ready-to-paste Trade Me & FB NZ listing body with bulleted specs, honest condition notes, and NZ pickup/shipping info.',
      },
      keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
      quickSaleNzd: { type: Type.INTEGER },
      askPriceNzd: { type: Type.INTEGER },
      minAcceptNzd: { type: Type.INTEGER },
      negotiationTip: { type: Type.STRING },
      bestDayToList: { type: Type.STRING },
    },
    required: [
      'tradeMeTitle',
      'tradeMeSubtitle',
      'tradeMeCategoryPath',
      'tradeMeCondition',
      'startPriceNzd',
      'reservePriceNzd',
      'buyNowPriceNzd',
      'auctionDuration',
      'pickupLocationHint',
      'shippingEstimateNzd',
      'fbMarketplaceTitle',
      'description',
      'keywords',
      'quickSaleNzd',
      'askPriceNzd',
      'minAcceptNzd',
      'negotiationTip',
      'bestDayToList',
    ],
  };

  const prompt = `Create a direct, ready-to-post Trade Me New Zealand listing draft (plus Facebook Marketplace NZ copy) anchored to this item's shed valuation:
${JSON.stringify(item)}
Rules:
- Anchor Buy Now / Ask, Reserve / Walk-away floor, and Start Price to the item's NZD valuation (${item.priceNzd} NZD unit est${item.priceRangeLowNzd ? `, range $${item.priceRangeLowNzd}-$${item.priceRangeHighNzd || item.priceNzd} NZD` : ''}).
- Keep tradeMeTitle <= 80 chars and tradeMeSubtitle <= 50 chars.
- Set tradeMeCondition to "New" only if sealed/brand new, otherwise "Used".
- Return ONLY valid JSON.`;

  let parsed: Record<string, unknown> | null = null;
  let groundingSources: Array<{ title: string; url: string }> = [];

  try {
    const grounded = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: prompt,
      system_instruction:
        'You are Worker 4 (Trade Me NZ Listing Draft & Negotiation Strategist) for New Zealand shed sales. Write clear, honest Kiwi copy with accurate Trade Me category paths, Start/Reserve/Buy Now pricing, and NZ shipping guidance. Return valid raw JSON matching {"tradeMeTitle","tradeMeSubtitle","tradeMeCategoryPath","tradeMeCondition","startPriceNzd","reservePriceNzd","buyNowPriceNzd","auctionDuration","pickupLocationHint","shippingEstimateNzd","fbMarketplaceTitle","description","keywords","quickSaleNzd","askPriceNzd","minAcceptNzd","negotiationTip","bestDayToList"}.',
      tools: [{ type: 'google_search' }],
      generation_config: { thinking_level: 'low' },
    });
    const like = grounded as unknown as InteractionLike;
    parsed = parseJsonFromText(extractTextFromInteraction(like));
    groundingSources = extractGroundingSources(like);
  } catch (err) {
    console.warn('Listing Strategist search fallback:', err instanceof Error ? err.message : err);
  }

  if (!parsed || typeof parsed.tradeMeTitle !== 'string') {
    const structured = await withRateLimitRetry(() =>
      ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: prompt,
        system_instruction:
          'You are Worker 4 (Trade Me NZ Listing Draft & Negotiation Strategist) for New Zealand second-hand tool & shed sales. Return valid JSON matching the schema.',
        response_format: listingSchema as never,
        generation_config: { thinking_level: 'low' },
      })
    );
    parsed = parseJsonFromText(
      extractTextFromInteraction(structured as unknown as InteractionLike)
    );
  }

  if (!parsed) {
    throw new AiServiceError('Listing Strategist failed to generate copy.', 500);
  }

  const baseAskFallback = Math.max(10, Math.round(item.priceNzd * Math.max(1, item.quantity)));
  const ask = clampNumber(parsed.askPriceNzd, 1, 1000000, baseAskFallback);
  const quick = clampNumber(
    parsed.quickSaleNzd,
    1,
    ask,
    item.priceRangeLowNzd && item.priceRangeLowNzd > 0
      ? Math.min(ask, Math.round(item.priceRangeLowNzd * Math.max(1, item.quantity)))
      : Math.round(ask * 0.85)
  );
  const minFloor = clampNumber(parsed.minAcceptNzd, 1, ask, Math.round(ask * 0.8));

  const buyNow = clampNumber(parsed.buyNowPriceNzd, 1, 1000000, ask);
  const reserve = clampNumber(parsed.reservePriceNzd, 1, buyNow, minFloor);
  const start = clampNumber(
    parsed.startPriceNzd,
    1,
    reserve,
    Math.max(1, Math.round(reserve * 0.7))
  );

  const tmCond: 'Used' | 'New' = parsed.tradeMeCondition === 'New' ? 'New' : 'Used';

  return {
    tradeMeTitle: clampString(parsed.tradeMeTitle, 80, item.name.slice(0, 80)),
    tradeMeSubtitle: clampString(parsed.tradeMeSubtitle, 50, `${item.condition} · NZ Stocktake`),
    tradeMeCategoryPath: clampString(
      parsed.tradeMeCategoryPath,
      140,
      `Home & living > Tools & hardware > ${item.category}`
    ),
    tradeMeCondition: tmCond,
    startPriceNzd: start,
    reservePriceNzd: reserve,
    buyNowPriceNzd: buyNow,
    auctionDuration: clampString(parsed.auctionDuration, 30, '7 days'),
    pickupLocationHint: clampString(
      parsed.pickupLocationHint,
      140,
      'Local pickup preferred (cash or Ping / bank transfer on collection)'
    ),
    shippingEstimateNzd: clampString(
      parsed.shippingEstimateNzd,
      140,
      'Tracked NZ Post courier at buyer cost or free local pickup'
    ),
    fbMarketplaceTitle: clampString(parsed.fbMarketplaceTitle, 100, item.name),
    description: clampString(parsed.description, 1500, item.notes || item.name),
    keywords: Array.isArray(parsed.keywords)
      ? parsed.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 8)
      : [],
    quickSaleNzd: quick,
    askPriceNzd: ask,
    minAcceptNzd: minFloor,
    negotiationTip: clampString(
      parsed.negotiationTip,
      400,
      'Hold firm for the first 48 hours, then accept near your floor for cash pickup.'
    ),
    bestDayToList: clampString(parsed.bestDayToList, 80, 'Thursday evening or Sunday morning NZT'),
    groundingSources,
  };
}

/**
 * Worker 5A: Deep Full-Shed Audit & Bundle Discovery (gemini-decision-1 + gemini-4-hydrogen high)
 */
export async function runFullShedAuditWorker(items: StocktakeItem[]): Promise<ShedAuditReport> {
  const trace: WorkerTraceStep[] = [];
  const activeItems = items.filter((i) => i.status !== 'sold').slice(0, 80);

  if (activeItems.length === 0) {
    throw new AiServiceError('No unsold or listed items in your shed ledger to audit.', 400);
  }

  const compactInventory = activeItems.map((i) => ({
    id: i.id,
    name: i.name,
    category: i.category,
    condition: i.condition,
    qty: i.quantity,
    priceNzd: i.priceNzd,
    lowNzd: i.priceRangeLowNzd,
    highNzd: i.priceRangeHighNzd,
    platform: i.bestPlatform,
    status: i.status,
    safetyFlag: i.safetyFlag,
    notes: i.notes.slice(0, 120),
  }));

  const dStart = Date.now();
  let liquidationOutlook = 'Balanced shed stock';
  try {
    const decisionsAi = getDecisionsClient();
    const decRes = await decisionsAi.decisions.create({
      model: 'gemini-decision-1',
      input: JSON.stringify({
        itemCount: compactInventory.length,
        sampleCategories: [...new Set(compactInventory.map((i) => i.category))],
        items: compactInventory.slice(0, 35),
      }),
      questions: {
        has_strong_bundle_synergy: {
          type: 'noul',
          instructions:
            'Do these shed items contain complementary tools/batteries/accessories that can be bundled for higher NZD total value?',
        },
        liquidation_speed: {
          type: 'score',
          instructions: 'How quickly will this overall shed inventory sell in New Zealand private markets?',
          criteria: [
            'Slow niche clearance (mostly low-demand parts/clutter)',
            'Moderate 3-6 week turnover',
            'Strong weekend cash potential across mainstream brands',
          ],
        },
      },
    });

    const bundleSig = decRes.answers?.has_strong_bundle_synergy;
    const speedSig = decRes.answers?.liquidation_speed;
    const bundlePct = bundleSig?.type === 'noul' ? Math.round(bundleSig.noul * 100) : 50;
    const speedScore = speedSig?.type === 'score' ? speedSig.score : 1;
    liquidationOutlook = `Bundle synergy ${bundlePct}% · Turnover index ${(speedScore + 1).toFixed(1)}/3`;
    trace.push({
      id: 'decision_gatekeeper',
      label: 'Portfolio Triage Gate',
      model: 'gemini-decision-1 (v1beta)',
      status: 'done',
      durationMs: Date.now() - dStart,
      summary: liquidationOutlook,
    });
  } catch (err) {
    trace.push({
      id: 'decision_gatekeeper',
      label: 'Portfolio Triage Gate',
      model: 'gemini-decision-1 (v1beta)',
      status: 'error',
      durationMs: Date.now() - dStart,
      summary: err instanceof Error ? err.message : 'Portfolio gate skipped.',
    });
  }

  const sStart = Date.now();
  const ai = getInteractionsClient();

  const auditSchema = {
    type: Type.OBJECT,
    properties: {
      quickCash7DayNzd: { type: Type.INTEGER },
      patientTotalNzd: { type: Type.INTEGER },
      summary: { type: Type.STRING },
      topQuickCashPicks: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            itemId: { type: Type.STRING },
            itemName: { type: Type.STRING },
            quickPriceNzd: { type: Type.INTEGER },
            channel: { type: Type.STRING },
            whyFast: { type: Type.STRING },
          },
          required: ['itemId', 'itemName', 'quickPriceNzd', 'channel', 'whyFast'],
        },
      },
      bundles: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            itemIds: { type: Type.ARRAY, items: { type: Type.STRING } },
            itemNames: { type: Type.ARRAY, items: { type: Type.STRING } },
            individualSumNzd: { type: Type.INTEGER },
            bundlePriceNzd: { type: Type.INTEGER },
            upliftNzd: { type: Type.INTEGER },
            platform: { type: Type.STRING },
            rationale: { type: Type.STRING },
          },
          required: [
            'title',
            'itemIds',
            'itemNames',
            'individualSumNzd',
            'bundlePriceNzd',
            'upliftNzd',
            'platform',
            'rationale',
          ],
        },
      },
      pricingAdjustments: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            itemId: { type: Type.STRING },
            itemName: { type: Type.STRING },
            currentPriceNzd: { type: Type.INTEGER },
            suggestedPriceNzd: { type: Type.INTEGER },
            reason: { type: Type.STRING },
          },
          required: ['itemId', 'itemName', 'currentPriceNzd', 'suggestedPriceNzd', 'reason'],
        },
      },
      safetyAlerts: { type: Type.ARRAY, items: { type: Type.STRING } },
    },
    required: [
      'quickCash7DayNzd',
      'patientTotalNzd',
      'summary',
      'topQuickCashPicks',
      'bundles',
      'pricingAdjustments',
      'safetyAlerts',
    ],
  };

  const prompt = `Analyze this live New Zealand shed inventory (${activeItems.length} unsold/listed items) and build an actionable liquidation, bundling, and pricing strategy.
Portfolio triage signal: ${liquidationOutlook}

Inventory JSON:
${JSON.stringify(compactInventory)}

Instructions:
- Identify up to 3 realistic cross-item BUNDLES using actual item IDs from the inventory (only group items that genuinely belong together for NZ buyers, e.g. matching battery system, workshop kit, or yard combo).
- Identify up to 4 Top Quick-Cash Weekend Picks (fast movers in NZ).
- Suggest up to 4 specific pricing adjustments where currentPriceNzd looks over/under NZ market value.
- Surface any genuine safety/compliance alerts.
- Use exact itemId values from Inventory JSON. Return ONLY valid JSON.`;

  const structured = await withRateLimitRetry(() =>
    ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: prompt,
      system_instruction:
        'You are Worker 5 (Shed Bundle & Liquidation Strategist) for New Zealand shed sellers. Output ONLY valid JSON matching the schema.',
      response_format: auditSchema as never,
      generation_config: {
        thinking_level: 'high',
      },
    })
  );

  const parsed = parseJsonFromText(
    extractTextFromInteraction(structured as unknown as InteractionLike)
  );
  if (!parsed) {
    throw new AiServiceError('Shed Strategist could not complete inventory audit.', 500);
  }

  const validIdSet = new Set(activeItems.map((i) => i.id));
  const rawTotal = activeItems.reduce((sum, i) => sum + i.priceNzd * i.quantity, 0);

  trace.push({
    id: 'shed_auditor',
    label: 'Shed Bundle & Strategy Agent',
    model: 'gemini-4-hydrogen (high)',
    status: 'done',
    durationMs: Date.now() - sStart,
    summary: `Audited ${activeItems.length} items · Found ${Array.isArray(parsed.bundles) ? parsed.bundles.length : 0} bundles`,
  });

  const topPicks = Array.isArray(parsed.topQuickCashPicks)
    ? parsed.topQuickCashPicks
        .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object')
        .slice(0, 4)
        .map((p) => ({
          itemId: clampString(p.itemId, 128),
          itemName: clampString(p.itemName, 200),
          quickPriceNzd: clampNumber(p.quickPriceNzd, 0, 1000000, 0),
          channel: clampString(p.channel, 60, 'FB Marketplace NZ'),
          whyFast: clampString(p.whyFast, 250),
        }))
    : [];

  const bundles = Array.isArray(parsed.bundles)
    ? parsed.bundles
        .filter((b): b is Record<string, unknown> => Boolean(b) && typeof b === 'object')
        .slice(0, 4)
        .map((b) => {
          const itemIds = Array.isArray(b.itemIds)
            ? b.itemIds.map((id) => String(id)).filter((id) => validIdSet.has(id))
            : [];
          const itemNames = Array.isArray(b.itemNames)
            ? b.itemNames.map((n) => clampString(n, 160)).filter(Boolean)
            : [];
          const indSum = clampNumber(b.individualSumNzd, 0, 1000000, 0);
          const bundlePrice = clampNumber(b.bundlePriceNzd, 0, 1000000, indSum);
          return {
            title: clampString(b.title, 160, 'Workshop Combo Bundle'),
            itemIds,
            itemNames,
            individualSumNzd: indSum,
            bundlePriceNzd: bundlePrice,
            upliftNzd: clampNumber(b.upliftNzd, -100000, 100000, bundlePrice - indSum),
            platform: clampString(b.platform, 80, 'Trade Me'),
            rationale: clampString(b.rationale, 350),
          };
        })
    : [];

  const pricingAdjustments = Array.isArray(parsed.pricingAdjustments)
    ? parsed.pricingAdjustments
        .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object')
        .filter((a) => validIdSet.has(String(a.itemId || '')))
        .slice(0, 5)
        .map((a) => ({
          itemId: String(a.itemId),
          itemName: clampString(a.itemName, 200),
          currentPriceNzd: clampNumber(a.currentPriceNzd, 0, 1000000, 0),
          suggestedPriceNzd: clampNumber(a.suggestedPriceNzd, 0, 1000000, 0),
          reason: clampString(a.reason, 300),
        }))
    : [];

  const safetyAlerts = Array.isArray(parsed.safetyAlerts)
    ? parsed.safetyAlerts.map((s) => clampString(s, 260)).filter(Boolean).slice(0, 5)
    : [];

  return {
    generatedAt: new Date().toISOString(),
    quickCash7DayNzd: clampNumber(parsed.quickCash7DayNzd, 0, 10000000, Math.round(rawTotal * 0.72)),
    patientTotalNzd: clampNumber(parsed.patientTotalNzd, 0, 10000000, Math.round(rawTotal)),
    summary: clampString(parsed.summary, 600, 'Full shed inventory audit complete.'),
    topQuickCashPicks: topPicks,
    bundles,
    pricingAdjustments,
    safetyAlerts,
    groundingSources: [],
    workerTrace: trace,
  };
}

/**
 * Worker 5B: Stateful Multi-Turn Shed Strategist Chat (previous_interaction_id + Google Search)
 */
export async function runShedStrategistChatWorker(params: {
  question: string;
  items: StocktakeItem[];
  previousInteractionId?: string;
}): Promise<StrategistChatReply> {
  const started = Date.now();
  const ai = getInteractionsClient();

  const inventorySummary = params.items.slice(0, 80).map((i) => ({
    name: i.name,
    category: i.category,
    condition: i.condition,
    qty: i.quantity,
    priceNzd: i.priceNzd,
    status: i.status,
    soldPriceNzd: i.soldPriceNzd,
    platform: i.bestPlatform,
    notes: i.notes.slice(0, 100),
  }));

  const userInput = `Live New Zealand Shed Stocktake (${inventorySummary.length} items):\n${JSON.stringify(
    inventorySummary
  )}\n\nUser question: ${params.question}`;

  let like: InteractionLike | null = null;
  let usedSearch = true;
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: userInput,
      previous_interaction_id: params.previousInteractionId || undefined,
      system_instruction:
        'You are ShedStock Strategist, an expert New Zealand shed liquidation, bundling, and resale advisor. Answer concisely using real NZD numbers from the user inventory and live Google Search comps when helpful. Keep formatting crisp with clear bullet points and zero fluff.',
      tools: [{ type: 'google_search' }],
      generation_config: {
        thinking_level: 'medium',
      },
    });
    like = interaction as unknown as InteractionLike;
  } catch (err) {
    usedSearch = false;
    console.warn('Strategist chat search fallback:', err instanceof Error ? err.message : err);
    const interaction = await withRateLimitRetry(() =>
      ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: userInput,
        previous_interaction_id: params.previousInteractionId || undefined,
        system_instruction:
          'You are ShedStock Strategist, an expert New Zealand shed liquidation, bundling, and resale advisor. Answer concisely using real NZD numbers from the user inventory. Keep formatting crisp with clear bullet points and zero fluff.',
        generation_config: {
          thinking_level: 'medium',
        },
      })
    );
    like = interaction as unknown as InteractionLike;
  }

  const reply = extractTextFromInteraction(like);
  const groundingSources = extractGroundingSources(like);

  return {
    reply: reply || 'No strategic response generated.',
    interactionId: like.id || '',
    groundingSources,
    workerTrace: [
      {
        id: 'shed_auditor',
        label: 'Shed Strategist Agent',
        model: usedSearch ? 'gemini-4-hydrogen (medium + Search)' : 'gemini-4-hydrogen (medium)',
        status: 'done',
        durationMs: Date.now() - started,
        summary: usedSearch
          ? `Analyzed ${inventorySummary.length} items · ${groundingSources.length} NZ sources`
          : `Analyzed ${inventorySummary.length} items`,
      },
    ],
  };
}

/**
 * Batch Hybrid Reprice Worker (rate-limit-safe sequential pacing in fast mode)
 */
export async function runBatchRepriceWorker(
  items: Array<{
    id: string;
    name: string;
    category: string;
    condition: string;
    notes: string;
  }>
): Promise<Array<{ id: string; valuation: AnalyzedItem }>> {
  const results: Array<{ id: string; valuation: AnalyzedItem }> = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const res = await runHybridShedAnalysis({
      mode: 'manual',
      depth: 'fast',
      textInput: [
        `Item: ${item.name}`,
        `Category: ${item.category}`,
        `Condition: ${item.condition}`,
        item.notes ? `Specs/Notes: ${item.notes}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
    });
    results.push({ id: item.id, valuation: res.primaryItem });

    if (i < items.length - 1) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  return results;
}
