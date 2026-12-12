import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bolt,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Cpu,
  ExternalLink,
  Flashlight,
  Gavel,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mic,
  MicOff,
  QrCode,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Search,
  Send,
  Sparkles,
  StopCircle,
  Undo2,
  Video,
  ZoomIn,
} from 'lucide-react';
import {
  decodeBarcodeFromDataUrl,
  scanVideoFrameForBarcode,
  type DetectedBarcodeResult,
} from '../lib/barcodeScanner';
import { buildNzListingText } from '../lib/listingFormat';
import {
  ITEM_CONDITIONS,
  STOCKTAKE_CATEGORIES,
  type AnalysisDepth,
  type AnalyzedItem,
  type AnalyzeResponse,
  type AnalyzeStreamEvent,
  type DecisionGatekeeperAudit,
  type ItemCondition,
  type ItemStatus,
  type ScanMode,
  type StocktakeCategory,
  type StocktakeItem,
  type WorkerTraceStep,
} from '../types/stocktake';
import type { ListingOptimizerTarget } from './ListingOptimizerModal';

interface ScannerPanelProps {
  isSignedIn: boolean;
  autoPilotEnabled: boolean;
  onToggleAutoPilot: (next: boolean) => void;
  existingItems?: StocktakeItem[];
  editingItem: StocktakeItem | null;
  onCancelEdit: () => void;
  onSaveItem: (
    item: Omit<
      StocktakeItem,
      'id' | 'ownerId' | 'createdAtMs' | 'updatedAtMs' | 'localPreviewUrl'
    >,
    existingId?: string
  ) => Promise<string | void>;
  onBatchSaveItems: (items: AnalyzedItem[], scanMode: ScanMode) => Promise<void>;
  onUndoAutoSave?: (itemId: string) => Promise<void>;
  onIncrementScanCount: () => Promise<void>;
  onRequestSignIn: () => Promise<void>;
  onOpenListingOptimizer: (target: ListingOptimizerTarget) => void;
  onNotify: (msg: string, tone?: 'success' | 'info' | 'error') => void;
}

interface SpeechRecognitionEventLike {
  results: {
    [index: number]: {
      [index: number]: { transcript: string };
      isFinal: boolean;
    };
    length: number;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const DEFAULT_FORM = {
  name: '',
  category: 'Power Tools' as StocktakeCategory,
  condition: 'Good (Working)' as ItemCondition,
  quantity: 1,
  priceNzd: 0,
  priceRangeLowNzd: 0,
  priceRangeHighNzd: 0,
  bestPlatform: 'FB Marketplace NZ',
  marketNotes: '',
  safetyFlag: '',
  scanMode: 'single' as ScanMode,
  status: 'unsold' as StocktakeItem['status'],
  soldPriceNzd: 0,
  notes: '',
};

async function compressImageToBase64(
  source: HTMLVideoElement | File
): Promise<{ base64: string; mimeType: string; previewUrl: string }> {
  const maxDim = 1400;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  if (source instanceof HTMLVideoElement) {
    const vw = source.videoWidth || 1280;
    const vh = source.videoHeight || 720;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  } else {
    const imgUrl = URL.createObjectURL(source);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to load selected image file.'));
        el.src = imgUrl;
      });
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const base64 = dataUrl.split(',')[1] || '';
  return { base64, mimeType: 'image/jpeg', previewUrl: dataUrl };
}

const ECOSYSTEM_BRANDS = [
  'Makita',
  'DeWalt',
  'Milwaukee',
  'Ryobi',
  'Bosch',
  'Stihl',
  'AEG',
  'HiKOKI',
  'Hitachi',
  'Ozito',
  'Husqvarna',
  'Masport',
  'Echo',
  'Sidchrome',
  'Snap-on',
  'Karcher',
];

export const ScannerPanel: React.FC<ScannerPanelProps> = ({
  isSignedIn,
  autoPilotEnabled,
  onToggleAutoPilot,
  existingItems = [],
  editingItem,
  onCancelEdit,
  onSaveItem,
  onBatchSaveItems,
  onUndoAutoSave,
  onIncrementScanCount,
  onRequestSignIn,
  onOpenListingOptimizer,
  onNotify,
}) => {
  const [scanMode, setScanMode] = useState<'single' | 'bulk' | 'plate' | 'barcode'>('single');
  const [analysisDepth, setAnalysisDepth] = useState<AnalysisDepth>('fast');
  const [cameraActive, setCameraActive] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);

  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [analyzing, setAnalyzing] = useState(false);
  const [repricing, setRepricing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorBanner, setErrorBanner] = useState<string>('');
  const [showMoreFields, setShowMoreFields] = useState(false);
  const [lastAutoSaved, setLastAutoSaved] = useState<{ id: string; name: string; priceNzd: number } | null>(null);

  const [form, setForm] = useState(DEFAULT_FORM);
  const [detectedItems, setDetectedItems] = useState<AnalyzedItem[]>([]);
  const [groundingSources, setGroundingSources] = useState<Array<{ title: string; url: string }>>([]);
  const [workerTrace, setWorkerTrace] = useState<WorkerTraceStep[]>([]);
  const [decisionAudit, setDecisionAudit] = useState<DecisionGatekeeperAudit | null>(null);

  // Voice & Quick Text Dictation
  const [isListening, setIsListening] = useState(false);
  const [showQuickNote, setShowQuickNote] = useState(false);
  const [quickNoteText, setQuickNoteText] = useState('');

  // Barcode & QR Scanner State
  const [detectedBarcode, setDetectedBarcode] = useState<DetectedBarcodeResult | null>(null);
  const [barcodeAutoLookup, setBarcodeAutoLookup] = useState(true);
  const [manualBarcodeText, setManualBarcodeText] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeCameraRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const barcodeBusyRef = useRef(false);
  const lastAutoScannedCodeRef = useRef('');

