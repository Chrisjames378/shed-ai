import { BarcodeFormat } from '@zxing/library';
import type { BrowserMultiFormatReader } from '@zxing/browser';

export interface DetectedBarcodeResult {
  rawValue: string;
  format: string;
}

interface NativeBarcodeMatch {
  rawValue?: string;
  format?: string;
}

interface NativeBarcodeDetectorInstance {
  detect: (
    source: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement | ImageBitmap
  ) => Promise<NativeBarcodeMatch[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
}

const FORMAT_LABELS: Record<string, string> = {
  ean_13: 'EAN-13',
  ean_8: 'EAN-8',
  upc_a: 'UPC-A',
  upc_e: 'UPC-E',
  code_128: 'Code 128',
  code_39: 'Code 39',
  code_93: 'Code 93',
  qr_code: 'QR Code',
  data_matrix: 'Data Matrix',
  itf: 'ITF',
  aztec: 'Aztec',
  pdf417: 'PDF417',
  EAN_13: 'EAN-13',
  EAN_8: 'EAN-8',
  UPC_A: 'UPC-A',
  UPC_E: 'UPC-E',
  CODE_128: 'Code 128',
  CODE_39: 'Code 39',
  CODE_93: 'Code 93',
  QR_CODE: 'QR Code',
  DATA_MATRIX: 'Data Matrix',
  ITF: 'ITF',
  AZTEC: 'Aztec',
  PDF_417: 'PDF417',
};

function normalizeFormatName(raw: string | undefined): string {
  if (!raw) return 'Barcode';
  return FORMAT_LABELS[raw] || raw.replace(/_/g, ' ').toUpperCase();
}

let zxingReaderPromise: Promise<BrowserMultiFormatReader> | null = null;
let nativeDetectorInstance: NativeBarcodeDetectorInstance | null | undefined;
let scratchCanvas: HTMLCanvasElement | null = null;

async function getZxingReader(): Promise<BrowserMultiFormatReader> {
  if (!zxingReaderPromise) {
    zxingReaderPromise = import('@zxing/browser').then(({ BrowserMultiFormatReader }) => {
      return new BrowserMultiFormatReader();
    });
  }
  return zxingReaderPromise;
}

function getNativeBarcodeDetector(): NativeBarcodeDetectorInstance | null {
  if (nativeDetectorInstance !== undefined) {
    return nativeDetectorInstance;
  }
  if (typeof window === 'undefined') {
    nativeDetectorInstance = null;
    return null;
  }
  const win = window as unknown as {
    BarcodeDetector?: NativeBarcodeDetectorConstructor;
  };
  if (typeof win.BarcodeDetector !== 'function') {
    nativeDetectorInstance = null;
    return null;
  }
  try {
    nativeDetectorInstance = new win.BarcodeDetector({
      formats: [
        'ean_13',
        'ean_8',
        'upc_a',
        'upc_e',
        'code_128',
        'code_39',
        'code_93',
        'qr_code',
        'data_matrix',
        'itf',
        'pdf417',
      ],
    });
  } catch {
    try {
      nativeDetectorInstance = new win.BarcodeDetector();
    } catch {
      nativeDetectorInstance = null;
    }
  }
  return nativeDetectorInstance;
}

function getScratchCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!scratchCanvas) {
    scratchCanvas = document.createElement('canvas');
  }
  if (scratchCanvas.width !== width) scratchCanvas.width = width;
  if (scratchCanvas.height !== height) scratchCanvas.height = height;
  return scratchCanvas;
}

export async function decodeBarcodeFromCanvas(
  canvas: HTMLCanvasElement
): Promise<DetectedBarcodeResult | null> {
  if (!canvas.width || !canvas.height) return null;

  const nativeDetector = getNativeBarcodeDetector();
  if (nativeDetector) {
    try {
      const matches = await nativeDetector.detect(canvas);
      const first = matches.find((m) => typeof m.rawValue === 'string' && m.rawValue.trim());
      if (first?.rawValue) {
        return {
          rawValue: first.rawValue.trim(),
          format: normalizeFormatName(first.format),
        };
      }
    } catch {
      // Fall through to @zxing/browser
    }
  }

  try {
    const reader = await getZxingReader();
    const result = reader.decodeFromCanvas(canvas);
    const text = result?.getText()?.trim();
    if (text) {
      const formatKey = BarcodeFormat[result.getBarcodeFormat()] || 'Barcode';
      return {
        rawValue: text,
        format: normalizeFormatName(formatKey),
      };
    }
  } catch {
    // No code detected in this frame
  }

  return null;
}

export async function scanVideoFrameForBarcode(
  video: HTMLVideoElement
): Promise<DetectedBarcodeResult | null> {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return null;
  }

  const maxDim = 1280;
  const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
  const targetW = Math.max(1, Math.round(video.videoWidth * scale));
  const targetH = Math.max(1, Math.round(video.videoHeight * scale));
  const canvas = getScratchCanvas(targetW, targetH);
  if (!canvas) return null;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, targetW, targetH);
  return decodeBarcodeFromCanvas(canvas);
}

export async function decodeBarcodeFromDataUrl(
  dataUrl: string
): Promise<DetectedBarcodeResult | null> {
  if (!dataUrl) return null;

  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = dataUrl;
  });

  if (!img || !img.naturalWidth || !img.naturalHeight) return null;

  const maxDim = 1600;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
  const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
  const targetH = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = getScratchCanvas(targetW, targetH);
  if (!canvas) return null;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, targetW, targetH);
  return decodeBarcodeFromCanvas(canvas);
}
