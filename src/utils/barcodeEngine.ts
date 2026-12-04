import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from '@zxing/library';

export interface DecodedBarcodeResult {
  code: string;
  format: string;
  /** True only for numeric commodity GTINs (>= 8 digits, not QR/URL) */
  lookupEligible: boolean;
  elapsedMs: number;
  engine: 'native' | 'zxing';
}

interface NativeBarcodeResult {
  rawValue: string;
  format: string;
}

interface NativeBarcodeDetector {
  detect(image: ImageBitmapSource): Promise<NativeBarcodeResult[]>;
}

declare global {
  interface Window {
    BarcodeDetector?: {
      new (options?: { formats?: string[] }): NativeBarcodeDetector;
      getSupportedFormats?: () => Promise<string[]>;
    };
  }
}

const SUPPORTED_NATIVE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'itf',
  'qr_code',
  'data_matrix',
];

const ZXING_FORMAT_MAP: Record<number, string> = {
  [BarcodeFormat.EAN_13]: 'EAN-13',
  [BarcodeFormat.EAN_8]: 'EAN-8',
  [BarcodeFormat.UPC_A]: 'UPC-A',
  [BarcodeFormat.UPC_E]: 'UPC-E',
  [BarcodeFormat.CODE_128]: 'CODE-128',
  [BarcodeFormat.CODE_39]: 'CODE-39',
  [BarcodeFormat.ITF]: 'ITF',
  [BarcodeFormat.QR_CODE]: 'QR',
  [BarcodeFormat.DATA_MATRIX]: 'DataMatrix',
};

function normalizeFormatName(rawFormat: string): string {
  const f = rawFormat.toLowerCase();
  if (f === 'ean_13' || f === 'ean-13') return 'EAN-13';
  if (f === 'ean_8' || f === 'ean-8') return 'EAN-8';
  if (f === 'upc_a' || f === 'upc-a') return 'UPC-A';
  if (f === 'upc_e' || f === 'upc-e') return 'UPC-E';
  if (f === 'code_128' || f === 'code-128') return 'CODE-128';
  if (f === 'code_39' || f === 'code-39') return 'CODE-39';
  if (f === 'itf') return 'ITF';
  if (f === 'qr_code' || f === 'qr') return 'QR';
  if (f === 'data_matrix' || f === 'datamatrix') return 'DataMatrix';
  return rawFormat.toUpperCase();
}

/**
 * Validates standard EAN-13, EAN-8, UPC-A check digits.
 */