  const shedMatchInfo = useMemo(() => {
    const targetName = form.name.trim().toLowerCase();
    if (!targetName || existingItems.length === 0) return null;
    const matchedBrand = ECOSYSTEM_BRANDS.find((b) => targetName.includes(b.toLowerCase()));
    if (!matchedBrand) return null;
    const brandMatches = existingItems.filter(
      (i) =>
        i.id !== editingItem?.id &&
        i.status !== 'sold' &&
        i.name.toLowerCase().includes(matchedBrand.toLowerCase())
    );
    if (brandMatches.length === 0) return null;
    return {
      brand: matchedBrand,
      count: brandMatches.length,
      sampleName: brandMatches[0].name,
    };
  }, [form.name, existingItems, editingItem?.id]);

  useEffect(() => {
    if (editingItem) {
      setForm({
        name: editingItem.name,
        category: editingItem.category,
        condition: editingItem.condition,
        quantity: editingItem.quantity,
        priceNzd: editingItem.priceNzd,
        priceRangeLowNzd: editingItem.priceRangeLowNzd,
        priceRangeHighNzd: editingItem.priceRangeHighNzd,
        bestPlatform: editingItem.bestPlatform,
        marketNotes: editingItem.marketNotes,
        safetyFlag: editingItem.safetyFlag,
        scanMode: editingItem.scanMode,
        status: editingItem.status,
        soldPriceNzd: editingItem.soldPriceNzd,
        notes: editingItem.notes,
      });
      setShowMoreFields(true);
      setDetectedItems([]);
      setGroundingSources([]);
      setWorkerTrace([]);
      setDecisionAudit(null);
      setErrorBanner('');
    }
  }, [editingItem]);

