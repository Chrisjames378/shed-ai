import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AiServiceError,
  runBatchRepriceWorker,
  runFullShedAuditWorker,
  runHybridShedAnalysis,
  runListingOptimizerWorker,
  runShedStrategistChatWorker,
} from './server/aiWorkers.ts';
import type {
  AnalysisDepth,
  AnalyzeStreamEvent,
  ScanMode,
  StocktakeItem,
} from './src/types/stocktake.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function validateScanMode(mode: unknown): ScanMode {
  const validModes: ScanMode[] = ['single', 'bulk', 'plate', 'barcode', 'voice', 'manual'];
  return typeof mode === 'string' && validModes.includes(mode as ScanMode)
    ? (mode as ScanMode)
    : 'single';
}

function validateDepth(depth: unknown): AnalysisDepth {
  return depth === 'deep' ? 'deep' : 'fast';
}

function sendSseEvent(res: Response, event: AnalyzeStreamEvent) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

function handleRouteError(res: Response, error: unknown, fallback: string, routeName: string) {
  console.error(`${routeName} error:`, error);
  if (error instanceof AiServiceError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const message = error instanceof Error ? error.message : fallback;
  res.status(500).json({ error: message || fallback });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
      workers: [
        'vision_extractor',
        'decision_gatekeeper',
        'nz_market_grounder',
        'listing_strategist',
        'shed_auditor',
      ],
    });
  });

  app.post('/api/analyze-shed-item', async (req: Request, res: Response) => {
    try {
      const {
        mode = 'single',
        depth = 'fast',
        imageBase64,
        mimeType,
        audioBase64,
        audioMimeType,
        textInput,
      } = req.body ?? {};
      const scanMode = validateScanMode(mode);
      const analysisDepth = validateDepth(depth);

      if (
        !imageBase64 &&
        !audioBase64 &&
        (!textInput || typeof textInput !== 'string' || !textInput.trim())
      ) {
        res
          .status(400)
          .json({ error: 'Provide a photo, voice recording, or item description to analyze.' });
        return;
      }

      const result = await runHybridShedAnalysis({
        mode: scanMode,
        depth: analysisDepth,
        imageBase64: typeof imageBase64 === 'string' ? imageBase64 : undefined,
        mimeType: typeof mimeType === 'string' ? mimeType : 'image/jpeg',
        audioBase64: typeof audioBase64 === 'string' ? audioBase64 : undefined,
        audioMimeType: typeof audioMimeType === 'string' ? audioMimeType : 'audio/webm',
        textInput: typeof textInput === 'string' ? textInput.trim().slice(0, 1000) : undefined,
      });

      res.json(result);
    } catch (error) {
      handleRouteError(res, error, 'Failed to analyze shed item.', '/api/analyze-shed-item');
    }
  });

  app.post('/api/analyze-shed-item-stream', async (req: Request, res: Response) => {
    const {
      mode = 'single',
      depth = 'fast',
      imageBase64,
      mimeType,
      audioBase64,
      audioMimeType,
      textInput,
    } = req.body ?? {};
    const scanMode = validateScanMode(mode);
    const analysisDepth = validateDepth(depth);

    if (
      !imageBase64 &&
      !audioBase64 &&
      (!textInput || typeof textInput !== 'string' || !textInput.trim())
    ) {
      res
        .status(400)
        .json({ error: 'Provide a photo, voice recording, or item description to analyze.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    try {
      const result = await runHybridShedAnalysis(
        {
          mode: scanMode,
          depth: analysisDepth,
          imageBase64: typeof imageBase64 === 'string' ? imageBase64 : undefined,
          mimeType: typeof mimeType === 'string' ? mimeType : 'image/jpeg',
          audioBase64: typeof audioBase64 === 'string' ? audioBase64 : undefined,
          audioMimeType: typeof audioMimeType === 'string' ? audioMimeType : 'audio/webm',
          textInput: typeof textInput === 'string' ? textInput.trim().slice(0, 1000) : undefined,
        },
        {
          onWorkerStart: (worker) => sendSseEvent(res, { type: 'worker_start', worker }),
          onWorkerDone: (worker) => sendSseEvent(res, { type: 'worker_done', worker }),
        }
      );

      sendSseEvent(res, { type: 'complete', result });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to analyze shed item.';
      console.error('/api/analyze-shed-item-stream error:', error);
      sendSseEvent(res, { type: 'error', error: message });
    } finally {
      res.end();
    }
  });

  app.post('/api/reprice-item', async (req: Request, res: Response) => {
    try {
      const { name, category, condition, notes, depth = 'fast' } = req.body ?? {};
      if (!name || typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'Item name is required to check NZ pricing.' });
        return;
      }

      const summary = [
        `Item: ${name.trim().slice(0, 200)}`,
        category ? `Category: ${String(category).slice(0, 80)}` : '',
        condition ? `Condition: ${String(condition).slice(0, 80)}` : '',
        notes ? `Details: ${String(notes).slice(0, 400)}` : '',
      ]
        .filter(Boolean)
        .join(' | ');

      const result = await runHybridShedAnalysis({
        mode: 'manual',
        depth: validateDepth(depth),
        textInput: summary,
      });

      res.json({
        ...result.primaryItem,
        decisionAudit: result.decisionAudit ?? null,
        workerTrace: result.workerTrace ?? [],
        groundingSources: result.groundingSources ?? [],
      });
    } catch (error) {
      handleRouteError(res, error, 'Failed to fetch NZ resale valuation.', '/api/reprice-item');
    }
  });

  app.post('/api/ai/optimize-listing', async (req: Request, res: Response) => {
    try {
      const {
        name,
        category,
        condition,
        quantity,
        priceNzd,
        priceRangeLowNzd,
        priceRangeHighNzd,
        safetyFlag,
        notes,
        bestPlatform,
      } = req.body ?? {};
      if (!name || typeof name !== 'string' || !name.trim()) {
        res.status(400).json({ error: 'Item name is required to build an NZ listing.' });
        return;
      }

      const optimized = await runListingOptimizerWorker({
        name: name.trim().slice(0, 200),
        category: String(category || 'Other').slice(0, 80),
        condition: String(condition || 'Good (Working)').slice(0, 80),
        quantity: Math.max(1, Number(quantity) || 1),
        priceNzd: Math.max(0, Number(priceNzd) || 0),
        priceRangeLowNzd:
          priceRangeLowNzd !== undefined ? Math.max(0, Number(priceRangeLowNzd) || 0) : undefined,
        priceRangeHighNzd:
          priceRangeHighNzd !== undefined ? Math.max(0, Number(priceRangeHighNzd) || 0) : undefined,
        safetyFlag: typeof safetyFlag === 'string' ? safetyFlag.slice(0, 300) : '',
        notes: typeof notes === 'string' ? notes.slice(0, 500) : '',
        bestPlatform: typeof bestPlatform === 'string' ? bestPlatform.slice(0, 80) : '',
      });

      res.json(optimized);
    } catch (error) {
      handleRouteError(res, error, 'Failed to generate optimized NZ listing.', '/api/ai/optimize-listing');
    }
  });

  app.post('/api/ai/shed-audit', async (req: Request, res: Response) => {
    try {
      const { items } = req.body ?? {};
      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'Your shed ledger needs at least 1 item to run an audit.' });
        return;
      }

      const report = await runFullShedAuditWorker(items as StocktakeItem[]);
      res.json(report);
    } catch (error) {
      handleRouteError(
        res,
        error,
        'Failed to run Shed Bundle & Strategy Audit.',
        '/api/ai/shed-audit'
      );
    }
  });

  app.post('/api/ai/shed-strategist', async (req: Request, res: Response) => {
    try {
      const { question, items, previousInteractionId } = req.body ?? {};
      if (!question || typeof question !== 'string' || !question.trim()) {
        res.status(400).json({ error: 'Enter a question for the Shed Strategist Agent.' });
        return;
      }

      const reply = await runShedStrategistChatWorker({
        question: question.trim().slice(0, 1200),
        items: Array.isArray(items) ? (items as StocktakeItem[]) : [],
        previousInteractionId:
          typeof previousInteractionId === 'string' ? previousInteractionId : undefined,
      });

      res.json(reply);
    } catch (error) {
      handleRouteError(
        res,
        error,
        'Shed Strategist Agent could not respond.',
        '/api/ai/shed-strategist'
      );
    }
  });

  app.post('/api/ai/batch-reprice', async (req: Request, res: Response) => {
    try {
      const { items } = req.body ?? {};
      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'Select at least 1 item to batch reprice.' });
        return;
      }
      if (items.length > 15) {
        res.status(400).json({ error: 'Batch AI Reprice supports up to 15 items per run.' });
        return;
      }

      const cleanItems = items
        .filter((i): i is Record<string, unknown> => Boolean(i) && typeof i === 'object')
        .map((i) => ({
          id: String(i.id || ''),
          name: String(i.name || '').slice(0, 200),
          category: String(i.category || 'Other').slice(0, 80),
          condition: String(i.condition || 'Good (Working)').slice(0, 80),
          notes: String(i.notes || '').slice(0, 400),
        }))
        .filter((i) => i.id && i.name);

      if (cleanItems.length === 0) {
        res.status(400).json({ error: 'No valid items provided for batch reprice.' });
        return;
      }

      const updates = await runBatchRepriceWorker(cleanItems);
      res.json({ updates });
    } catch (error) {
      handleRouteError(
        res,
        error,
        'Failed to batch reprice selected items.',
        '/api/ai/batch-reprice'
      );
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ShedStock AI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