export function verifyGtinChecksum(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false;
  if (digits.length !== 8 && digits.length !== 12 && digits.length !== 13 && digits.length !== 14) {
    return true; // Non-GTIN lengths (e.g. UPC-E 6-7 or CODE-128 numeric) handled separately
  }
  const arr = digits.split('').map(Number);
  const checkDigit = arr[arr.length - 1];
  let sum = 0;
  // Standard GS1 weighting from right to left (excluding check digit): 3, 1, 3, 1...
  for (let i = arr.length - 2, pos = 0; i >= 0; i--, pos++) {
    sum += arr[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === checkDigit;
}

/**
 * Spec Section 2.5 acceptance rules:
 * - Pure numeric: length >= 8 required (< 8 discarded as misread)
 * - EAN/UPC: check digit validated
 * - QR / DataMatrix / URL: accepted, lookupEligible = false (never queries ANCC)
 */
export function evaluateDecodedCode(
  rawCode: string,
  rawFormat: string
): { accepted: boolean; code: string; format: string; lookupEligible: boolean; needsDoubleRead: boolean } {
  const code = rawCode.trim();
  const format = normalizeFormatName(rawFormat);

  if (!code) {
    return { accepted: false, code: '', format, lookupEligible: false, needsDoubleRead: false };
  }

  const is2DOrUrl =
    format === 'QR' ||
    format === 'DataMatrix' ||
    /^https?:\/\//i.test(code) ||
    code.includes('://');

  if (is2DOrUrl) {
    return {
      accepted: true,
      code,
      format,
      lookupEligible: false,
      needsDoubleRead: false,
    };
  }

  const isPureNumeric = /^\d+$/.test(code);

  // Spec: Pure numeric < 8 digits treated as misread and discarded
  if (isPureNumeric && code.length < 8) {
    return { accepted: false, code, format, lookupEligible: false, needsDoubleRead: false };
  }

  // Validate EAN/UPC check digit
  if ((format === 'EAN-13' || format === 'EAN-8' || format === 'UPC-A') && !verifyGtinChecksum(code)) {
    return { accepted: false, code, format, lookupEligible: false, needsDoubleRead: false };
  }

  // CODE-39 / ITF prone to false positives -> require 2 consecutive identical reads
  const needsDoubleRead = format === 'CODE-39' || format === 'ITF';

  // Only pure numeric codes >= 8 digits are eligible for ANCC lookup
  const lookupEligible = isPureNumeric && code.length >= 8 && code.length <= 14;

  return {
    accepted: true,
    code,
    format,
    lookupEligible,
    needsDoubleRead,
  };
}

export class LocalBarcodeEngine {
  private nativeDetector: NativeBarcodeDetector | null = null;
  private nativeChecked = false;
  private zxingReader: MultiFormatReader;
  private workCanvas: HTMLCanvasElement;
  private workCtx: CanvasRenderingContext2D | null;
  private frameCounter = 0;

  // Anti-false-positive buffer for CODE-39 / ITF double-read verification
  private pendingDoubleRead: { code: string; format: string; count: number } | null = null;

  constructor() {
    this.zxingReader = new MultiFormatReader();
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.ITF,
      BarcodeFormat.QR_CODE,
      BarcodeFormat.DATA_MATRIX,
    ]);
    hints.set(DecodeHintType.TRY_HARDER, false);
    this.zxingReader.setHints(hints);

    this.workCanvas = document.createElement('canvas');
    this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: true });
  }

  private async ensureNativeDetector(): Promise<NativeBarcodeDetector | null> {
    if (this.nativeChecked) return this.nativeDetector;
    this.nativeChecked = true;
    try {
      if (typeof window !== 'undefined' && window.BarcodeDetector) {
        const supported = window.BarcodeDetector.getSupportedFormats
          ? await window.BarcodeDetector.getSupportedFormats()
          : SUPPORTED_NATIVE_FORMATS;
        const usable = SUPPORTED_NATIVE_FORMATS.filter((f) => supported.includes(f));
        if (usable.length > 0) {
          this.nativeDetector = new window.BarcodeDetector({ formats: usable });
        }
      }
    } catch {
      this.nativeDetector = null;
    }
    return this.nativeDetector;
  }

  resetSession() {
    this.pendingDoubleRead = null;
    this.frameCounter = 0;
  }

  /**
   * Decodes a video frame following Section 2.5 strategy:
   * - Default ROI: 80% x 66% center
   * - Every 3 frames alternates strategy: tighter center (60% x 45%) vs full frame (100% x 100%)
   */
  async decodeVideoFrame(video: HTMLVideoElement): Promise<DecodedBarcodeResult | null> {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    const startedAt = performance.now();
    this.frameCounter += 1;

    // Spec: Primary 80% x 66%, rotate every 3 frames between tighter center and full frame
    const cycle = this.frameCounter % 6;
    let cropW = 0.8;
    let cropH = 0.66;
    if (cycle === 3) {
      cropW = 0.6;
      cropH = 0.45;
    } else if (cycle === 0) {
      cropW = 1.0;
      cropH = 1.0;
    }

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const sw = Math.round(vw * cropW);
    const sh = Math.round(vh * cropH);
    const sx = Math.round((vw - sw) / 2);
    const sy = Math.round((vh - sh) / 2);

    // Downscale to fast decoding width (max 720px) for ~14-35ms decode speed
    const scale = Math.min(1, 720 / sw);
    const dw = Math.max(160, Math.round(sw * scale));
    const dh = Math.max(120, Math.round(sh * scale));

    if (this.workCanvas.width !== dw || this.workCanvas.height !== dh) {
      this.workCanvas.width = dw;
      this.workCanvas.height = dh;
    }

    if (!this.workCtx) return null;
    this.workCtx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);

    return this.decodeCurrentCanvas(startedAt);
  }

  async decodeImageElement(img: HTMLImageElement): Promise<DecodedBarcodeResult | null> {
    const startedAt = performance.now();
    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    if (!nw || !nh || !this.workCtx) return null;

    const scale = Math.min(1, 1080 / Math.max(nw, nh));
    const dw = Math.round(nw * scale);
    const dh = Math.round(nh * scale);
    this.workCanvas.width = dw;
    this.workCanvas.height = dh;
    this.workCtx.drawImage(img, 0, 0, dw, dh);

    // For static images, accept CODE-39 / ITF without waiting for a second frame
    const raw = await this.decodeCurrentCanvas(startedAt, true);
    return raw;
  }

  private async decodeCurrentCanvas(
    startedAt: number,
    skipDoubleRead = false
  ): Promise<DecodedBarcodeResult | null> {
    // 1. Try native BarcodeDetector first (hardware-accelerated)
    const detector = await this.ensureNativeDetector();
    if (detector) {
      try {
        const results = await detector.detect(this.workCanvas);
        for (const item of results) {
          const accepted = this.applyAcceptanceGate(
            item.rawValue,
            item.format,
            startedAt,
            'native',
            skipDoubleRead
          );
          if (accepted) return accepted;
        }
      } catch {
        // Fallback to ZXing below
      }
    }

    // 2. Fallback to ZXing MultiFormatReader on luminance buffer
    if (!this.workCtx) return null;
    const { width, height } = this.workCanvas;
    const imgData = this.workCtx.getImageData(0, 0, width, height);
    const rgba = imgData.data;
    const luminances = new Uint8ClampedArray(width * height);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j++) {
      // Fast luma approximation
      luminances[j] = (rgba[i] + rgba[i + 1] * 2 + rgba[i + 2]) >> 2;
    }

    try {
      const source = new RGBLuminanceSource(luminances, width, height);
      const bitmap = new BinaryBitmap(new HybridBinarizer(source));
      const res = this.zxingReader.decode(bitmap);
      const formatName = ZXING_FORMAT_MAP[res.getBarcodeFormat()] || String(res.getBarcodeFormat());
      return this.applyAcceptanceGate(
        res.getText(),
        formatName,
        startedAt,
        'zxing',
        skipDoubleRead
      );
    } catch {
      return null;
    }
  }

  private applyAcceptanceGate(
    rawValue: string,
    rawFormat: string,
    startedAt: number,
    engine: 'native' | 'zxing',
    skipDoubleRead: boolean
  ): DecodedBarcodeResult | null {
    const evalRes = evaluateDecodedCode(rawValue, rawFormat);
    if (!evalRes.accepted) return null;

    if (evalRes.needsDoubleRead && !skipDoubleRead) {
      if (
        this.pendingDoubleRead &&
        this.pendingDoubleRead.code === evalRes.code &&
        this.pendingDoubleRead.format === evalRes.format
      ) {
        this.pendingDoubleRead.count += 1;
        if (this.pendingDoubleRead.count < 2) {
          return null;
        }
        this.pendingDoubleRead = null;
      } else {
        this.pendingDoubleRead = { code: evalRes.code, format: evalRes.format, count: 1 };
        return null;
      }
    }

    return {
      code: evalRes.code,
      format: evalRes.format,
      lookupEligible: evalRes.lookupEligible,
      elapsedMs: Math.max(1, Math.round(performance.now() - startedAt)),
      engine,
    };
  }
}