  useEffect(() => {
    return () => {
      stopCameraStream();
      recognitionRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!cameraActive || scanMode !== 'barcode' || analyzing) {
      return;
    }

    let cancelled = false;
    const intervalId = window.setInterval(async () => {
      if (cancelled || barcodeBusyRef.current || !videoRef.current) return;
      barcodeBusyRef.current = true;
      try {
        const found = await scanVideoFrameForBarcode(videoRef.current);
        if (!found || cancelled) return;

        setDetectedBarcode(found);

        const isNewCode = found.rawValue !== lastAutoScannedCodeRef.current;
        if (isNewCode) {
          lastAutoScannedCodeRef.current = found.rawValue;
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(50);
          }

          if (barcodeAutoLookup && videoRef.current) {
            const { base64, mimeType, previewUrl: capturedUrl } = await compressImageToBase64(
              videoRef.current
            );
            if (cancelled) return;
            setPreviewUrl(capturedUrl);
            if (!autoPilotEnabled) {
              stopCameraStream();
            }
            await runAnalyzeRequest({
              mode: 'barcode',
              imageBase64: base64,
              mimeType,
              textInput: `Scanned ${found.format} code: ${found.rawValue}`,
            });
          }
        }
      } catch {
        // Ignore transient decode frame failures
      } finally {
        barcodeBusyRef.current = false;
      }
    }, 320);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      barcodeBusyRef.current = false;
    };
  }, [cameraActive, scanMode, analyzing, barcodeAutoLookup, autoPilotEnabled]);

  function stopCameraStream() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setTorchSupported(false);
    setTorchEnabled(false);
    setZoomRange(null);
    setZoomLevel(1);
    barcodeBusyRef.current = false;
  }

  async function startRearCamera() {
    setErrorBanner('');
    try {
      stopCameraStream();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setPreviewUrl('');
      setCameraActive(true);

      const track = stream.getVideoTracks()[0];
      if (track && typeof track.getCapabilities === 'function') {
        const caps = track.getCapabilities() as MediaTrackCapabilities & {
          torch?: boolean;
          zoom?: { min: number; max: number; step?: number };
        };
        if (caps.torch) {
          setTorchSupported(true);
        }
        if (caps.zoom && caps.zoom.max > caps.zoom.min) {
          setZoomRange({
            min: caps.zoom.min,
            max: Math.min(4, caps.zoom.max),
            step: caps.zoom.step || 0.1,
          });
          setZoomLevel(caps.zoom.min);
        }
      }

      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Camera access was blocked. Use Oppo Camera or Photo / Gallery instead.';
      setErrorBanner(msg);
    }
  }

  async function handleToggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchEnabled(next);
    } catch {
      onNotify('Torch control is unavailable on this camera.', 'info');
    }
  }

  async function handleZoomChange(nextZoom: number) {
    setZoomLevel(nextZoom);
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({
        advanced: [{ zoom: nextZoom } as MediaTrackConstraintSet],
      });
    } catch {
      // ignore unsupported zoom constraint frames
    }
  }

  function applyAnalyzedItemToForm(item: AnalyzedItem, modeUsed: ScanMode) {
    setForm({
      name: item.name,
      category: item.category,
      condition: item.condition,
      quantity: item.quantity,
      priceNzd: item.priceNzd,
      priceRangeLowNzd: item.priceRangeLowNzd,
      priceRangeHighNzd: item.priceRangeHighNzd,
      bestPlatform: item.bestPlatform,
      marketNotes: item.marketNotes,
      safetyFlag: item.safetyFlag,
      scanMode: modeUsed,
      status: 'unsold',
      soldPriceNzd: 0,
      notes: item.notes,
    });
  }

  async function runAnalyzeRequest(payload: {
    mode: ScanMode;
    imageBase64?: string;
    mimeType?: string;
    audioBase64?: string;
    audioMimeType?: string;
    textInput?: string;
  }) {
    setAnalyzing(true);
    setErrorBanner('');
    setStatusMessage('Starting Hybrid AI Workers...');
    setDetectedItems([]);
    setGroundingSources([]);
    setWorkerTrace([]);
    setDecisionAudit(null);
    setLastAutoSaved(null);

    try {
      const res = await fetch('/api/analyze-shed-item-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, depth: analysisDepth }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error || `Analysis failed (${res.status})`);
      }

      if (!res.body) {
        throw new Error('Streaming response unavailable.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalResult: AnalyzeResponse | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';

        for (const chunk of chunks) {
          const lines = chunk.split('\n');
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const rawJson = line.slice(6).trim();
            if (!rawJson) continue;
            const evt = JSON.parse(rawJson) as AnalyzeStreamEvent;

            if (evt.type === 'worker_start' && evt.worker) {
              const activeWorker = evt.worker;
              setStatusMessage(`${activeWorker.label}: ${activeWorker.summary}`);
              setWorkerTrace((prev) => {
                const idx = prev.findIndex((w) => w.id === activeWorker.id);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = activeWorker;
                  return next;
                }
                return [...prev, activeWorker];
              });
            } else if (evt.type === 'worker_done' && evt.worker) {
              const finishedWorker = evt.worker;
              setWorkerTrace((prev) => {
                const idx = prev.findIndex((w) => w.id === finishedWorker.id);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = finishedWorker;
                  return next;
                }
                return [...prev, finishedWorker];
              });
            } else if (evt.type === 'complete' && evt.result) {
              finalResult = evt.result;
            } else if (evt.type === 'error') {
              throw new Error(evt.error || 'Hybrid AI Worker pipeline error.');
            }
          }
        }
      }

      if (!finalResult || !finalResult.primaryItem) {
        throw new Error('No item details returned from Hybrid AI Workers.');
      }

      setDetectedItems(finalResult.detectedItems || [finalResult.primaryItem]);
      setGroundingSources(finalResult.groundingSources || []);
      setDecisionAudit(finalResult.decisionAudit || null);
      if (finalResult.workerTrace && finalResult.workerTrace.length > 0) {
        setWorkerTrace(finalResult.workerTrace);
      }
      applyAnalyzedItemToForm(finalResult.primaryItem, finalResult.mode);

      if (isSignedIn) {
        onIncrementScanCount().catch(() => {});
      }

      if (autoPilotEnabled && !editingItem) {
        if (!isSignedIn) {
          onNotify(
            `Identified ${finalResult.primaryItem.name} ($${finalResult.primaryItem.priceNzd} NZD). Sign in with Google to auto-save to cloud.`,
            'info'
          );
        } else if (finalResult.detectedItems.length > 1) {
          await onBatchSaveItems(finalResult.detectedItems, finalResult.mode);
          onNotify(
            `Auto-saved ${finalResult.detectedItems.length} shelf items to your cloud ledger.`,
            'success'
          );
        } else {
          const savedId = await onSaveItem({
            ...finalResult.primaryItem,
            scanMode: finalResult.mode,
            status: 'unsold',
            soldPriceNzd: 0,
          });
          if (typeof savedId === 'string' && savedId) {
            setLastAutoSaved({
              id: savedId,
              name: finalResult.primaryItem.name,
              priceNzd: finalResult.primaryItem.priceNzd,
            });
          }
          onNotify(
            `Auto-saved: ${finalResult.primaryItem.name} ($${finalResult.primaryItem.priceNzd} NZD)`,
            'success'
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to analyze item.';
      setErrorBanner(msg);
      onNotify(msg, 'error');
    } finally {
      setAnalyzing(false);
      setStatusMessage('');
    }
  }

  async function snapLivePhoto() {
    if (!videoRef.current) return;
    try {
      let liveCode = detectedBarcode;
      if (scanMode === 'barcode' && !liveCode) {
        liveCode = await scanVideoFrameForBarcode(videoRef.current).catch(() => null);
        if (liveCode) setDetectedBarcode(liveCode);
      }

      const { base64, mimeType, previewUrl: capturedUrl } = await compressImageToBase64(
        videoRef.current
      );
      setPreviewUrl(capturedUrl);
      if (!autoPilotEnabled) {
        stopCameraStream();
      }
      await runAnalyzeRequest({
        mode: scanMode,
        imageBase64: base64,
        mimeType,
        textInput:
          scanMode === 'barcode' && liveCode
            ? `Scanned ${liveCode.format} code: ${liveCode.rawValue}`
            : undefined,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to capture photo.');
    }
  }

  async function handleLookupDetectedBarcode() {
    if (!detectedBarcode) return;
    await runAnalyzeRequest({
      mode: 'barcode',
      textInput: `Scanned ${detectedBarcode.format} code: ${detectedBarcode.rawValue}`,
    });
  }

  async function handleManualBarcodeSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = manualBarcodeText.trim();
    if (!cleaned) return;
    setDetectedBarcode({ rawValue: cleaned, format: 'Manual SKU' });
    await runAnalyzeRequest({
      mode: 'barcode',
      textInput: `Barcode / QR / SKU lookup: ${cleaned}`,
    });
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      stopCameraStream();
      const { base64, mimeType, previewUrl: filePreview } = await compressImageToBase64(file);
      setPreviewUrl(filePreview);

      let decodedFromPhoto: DetectedBarcodeResult | null = null;
      if (scanMode === 'barcode') {
        decodedFromPhoto = await decodeBarcodeFromDataUrl(filePreview).catch(() => null);
        if (decodedFromPhoto) {
          setDetectedBarcode(decodedFromPhoto);
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(50);
          }
        }
      }

      await runAnalyzeRequest({
        mode: scanMode,
        imageBase64: base64,
        mimeType,
        textInput: decodedFromPhoto
          ? `Scanned ${decodedFromPhoto.format} code: ${decodedFromPhoto.rawValue}`
          : undefined,
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not read image file.');
    }
  }

  async function handleVoiceDictationToggle() {
    if (isListening) {
      recognitionRef.current?.stop();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
      setIsListening(false);
      return;
    }

    setErrorBanner('');
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechRec) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'en-NZ';
        rec.interimResults = false;
        rec.continuous = false;
        recognitionRef.current = rec;
        setIsListening(true);

        rec.onresult = async (event) => {
          const transcript = event.results?.[0]?.[0]?.transcript?.trim() || '';
          setIsListening(false);
          if (transcript) {
            setQuickNoteText(transcript);
            await runAnalyzeRequest({ mode: 'voice', textInput: transcript });
          }
        };

        rec.onerror = (event) => {
          setIsListening(false);
          if (event.error !== 'aborted') {
            setErrorBanner(`Voice recognition error (${event.error}). You can type below instead.`);
            setShowQuickNote(true);
          }
        };

        rec.onend = () => {
          setIsListening(false);
        };

        rec.start();
        return;
      } catch {
        setIsListening(false);
      }
    }

    // Fallback: record audio via MediaRecorder and send to Gemini
    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(audioStream);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        audioStream.getTracks().forEach((t) => t.stop());
        setIsListening(false);
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 500) return;
        const reader = new FileReader();
        reader.onloadend = async () => {
          const resStr = String(reader.result || '');
          const base64 = resStr.split(',')[1] || '';
          if (base64) {
            await runAnalyzeRequest({
              mode: 'voice',
              audioBase64: base64,
              audioMimeType: blob.type || 'audio/webm',
            });
          }
        };
        reader.readAsDataURL(blob);
      };

      setIsListening(true);
      recorder.start();
    } catch {
      setShowQuickNote(true);
      setErrorBanner('Microphone access unavailable. Type your shed item note below.');
    }
  }

  async function handleQuickNoteSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!quickNoteText.trim()) return;
    await runAnalyzeRequest({ mode: 'voice', textInput: quickNoteText.trim() });
  }

  async function handleCheckNzPrice() {
    if (!form.name.trim()) {
      setErrorBanner('Enter an item name first to check New Zealand resale pricing.');
      return;
    }
    setRepricing(true);
    setErrorBanner('');
    try {
      const res = await fetch('/api/reprice-item', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          category: form.category,
          condition: form.condition,
          notes: form.notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not check NZ resale price.');
      }
      const priced = data as AnalyzedItem & {
        decisionAudit?: DecisionGatekeeperAudit | null;
        workerTrace?: WorkerTraceStep[];
        groundingSources?: Array<{ title: string; url: string }>;
      };
      setForm((prev) => ({
        ...prev,
        priceNzd: priced.priceNzd,
        priceRangeLowNzd: priced.priceRangeLowNzd,
        priceRangeHighNzd: priced.priceRangeHighNzd,
        bestPlatform: priced.bestPlatform,
        marketNotes: priced.marketNotes,
        safetyFlag: priced.safetyFlag,
      }));
      if (priced.decisionAudit !== undefined) setDecisionAudit(priced.decisionAudit);
      if (priced.workerTrace) setWorkerTrace(priced.workerTrace);
      if (priced.groundingSources) setGroundingSources(priced.groundingSources);
      onNotify(`Updated NZ estimate: $${priced.priceNzd} NZD`, 'info');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Price lookup failed.');
    } finally {
      setRepricing(false);
    }
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isSignedIn) {
      await onRequestSignIn();
      return;
    }
    if (!form.name.trim()) return;

    setSaving(true);
    setErrorBanner('');
    try {
      await onSaveItem(
        {
          name: form.name.trim(),
          category: form.category,
          condition: form.condition,
          quantity: Math.max(1, Math.round(Number(form.quantity) || 1)),
          priceNzd: Math.max(0, Number(form.priceNzd) || 0),
          priceRangeLowNzd: Math.max(0, Number(form.priceRangeLowNzd) || Number(form.priceNzd) || 0),
          priceRangeHighNzd: Math.max(0, Number(form.priceRangeHighNzd) || Number(form.priceNzd) || 0),
          bestPlatform: form.bestPlatform || 'FB Marketplace NZ',
          marketNotes: form.marketNotes,
          safetyFlag: form.safetyFlag,
          scanMode: editingItem ? editingItem.scanMode : form.scanMode,
          status: form.status,
          soldPriceNzd: form.status === 'sold' ? Number(form.soldPriceNzd) || 0 : 0,
          notes: form.notes,
        },
        editingItem?.id
      );

      onNotify(
        editingItem ? `Updated ${form.name}` : `Saved ${form.name} to ledger`,
        'success'
      );
      setForm(DEFAULT_FORM);
      setDetectedItems([]);
      setGroundingSources([]);
      setWorkerTrace([]);
      setDecisionAudit(null);
      if (editingItem) onCancelEdit();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save item.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddAllSpotted() {
    if (detectedItems.length === 0) return;
    if (!isSignedIn) {
      await onRequestSignIn();
      return;
    }
    setSaving(true);
    try {
      await onBatchSaveItems(detectedItems, scanMode);
      onNotify(`Added ${detectedItems.length} shelf items to ledger.`, 'success');
      setDetectedItems([]);
      setForm(DEFAULT_FORM);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to save spotted items.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      id="scanner"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs dark:shadow-none no-print"
    >
      {/* Scanner Header & Mode Switcher */}
      <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <Camera className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <h2 className="font-semibold text-sm text-slate-900 dark:text-white whitespace-nowrap">
            Shed AI Scanner
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Fast vs Deep Hybrid Pipeline Toggle */}
          <div
            role="group"
            aria-label="AI Depth"
            className="inline-flex bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] font-medium"
          >
            <button
              type="button"
              onClick={() => setAnalysisDepth('fast')}
              title="Parallel fast vision + decisions + search"
              className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                analysisDepth === 'fast'
                  ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 shadow-2xs dark:shadow-none'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Fast
            </button>
            <button
              type="button"
              onClick={() => setAnalysisDepth('deep')}
              title="3-stage deep multi-pass verification"
              className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                analysisDepth === 'deep'
                  ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-300 shadow-2xs dark:shadow-none'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Deep
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Scan mode"
            className="inline-flex max-w-full overflow-x-auto bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-[11px] sm:text-xs font-medium"
          >
            {(
              [
                { id: 'single', label: 'Single' },
                { id: 'bulk', label: 'Bulk' },
                { id: 'plate', label: 'Plate' },
                { id: 'barcode', label: 'Barcode / QR' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={scanMode === tab.id}
                onClick={() => {
                  setScanMode(tab.id);
                  setDetectedBarcode(null);
                  lastAutoScannedCodeRef.current = '';
                }}
                className={`px-2 sm:px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  scanMode === tab.id
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Auto-Pilot Bar */}
      <div className="px-4 py-3 bg-slate-50/90 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Bolt className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              AI Auto-Pilot (Rapid-Fire Save)
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Snap, value in NZD, and save automatically
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={autoPilotEnabled}
          aria-label="Toggle AI Auto-Pilot"
          onClick={() => onToggleAutoPilot(!autoPilotEnabled)}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
            autoPilotEnabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
              autoPilotEnabled ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      <div className="p-3.5 sm:p-4 space-y-4 sm:max-lg:grid sm:max-lg:grid-cols-12 sm:max-lg:gap-4 sm:max-lg:space-y-0 items-start">
        {/* Left Pane in Phone Landscape / Tablet Portrait: Viewfinder, Camera Actions & Quick Alerts */}
        <div className="sm:max-lg:col-span-5 space-y-3 sm:space-y-4">
          {/* Viewfinder / Preview Stage */}
          <div
            className={`relative w-full h-48 min-[400px]:h-56 sm:max-lg:h-48 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden flex items-center justify-center ${
              cameraActive || previewUrl ? 'bg-slate-950' : 'bg-slate-100 dark:bg-slate-950'
            }`}
          >
          {cameraActive && (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              {scanMode === 'barcode' ? (
                <div className="pointer-events-none absolute inset-x-6 inset-y-8 border-2 border-amber-400/70 rounded-xl overflow-hidden flex items-center justify-center">
                  <div className="scan-laser w-full h-0.5 bg-gradient-to-r from-transparent via-amber-400 to-transparent" />
                  <span className="absolute top-1.5 left-2 text-[10px] font-mono uppercase tracking-wide text-amber-300 bg-slate-950/75 px-1.5 py-0.5 rounded">
                    Barcode / QR Lock
                  </span>
                </div>
              ) : (
                <div className="pointer-events-none absolute inset-4 border border-emerald-400/50 rounded-lg overflow-hidden">
                  <div className="scan-laser w-full h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent" />
                </div>
              )}

              {/* Live Camera Torch & Zoom HUD */}
              {(torchSupported || zoomRange) && (
                <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between gap-3 bg-slate-950/75 backdrop-blur-sm border border-slate-800 rounded-xl px-2.5 py-1.5 z-10">
                  {torchSupported && (
                    <button
                      type="button"
                      onClick={handleToggleTorch}
                      aria-label="Toggle shed flashlight"
                      className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition ${
                        torchEnabled
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      <Flashlight className="w-3.5 h-3.5" />
                      <span>{torchEnabled ? 'Torch On' : 'Torch'}</span>
                    </button>
                  )}

                  {zoomRange && (
                    <div className="flex-1 flex items-center gap-2">
                      <ZoomIn className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <input
                        type="range"
                        aria-label="Camera zoom"
                        min={zoomRange.min}
                        max={zoomRange.max}
                        step={zoomRange.step}
                        value={zoomLevel}
                        onChange={(e) => handleZoomChange(Number(e.target.value))}
                        className="flex-1 accent-emerald-500 cursor-pointer"
                      />
                      <span className="text-[11px] font-mono tabular-nums text-slate-300 w-8 text-right">
                        {zoomLevel.toFixed(1)}x
                      </span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {!cameraActive && previewUrl && (
            <img
              src={previewUrl}
              alt="Scanned shed item preview"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          )}

          {!cameraActive && !previewUrl && (
            <div className="text-center px-5 space-y-2">
              <div className="w-11 h-11 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-transparent text-slate-500 dark:text-slate-400 flex items-center justify-center mx-auto shadow-2xs dark:shadow-none">
                {scanMode === 'barcode' ? (
                  <QrCode className="w-5 h-5 text-amber-500 dark:text-amber-400" />
                ) : (
                  <ScanLine className="w-5 h-5" />
                )}
              </div>
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                {scanMode === 'barcode'
                  ? 'Point at any tool box EAN/UPC barcode or QR label'
                  : 'Ready for Oppo A6x, phone, tablet & desktop'}
              </p>
              <p className="text-[11px] text-slate-500">
                {scanMode === 'barcode'
                  ? 'Auto-decodes EAN-13, UPC-A, Code 128 & QR codes into NZD valuations'
                  : 'Works in portrait or landscape · live rear cam, photo, or voice'}
              </p>
            </div>
          )}

          {analyzing && (
            <div className="absolute inset-0 bg-slate-950/90 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center z-10 space-y-2.5">
              <Loader2 className="w-7 h-7 text-emerald-400 animate-spin" />
              <p className="text-xs font-semibold text-white max-w-xs">
                {statusMessage || 'Running Hybrid AI Workers...'}
              </p>
              {workerTrace.length > 0 && (
                <div className="w-full max-w-xs space-y-1 text-left">
                  {workerTrace.map((w) => (
                    <div
                      key={w.id}
                      className="flex items-center justify-between gap-2 text-[11px] text-slate-300"
                    >
                      <span className="inline-flex items-center gap-1.5 truncate">
                        {w.status === 'running' ? (
                          <Loader2 className="w-3 h-3 text-emerald-400 animate-spin shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                        )}
                        <span className="truncate">{w.label}</span>
                      </span>
                      <span className="font-mono text-slate-500 shrink-0">
                        {w.status === 'done' ? `${(w.durationMs / 1000).toFixed(1)}s` : 'active'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Hidden native inputs */}
        <input
          ref={nativeCameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileSelect}
          className="hidden"
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileSelect}
          className="hidden"
        />

        {/* Action Grid — >= 44px touch targets, tuned for 320px–430px portrait & landscape */}
        <div className="grid grid-cols-2 gap-2">
          {!cameraActive ? (
            <button
              type="button"
              onClick={startRearCamera}
              className="min-h-[44px] bg-emerald-600 hover:bg-emerald-500 text-white font-semibold px-2 sm:px-3 py-2 rounded-xl text-[11px] sm:text-xs flex items-center justify-center gap-1.5 sm:gap-2 transition whitespace-nowrap"
            >
              <Video className="w-4 h-4 shrink-0" />
              <span>Live Rear Cam</span>
            </button>
          ) : (
            <div className="grid grid-cols-3 gap-1.5 col-span-2">
              <button
                type="button"
                disabled={analyzing}
                onClick={snapLivePhoto}
                className="col-span-2 min-h-[44px] bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-bold px-2.5 sm:px-3 py-2 rounded-xl text-xs flex items-center justify-center gap-1.5 sm:gap-2 transition whitespace-nowrap"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>Snap &amp; Price</span>
              </button>
              <button
                type="button"
                onClick={stopCameraStream}
                className="min-h-[44px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold px-2 sm:px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-1.5 transition whitespace-nowrap"
              >
                <StopCircle className="w-4 h-4 shrink-0" />
                <span>Stop</span>
              </button>
            </div>
          )}

          {!cameraActive && (
            <button
              type="button"
              onClick={() => nativeCameraRef.current?.click()}
              className="min-h-[44px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white font-semibold px-2 sm:px-3 py-2 rounded-xl text-[11px] sm:text-xs border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-1.5 sm:gap-2 transition whitespace-nowrap"
            >
              <Camera className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Native Camera</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            className="min-h-[44px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold px-2 sm:px-3 py-2 rounded-xl text-[11px] sm:text-xs border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-1.5 sm:gap-2 transition whitespace-nowrap"
          >
            <ImageIcon className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>Photo / Gallery</span>
          </button>

          <button
            type="button"
            onClick={() => setShowQuickNote((v) => !v)}
            className="min-h-[44px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold px-2 sm:px-3 py-2 rounded-xl text-[11px] sm:text-xs border border-slate-200 dark:border-slate-700 flex items-center justify-center gap-1.5 sm:gap-2 transition whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
            <span>Describe / Type</span>
          </button>

          <button
            type="button"
            onClick={handleVoiceDictationToggle}
            className={`col-span-2 min-h-[44px] font-semibold px-2.5 sm:px-3 py-2 rounded-xl text-[11px] sm:text-xs border flex items-center justify-center gap-1.5 sm:gap-2 transition whitespace-nowrap ${
              isListening
                ? 'bg-rose-50 dark:bg-rose-600/20 border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-200'
                : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
            }`}
          >
            {isListening ? (
              <>
                <MicOff className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>Listening... Tap to Finish</span>
              </>
            ) : (
              <>
                <Mic className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Talk &amp; Price (Hands-Free)</span>
              </>
            )}
          </button>
        </div>

        {/* Barcode / QR Mode Live Readout & Manual SKU Lookup */}
        {scanMode === 'barcode' && (
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-amber-700 dark:text-amber-300 font-semibold">
                <QrCode className="w-3.5 h-3.5 shrink-0" />
                <span>Barcode / QR Scanner</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBarcodeAutoLookup((v) => !v);
                  lastAutoScannedCodeRef.current = '';
                }}
                className={`text-[11px] font-medium px-2 py-0.5 rounded-md border transition ${
                  barcodeAutoLookup
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                {barcodeAutoLookup ? 'Auto-Lookup On' : 'Manual Trigger'}
              </button>
            </div>

            {detectedBarcode && (
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-500/35 text-xs">
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    Detected {detectedBarcode.format}
                  </div>
                  <div className="font-mono text-slate-900 dark:text-white truncate">
                    {detectedBarcode.rawValue}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={handleLookupDetectedBarcode}
                  className="min-h-[34px] px-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-[11px] rounded-lg shrink-0 transition"
                >
                  Lookup AI
                </button>
              </div>
            )}

            <form onSubmit={handleManualBarcodeSubmit} className="flex gap-2">
              <input
                type="text"
                value={manualBarcodeText}
                onChange={(e) => setManualBarcodeText(e.target.value)}
                placeholder="Type/paste EAN, UPC, or SKU..."
                className="flex-1 min-h-[40px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 focus:border-amber-500 dark:focus:border-amber-400 rounded-xl px-3 text-xs font-mono text-slate-900 dark:text-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={analyzing || !manualBarcodeText.trim()}
                className="min-h-[40px] px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-amber-700 dark:text-amber-300 font-semibold text-xs rounded-xl border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1.5 transition shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Lookup</span>
              </button>
            </form>
          </div>
        )}

        {/* Quick Text / Voice Fallback Note */}
        {showQuickNote && (
          <form onSubmit={handleQuickNoteSubmit} className="flex gap-2">
            <input
              type="text"
              value={quickNoteText}
              onChange={(e) => setQuickNoteText(e.target.value)}
              placeholder='e.g. "Two Makita 18V 5Ah batteries good nick"'
              className="flex-1 min-h-[44px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-3 text-xs text-slate-900 dark:text-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={analyzing || !quickNoteText.trim()}
              className="min-h-[44px] px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs rounded-xl flex items-center gap-1.5 transition shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Value</span>
            </button>
          </form>
        )}

        {/* Error Feedback */}
        {errorBanner && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-500/40 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>{errorBanner}</span>
          </div>
        )}

        {/* Quick Undo Bar for AI Auto-Pilot */}
        {lastAutoSaved && onUndoAutoSave && (
          <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-500/35 text-xs flex items-center justify-between gap-2">
            <span className="text-emerald-900 dark:text-emerald-200 truncate">
              Saved: <span className="font-semibold">{lastAutoSaved.name}</span> ($
              {lastAutoSaved.priceNzd})
            </span>
            <button
              type="button"
              onClick={async () => {
                const targetId = lastAutoSaved.id;
                setLastAutoSaved(null);
                await onUndoAutoSave(targetId);
              }}
              className="min-h-[32px] px-2.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-transparent rounded-lg inline-flex items-center gap-1 transition shrink-0"
            >
              <Undo2 className="w-3 h-3" />
              <span>Undo</span>
            </button>
          </div>
        )}

        {/* Instant In-Shed Brand Synergy Alert */}
        {shedMatchInfo && (
          <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-500/35 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2">
            <Layers className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            <span>
              <strong>{shedMatchInfo.brand} Shed Match:</strong> You have {shedMatchInfo.count}{' '}
              other {shedMatchInfo.brand} item(s) (e.g. {shedMatchInfo.sampleName}) — bundling may
              raise NZ resale return.
            </span>
          </div>
        )}
        </div>

        {/* Right Pane in Phone Landscape / Tablet Portrait: Shelf Picks, AI Valuation & Item Editor */}
        <div className="sm:max-lg:col-span-7 space-y-3 sm:space-y-4">
        {/* Multi-Item Shelf Detection Selector */}
        {detectedItems.length > 1 && (
          <div className="pt-3 sm:max-lg:pt-0 border-t sm:max-lg:border-t-0 border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                {detectedItems.length} Items Spotted on Shelf
              </span>
              <button
                type="button"
                disabled={saving}
                onClick={handleAddAllSpotted}
                className="min-h-[36px] text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white px-3 py-1.5 rounded-lg transition whitespace-nowrap"
              >
                Add All Spotted
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {detectedItems.map((item, idx) => {
                const isSelected = form.name === item.name;
                return (
                  <button
                    key={`${item.name}-${idx}`}
                    type="button"
                    onClick={() => applyAnalyzedItemToForm(item, scanMode)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition text-left ${
                      isSelected
                        ? 'bg-emerald-50 dark:bg-emerald-600/20 border-emerald-500 text-emerald-800 dark:text-emerald-200'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-700'
                    }`}
                  >
                    {item.name} · <span className="font-mono">${item.priceNzd}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Hybrid AI Worker Proof-of-Work & Calibrated Decisions Audit */}
        {(form.marketNotes || form.priceRangeHighNzd > 0 || decisionAudit || workerTrace.length > 0) && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
            {(form.marketNotes || form.priceRangeHighNzd > 0) && (
              <>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    NZ Est: ${form.priceRangeLowNzd} – ${form.priceRangeHighNzd} NZD
                  </span>
                  <span className="text-slate-400 dark:text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-medium text-sky-700 dark:text-sky-300">
                    Best: {form.bestPlatform}
                  </span>
                </div>
                {form.marketNotes && (
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {form.marketNotes}
                  </p>
                )}
              </>
            )}

            {decisionAudit && (
              <div className="bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>NZ Demand Score: {decisionAudit.demandTierLabel}</span>
                  </span>
                  <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
                    {decisionAudit.demandScorePct}%
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-900 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                    style={{ width: `${Math.max(5, decisionAudit.demandScorePct)}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                  <span>
                    Channel: {decisionAudit.recommendedChannel} (
                    {Math.round(decisionAudit.channelConfidence * 100)}%)
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Sellable: {Math.round(decisionAudit.sellableProb * 100)}%</span>
                  <span aria-hidden="true">·</span>
                  <span>Bundle upside: {Math.round(decisionAudit.bundleOpportunityProb * 100)}%</span>
                </div>
              </div>
            )}

            {form.safetyFlag && (
              <p className="text-xs font-medium text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{form.safetyFlag}</span>
              </p>
            )}

            {workerTrace.length > 0 && (
              <div className="space-y-1 pt-0.5">
                {workerTrace.map((step) => (
                  <div
                    key={`${step.id}-${step.label}`}
                    className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500"
                  >
                    <span className="text-slate-700 dark:text-slate-300 font-medium">
                      {step.label}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{step.model}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {(step.durationMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                ))}
              </div>
            )}

            {groundingSources.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                {groundingSources.map((src) => (
                  <a
                    key={src.url}
                    href={src.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-300 transition truncate max-w-[200px]"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">{src.title}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Item Editor & Valuation Form */}
        <form onSubmit={handleFormSubmit} className="space-y-3 pt-3 sm:max-lg:pt-0 border-t sm:max-lg:border-t-0 border-slate-200 dark:border-slate-800">
          {editingItem && (
            <div className="flex items-center justify-between text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 rounded-xl px-3 py-2">
              <span className="font-medium truncate">Editing: {editingItem.name}</span>
              <button
                type="button"
                onClick={() => {
                  setForm(DEFAULT_FORM);
                  onCancelEdit();
                }}
                className="text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline ml-2 shrink-0"
              >
                Cancel
              </button>
            </div>
          )}

          <div>
            <label htmlFor="item-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Item Name, Brand &amp; Model
            </label>
            <input
              id="item-name"
              type="text"
              required
              maxLength={200}
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Makita 18V Brushless Hammer Drill"
              className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="item-category"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Category
              </label>
              <select
                id="item-category"
                value={form.category}
                onChange={(e) =>
                  setForm((f) => ({ ...f, category: e.target.value as StocktakeCategory }))
                }
                className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none"
              >
                {STOCKTAKE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="item-condition"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Condition
              </label>
              <select
                id="item-condition"
                value={form.condition}
                onChange={(e) =>
                  setForm((f) => ({ ...f, condition: e.target.value as ItemCondition }))
                }
                className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-2.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none"
              >
                {ITEM_CONDITIONS.map((cond) => (
                  <option key={cond} value={cond}>
                    {cond}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="item-qty" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Quantity
              </label>
              <input
                id="item-qty"
                type="number"
                min={1}
                max={10000}
                required
                value={form.quantity}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    quantity: Math.max(1, parseInt(e.target.value || '1', 10)),
                  }))
                }
                className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="item-price" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Price ($ NZD)
                </label>
                <button
                  type="button"
                  disabled={repricing}
                  onClick={handleCheckNzPrice}
                  className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:text-emerald-600 dark:hover:text-emerald-300 inline-flex items-center gap-1 transition whitespace-nowrap"
                >
                  {repricing ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3" />
                  )}
                  <span>Check NZ Price</span>
                </button>
              </div>
              <input
                id="item-price"
                type="number"
                min={0}
                max={1000000}
                step="1"
                required
                value={form.priceNzd}
                onChange={(e) =>
                  setForm((f) => ({ ...f, priceNzd: Math.max(0, Number(e.target.value) || 0) }))
                }
                className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="item-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Shed Location / Specs Note
            </label>
            <input
              id="item-notes"
              type="text"
              maxLength={500}
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="e.g. Top steel shelf, includes 2x 5Ah batteries & charger"
              className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none"
            />
          </div>

          {/* Expandable Market Range, Platform, Safety & Status Details */}
          <div>
            <button
              type="button"
              onClick={() => setShowMoreFields((v) => !v)}
              aria-expanded={showMoreFields}
              className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 transition"
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${showMoreFields ? 'rotate-180' : ''}`}
              />
              <span>Platform, Price Range &amp; Safety Details</span>
            </button>

            {showMoreFields && (
              <div className="mt-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div>
                    <label htmlFor="item-low" className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Quick-Sale Low ($)
                    </label>
                    <input
                      id="item-low"
                      type="number"
                      min={0}
                      max={1000000}
                      value={form.priceRangeLowNzd}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          priceRangeLowNzd: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="item-high" className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      Top Estimate ($)
                    </label>
                    <input
                      id="item-high"
                      type="number"
                      min={0}
                      max={1000000}
                      value={form.priceRangeHighNzd}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          priceRangeHighNzd: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label
                      htmlFor="item-platform"
                      className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Best NZ Platform
                    </label>
                    <select
                      id="item-platform"
                      value={form.bestPlatform}
                      onChange={(e) => setForm((f) => ({ ...f, bestPlatform: e.target.value }))}
                      className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                    >
                      <option value="FB Marketplace NZ">FB Marketplace NZ</option>
                      <option value="Trade Me">Trade Me</option>
                      <option value="Cash Converters">Cash Converters</option>
                      <option value="Keep / Workshop">Keep / Workshop</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="item-safety" className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Safety / Compliance Flag (Optional)
                  </label>
                  <input
                    id="item-safety"
                    type="text"
                    maxLength={300}
                    value={form.safetyFlag}
                    onChange={(e) => setForm((f) => ({ ...f, safetyFlag: e.target.value }))}
                    placeholder="Leave blank unless frayed cord, expired gas, or battery hazard"
                    className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {editingItem && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label
                        htmlFor="item-status"
                        className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1"
                      >
                        Ledger Status
                      </label>
                      <select
                        id="item-status"
                        value={form.status}
                        onChange={(e) =>
                          setForm((f) => ({
                            ...f,
                            status: e.target.value as ItemStatus,
                          }))
                        }
                        className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                      >
                        <option value="unsold">Unsold</option>
                        <option value="listed">Listed</option>
                        <option value="sold">Sold</option>
                      </select>
                    </div>
                    {form.status === 'sold' && (
                      <div>
                        <label
                          htmlFor="item-sold-price"
                          className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Sold Cash ($ NZD)
                        </label>
                        <input
                          id="item-sold-price"
                          type="number"
                          min={0}
                          max={1000000}
                          value={form.soldPriceNzd}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              soldPriceNzd: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="w-full min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 text-xs font-mono tabular-nums text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-w-[150px] min-h-[44px] bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold text-xs sm:text-sm rounded-xl px-4 flex items-center justify-center gap-2 transition"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>
                {!isSignedIn
                  ? 'Sign in with Google to Save'
                  : editingItem
                    ? 'Update Stocktake Item'
                    : 'Save to Stocktake Ledger'}
              </span>
            </button>

            {form.name.trim() && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onOpenListingOptimizer({
                      name: form.name.trim(),
                      category: form.category,
                      condition: form.condition,
                      quantity: form.quantity,
                      priceNzd: form.priceNzd,
                      priceRangeLowNzd: form.priceRangeLowNzd,
                      priceRangeHighNzd: form.priceRangeHighNzd,
                      notes: form.notes,
                      bestPlatform: form.bestPlatform,
                      safetyFlag: form.safetyFlag,
                    })
                  }
                  title="Generate Direct Trade Me Draft & AI NZ listing copy"
                  className="min-h-[44px] px-3 bg-emerald-50 hover:bg-emerald-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-emerald-800 dark:text-emerald-300 font-semibold text-xs rounded-xl border border-emerald-300 dark:border-emerald-500/30 inline-flex items-center gap-1.5 transition whitespace-nowrap"
                >
                  <Gavel className="w-3.5 h-3.5" />
                  <span>Trade Me Draft</span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const listing = buildNzListingText(form);
                      await navigator.clipboard.writeText(listing);
                      onNotify('Copied NZ listing text to clipboard.', 'success');
                    } catch {
                      onNotify('Could not access clipboard on this device.', 'error');
                    }
                  }}
                  title="Copy Trade Me / FB Marketplace listing text"
                  className="min-h-[44px] px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-medium text-xs rounded-xl border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 transition whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  <span>Copy</span>
                </button>
              </>
            )}

            {(form.name.trim() || previewUrl || detectedItems.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setForm(DEFAULT_FORM);
                  setPreviewUrl('');
                  setDetectedItems([]);
                  setGroundingSources([]);
                  setWorkerTrace([]);
                  setDecisionAudit(null);
                  setErrorBanner('');
                  if (editingItem) onCancelEdit();
                }}
                title="Clear form"
                className="min-h-[44px] px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-medium text-xs rounded-xl border border-slate-200 dark:border-slate-700 inline-flex items-center gap-1.5 transition whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </form>
        </div>
      </div>
    </section>
  );
};
