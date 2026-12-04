import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Flashlight,
  FlashlightOff,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  ScanText,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { DetectedTextBox, ScanDraft, ScanFieldKey } from '../types';
import { lookupProductByGtin, recognizePackagingFrame } from '../utils/api';
import { evaluateDecodedCode, LocalBarcodeEngine } from '../utils/barcodeEngine';
import {
  mapRawCategory,
  MultiFrameVoter,
  normalizeDetectedDate,
  parseShelfLife,
  reconcileDateFields,
} from '../utils/dateCalc';
import { lookupLocalBarcodeMemory, upsertBarcodeMemory } from '../utils/storage';

interface FullscreenScannerProps {
  initialMode?: 'camera' | 'photo';
  onClose: () => void;
  onSaveDraft: (draft: ScanDraft) => void;
}

interface FocusIndicator {
  x: number;
  y: number;
  id: number;
}

const DEFAULT_HINT = '可手动点击定位、对焦';

const FIELD_ROWS: { key: ScanFieldKey; label: string }[] = [
  { key: 'barcode', label: '条形码' },
  { key: 'name', label: '名称' },
  { key: 'shelfLife', label: '保质期' },
  { key: 'productionDate', label: '生产日期' },
  { key: 'expiryDate', label: '到期日期' },
];

export const FullscreenScanner: React.FC<FullscreenScannerProps> = ({
  initialMode = 'camera',
  onClose,
  onSaveDraft,
}) => {
  const [mode, setMode] = useState<'camera' | 'photo'>(initialMode);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string>('');
  const [torchOn, setTorchOn] = useState(false);
  const [showTextBoxes, setShowTextBoxes] = useState(true);
  const [panelCollapsed, setPanelCollapsed] = useState(false);

  // Live 5 fields
  const [fields, setFields] = useState<{
    barcode: string;
    barcodeFormat: string;
    name: string;
    brand: string;
    spec: string;
    shelfLife: string;
    productionDate: string;
    expiryDate: string;
    category: ScanDraft['category'];
    nameSource?: ScanDraft['nameSource'];
  }>({
    barcode: '',
    barcodeFormat: '',
    name: '',
    brand: '',
    spec: '',
    shelfLife: '',
    productionDate: '',
    expiryDate: '',
    category: '食品饮料',
  });

  // Per-field busy states for field-level re-recognition
  const [busyFields, setBusyFields] = useState<Partial<Record<ScanFieldKey | 'all', boolean>>>({});
  const [hintText, setHintText] = useState(DEFAULT_HINT);
  const [lookupFeedback, setLookupFeedback] = useState<string>('');
  const [focusPoint, setFocusPoint] = useState<FocusIndicator | null>(null);
  const [textBoxes, setTextBoxes] = useState<DetectedTextBox[]>([]);

  // Photo / manual test state (for desktop or gallery photo import)
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string>('');
  const [manualBarcodeInput, setManualBarcodeInput] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const photoImgRef = useRef<HTMLImageElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const engineRef = useRef<LocalBarcodeEngine | null>(null);
  const lastBarcodeRef = useRef<string>('');
  const anccInFlightRef = useRef<string>('');
  const visionInFlightRef = useRef<boolean>(false);
  const aiKeyMissingRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const hintTimerRef = useRef<number | null>(null);
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;

  // Multi-frame voting buffers to stabilize continuous OCR reads
  const votersRef = useRef({
    name: new MultiFrameVoter(),
    shelfLife: new MultiFrameVoter(),
    productionDate: new MultiFrameVoter(),
    expiryDate: new MultiFrameVoter(),
  });

  const flashHint = useCallback((text: string, durationMs = 2800) => {
    setHintText(text);
    if (hintTimerRef.current) {
      window.clearTimeout(hintTimerRef.current);
    }
    hintTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setHintText(DEFAULT_HINT);
      }
    }, durationMs);
  }, []);

  const resetAllVoters = useCallback(() => {
    votersRef.current.name.reset();
    votersRef.current.shelfLife.reset();
    votersRef.current.productionDate.reset();
    votersRef.current.expiryDate.reset();
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
    setTorchOn(false);
  }, []);

  // Start rear fullscreen camera
  const startCamera = useCallback(async () => {
    setCameraError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('当前浏览器不支持相机调用，请切换右上角「照片」模式识图或输入条码测试');
      setMode('photo');
      return;
    }

    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });

      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setCameraReady(true);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '相机权限被拒绝或无可用摄像头';
      setCameraError(`无法打开相机（${msg}），已自动切换至照片与条码模式`);
      setMode('photo');
    }
  }, [stopCamera]);

  useEffect(() => {
    mountedRef.current = true;
    engineRef.current = new LocalBarcodeEngine();

    if (mode === 'camera') {
      void startCamera();
    } else {
      stopCamera();
    }

    return () => {
      mountedRef.current = false;
      stopCamera();
      if (hintTimerRef.current) {
        window.clearTimeout(hintTimerRef.current);
      }
    };
  }, [mode, startCamera, stopCamera]);

  // Capture current video or uploaded photo as compressed base64 JPEG
  const captureCurrentFrameBase64 = useCallback(
    (maxEdge = 840, quality = 0.78): { base64: string; dataUrl: string } | null => {
      if (!captureCanvasRef.current) {
        captureCanvasRef.current = document.createElement('canvas');
      }
      const canvas = captureCanvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      if (mode === 'camera' && videoRef.current && videoRef.current.readyState >= 2) {
        const vw = videoRef.current.videoWidth;
        const vh = videoRef.current.videoHeight;
        if (!vw || !vh) return null;
        const scale = Math.min(1, maxEdge / Math.max(vw, vh));
        canvas.width = Math.round(vw * scale);
        canvas.height = Math.round(vh * scale);
        ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        return { base64: dataUrl.split(',')[1] || '', dataUrl };
      }

      if (mode === 'photo' && photoImgRef.current && photoImgRef.current.naturalWidth > 0) {
        const nw = photoImgRef.current.naturalWidth;
        const nh = photoImgRef.current.naturalHeight;
        const scale = Math.min(1, maxEdge / Math.max(nw, nh));
        canvas.width = Math.round(nw * scale);
        canvas.height = Math.round(nh * scale);
        ctx.drawImage(photoImgRef.current, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        return { base64: dataUrl.split(',')[1] || '', dataUrl };
      }

      return null;
    },
    [mode]
  );

  /**
   * Leg 2: Barcode lookup pipeline with 3-tier fallback:
   * 1. Local Barcode Memory -> instant hit
   * 2. ANCC GTIN lookup (3.5s timeout, no retry, numeric >= 8 only)
   * 3. Explicit error feedback + ready for AI Vision fallback / manual input
   */
  const resolveBarcodeProduct = useCallback(
    async (code: string, format: string, lookupEligible: boolean, forceRemote = false) => {
      // Non-numeric / QR / URL -> accept code, never query ANCC
      if (!lookupEligible) {
        setLookupFeedback('识别到二维码/非商品条码，不查商品库');
        flashHint('已识别非商品码（不查库）');
        return;
      }

      // Tier 1: Local barcode memory (instant hit)
      if (!forceRemote) {
        const mem = lookupLocalBarcodeMemory(code);
        if (mem) {
          setLookupFeedback('命中本地条码记忆（秒出）');
          flashHint('已命中本地条码记忆');
          setFields((prev) => {
            const nextShelf = prev.shelfLife || mem.shelfLife || '';
            const reconciled = reconcileDateFields({
              productionDate: prev.productionDate,
              shelfLife: nextShelf,
              expiryDate: prev.expiryDate,
            });
            return {
              ...prev,
              barcode: code,
              barcodeFormat: format,
              name: mem.name,
              brand: mem.brand || prev.brand,
              spec: mem.spec || prev.spec,
              category: mem.category || prev.category,
              nameSource: 'memory',
              ...reconciled,
            };
          });
          return;
        }
      }

      if (anccInFlightRef.current === code && !forceRemote) return;
      anccInFlightRef.current = code;
      setBusyFields((prev) => ({ ...prev, name: true }));
      setLookupFeedback('正在查询商品库...');

      try {
        const res = await lookupProductByGtin(code);
        if (!mountedRef.current) return;
        // Guard against stale async reply after user switched to a new product
        if (lastBarcodeRef.current && lastBarcodeRef.current !== code) return;

        if (res.found && res.displayName) {
          const mappedCategory = mapRawCategory(res.product?.category || '');
          upsertBarcodeMemory({
            barcode: code,
            name: res.displayName,
            brand: res.product?.brand,
            spec: res.product?.spec,
            category: mappedCategory,
            source: 'ancc',
            companyName: res.company?.name,
          });

          setFields((prev) => ({
            ...prev,
            barcode: code,
            barcodeFormat: format,
            name: res.displayName || prev.name,
            brand: res.product?.brand || prev.brand,
            spec: res.product?.spec || prev.spec,
            category: mappedCategory,
            nameSource: 'ancc',
          }));
          setLookupFeedback('');
          flashHint(`商品库查到：${res.displayName.slice(0, 14)}${res.displayName.length > 14 ? '…' : ''}`);
        } else {
          // Tier 2 / 3 explicit feedback (never fail silently)
          const msg = res.message || '商品库没收录该条码';
          setLookupFeedback(msg);
          flashHint(msg, 3600);
        }
      } finally {
        if (anccInFlightRef.current === code) {
          anccInFlightRef.current = '';
        }
        if (mountedRef.current) {
          setBusyFields((prev) => ({ ...prev, name: false }));
        }
      }
    },
    [flashHint]
  );

  /**
   * Handle newly decoded barcode:
   * - Same code -> cached, do not re-trigger or wipe fields
   * - New code -> clear previous item fields, reset voters, start lookup
   */
  const handleBarcodeDetected = useCallback(
    (code: string, format: string, lookupEligible: boolean) => {
      if (!code) return;

      // Same barcode cached: ignore duplicate triggers
      if (lastBarcodeRef.current === code) {
        return;
      }

      // Barcode changed -> switched to a new product: clear old fields & voters
      const switchedItem = Boolean(lastBarcodeRef.current && lastBarcodeRef.current !== code);
      lastBarcodeRef.current = code;

      if (switchedItem) {
        resetAllVoters();
        setTextBoxes([]);
        setFields({
          barcode: code,
          barcodeFormat: format,
          name: '',
          brand: '',
          spec: '',
          shelfLife: '',
          productionDate: '',
          expiryDate: '',
          category: '食品饮料',
        });
      } else {
        setFields((prev) => ({
          ...prev,
          barcode: code,
          barcodeFormat: format,
        }));
      }

      void resolveBarcodeProduct(code, format, lookupEligible);
    },
    [resetAllVoters, resolveBarcodeProduct]
  );

  /**
   * Run AI Vision OCR on current frame (for continuous live refresh, field-level re-recognition, or Tier-3 fallback)
   */
  const runVisionRecognition = useCallback(
    async (targetField: 'all' | ScanFieldKey, options?: { silent?: boolean; forceOverwrite?: boolean }) => {
      if (options?.silent && (visionInFlightRef.current || aiKeyMissingRef.current)) return;

      // Silent live loop uses 1280px for balanced speed; manual re-recognition & AI fallback use 1920px for sharp dot-matrix dates
      const maxEdge = options?.silent ? 1280 : 1920;
      const jpegQuality = options?.silent ? 0.85 : 0.9;
      const frame = captureCurrentFrameBase64(maxEdge, jpegQuality);
      if (!frame || !frame.base64) {
        if (!options?.silent) {
          flashHint('暂无可识别画面，请对准包装或上传照片');
        }
        return;
      }

      visionInFlightRef.current = true;
      if (!options?.silent) {
        setBusyFields((prev) => ({ ...prev, [targetField]: true }));
      }

      try {
        const res = await recognizePackagingFrame({
          imageBase64: frame.base64,
          mimeType: 'image/jpeg',
          targetField,
        });

        if (!mountedRef.current) return;

        if (!res.ok || !res.data) {
          if (res.error && res.error.includes('密钥')) {
            aiKeyMissingRef.current = true;
          }
          if (!options?.silent && res.error) {
            setLookupFeedback(res.error);
            flashHint(res.error, 4000);
          }
          return;
        }
        aiKeyMissingRef.current = false;

        const d = res.data;

        if (Array.isArray(d.textBoxes) && d.textBoxes.length > 0) {
          setTextBoxes(
            d.textBoxes.filter(
              (tb) => Array.isArray(tb.box) && tb.box.length === 4 && typeof tb.text === 'string' && tb.text.trim()
            )
          );
        }

        // If AI spotted a valid barcode and we don't have one (or user re-recognized barcode)
        if (d.barcode && (targetField === 'barcode' || !fieldsRef.current.barcode)) {
          const evalCode = evaluateDecodedCode(d.barcode, 'EAN-13');
          if (evalCode.accepted) {
            if (targetField === 'barcode') {
              lastBarcodeRef.current = '';
            }
            handleBarcodeDetected(evalCode.code, evalCode.format, evalCode.lookupEligible);
          }
        }

        const normShelf = d.shelfLife ? parseShelfLife(d.shelfLife)?.label || d.shelfLife : '';
        const normProd = d.productionDate ? normalizeDetectedDate(d.productionDate, 'production') : '';
        const normExp = d.expiryDate ? normalizeDetectedDate(d.expiryDate, 'expiry') : '';

        setFields((prev) => {
          let nextName = prev.name;
          let nextBrand = prev.brand;
          let nextSpec = prev.spec;
          let nextNameSource = prev.nameSource;
          let nextShelf = prev.shelfLife;
          let nextProd = prev.productionDate;
          let nextExp = prev.expiryDate;
          let nextCategory = prev.category;

          if (targetField === 'name' || targetField === 'all') {
            if (d.name) {
              const shouldReplaceName =
                options?.forceOverwrite ||
                targetField === 'name' ||
                (!prev.name && prev.nameSource !== 'ancc' && prev.nameSource !== 'memory');
              if (shouldReplaceName) {
                nextName = options?.forceOverwrite ? d.name : votersRef.current.name.vote(d.name);
                nextBrand = d.brand || nextBrand;
                nextSpec = d.spec || nextSpec;
                nextNameSource = 'ai';
              }
            }
          }

          if (targetField === 'shelfLife' || targetField === 'all') {
            if (normShelf) {
              nextShelf = options?.forceOverwrite
                ? normShelf
                : votersRef.current.shelfLife.vote(normShelf);
            }
          }

          if (targetField === 'productionDate' || targetField === 'all') {
            if (normProd) {
              nextProd = options?.forceOverwrite
                ? normProd
                : votersRef.current.productionDate.vote(normProd);
            }
          }

          if (targetField === 'expiryDate' || targetField === 'all') {
            if (normExp) {
              nextExp = options?.forceOverwrite
                ? normExp
                : votersRef.current.expiryDate.vote(normExp);
            }
          }

          if (d.category) {
            nextCategory = mapRawCategory(d.category);
          }

          // Reconcile missing date field if any 2 of {productionDate, shelfLife, expiryDate} are available
          const reconciled = reconcileDateFields({
            productionDate: nextProd,
            shelfLife: nextShelf,
            expiryDate: nextExp,
          });

          return {
            ...prev,
            name: nextName,
            brand: nextBrand,
            spec: nextSpec,
            nameSource: nextNameSource,
            category: nextCategory,
            ...reconciled,
          };
        });

        if (!options?.silent) {
          const foundAny = Boolean(d.barcode || d.name || normShelf || normProd || normExp);
          flashHint(foundAny ? (d.note || '识别已更新') : '画面中未检测到清晰信息，请靠近对焦');
        }
      } finally {
        visionInFlightRef.current = false;
        if (mountedRef.current && !options?.silent) {
          setBusyFields((prev) => ({ ...prev, [targetField]: false }));
        }
      }
    },
    [captureCurrentFrameBase64, flashHint, handleBarcodeDetected]
  );

  // Continuous fast local barcode decoding loop (runs every ~90ms while camera is active)
  useEffect(() => {
    if (mode !== 'camera' || !cameraReady) return;

    let cancelled = false;
    let timerId: number | null = null;

    const tick = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      const engine = engineRef.current;
      if (video && engine && video.readyState >= 2) {
        try {
          const decoded = await engine.decodeVideoFrame(video);
          if (decoded && !cancelled) {
            handleBarcodeDetected(decoded.code, decoded.format, decoded.lookupEligible);
          }
        } catch {
          // Ignore single-frame decode errors
        }
      }
      if (!cancelled) {
        timerId = window.setTimeout(tick, 90);
      }
    };

    timerId = window.setTimeout(tick, 120);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [mode, cameraReady, handleBarcodeDetected]);

  // Continuous live packaging OCR loop (updates missing fields every ~2.2s without shutter)
  useEffect(() => {
    if (mode !== 'camera' || !cameraReady) return;

    const intervalId = window.setInterval(() => {
      const f = fieldsRef.current;
      const allCoreFilled = Boolean(f.name && f.shelfLife && f.productionDate && f.expiryDate);
      if (allCoreFilled || visionInFlightRef.current) return;
      void runVisionRecognition('all', { silent: true });
    }, 2200);

    // Quick first pass after camera settles (500ms)
    const initialTimer = window.setTimeout(() => {
      if (!visionInFlightRef.current) {
        void runVisionRecognition('all', { silent: true });
      }
    }, 650);

    return () => {
      window.clearInterval(intervalId);
      window.clearTimeout(initialTimer);
    };
  }, [mode, cameraReady, runVisionRecognition]);

  // Tap-to-focus on live camera viewport
  const handleViewportTap = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
      if (mode !== 'camera') return;
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      setFocusPoint({ x, y, id: Date.now() });

      const track = streamRef.current?.getVideoTracks()[0];
      if (track) {
        try {
          const caps = track.getCapabilities ? (track.getCapabilities() as Record<string, unknown>) : {};
          const constraints: Record<string, unknown> = {};
          if (caps.focusMode) {
            constraints.focusMode = 'single-shot';
          }
          if (caps.pointsOfInterest) {
            constraints.pointsOfInterest = [
              { x: Math.max(0, Math.min(1, x / rect.width)), y: Math.max(0, Math.min(1, y / rect.height)) },
            ];
          }
          if (Object.keys(constraints).length > 0) {
            await track.applyConstraints({ advanced: [constraints as MediaTrackConstraintSet] });
          }
        } catch {
          // Silently ignore unsupported camera focus APIs
        }
      }

      flashHint('已定位对焦，正在识别...', 1600);
      if (!visionInFlightRef.current) {
        void runVisionRecognition('all', { silent: true });
      }
    },
    [mode, flashHint, runVisionRecognition]
  );

  // Flashlight / Torch toggle
  const handleToggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) {
      flashHint('当前模式无可用闪光灯');
      return;
    }
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
      flashHint(next ? '闪光灯已开启' : '闪光灯已关闭', 1400);
    } catch {
      flashHint('当前设备或浏览器不支持闪光灯控制', 2200);
    }
  }, [torchOn, flashHint]);

  // Field-level re-recognition ("每个字段右边有「重新识别」")
  const handleReRecognizeField = useCallback(
    async (fieldKey: ScanFieldKey) => {
      if (fieldKey === 'barcode') {
        lastBarcodeRef.current = '';
        engineRef.current?.resetSession();
        setFields((prev) => ({ ...prev, barcode: '', barcodeFormat: '' }));
        setLookupFeedback('');
        flashHint('请将条形码对准画面...');

        if (mode === 'photo' && photoImgRef.current && engineRef.current) {
          setBusyFields((prev) => ({ ...prev, barcode: true }));
          const decoded = await engineRef.current.decodeImageElement(photoImgRef.current);
          setBusyFields((prev) => ({ ...prev, barcode: false }));
          if (decoded) {
            handleBarcodeDetected(decoded.code, decoded.format, decoded.lookupEligible);
            return;
          }
        }
        await runVisionRecognition('barcode', { forceOverwrite: true });
        return;
      }

      if (fieldKey === 'name') {
        votersRef.current.name.reset();
        setFields((prev) => ({ ...prev, name: '', nameSource: undefined }));

        // If we have a numeric barcode, re-query ANCC first; if ANCC fails or no barcode, use AI vision
        const currentBarcode = fieldsRef.current.barcode;
        if (currentBarcode && /^\d{8,14}$/.test(currentBarcode)) {
          await resolveBarcodeProduct(currentBarcode, fieldsRef.current.barcodeFormat || 'EAN-13', true, true);
          if (fieldsRef.current.name) return;
        }
        await runVisionRecognition('name', { forceOverwrite: true });
        return;
      }

      // Clear specific date/shelf-life voter & re-recognize ONLY that field
      votersRef.current[fieldKey].reset();
      setFields((prev) => ({ ...prev, [fieldKey]: '' }));
      await runVisionRecognition(fieldKey, { forceOverwrite: true });
    },
    [mode, flashHint, handleBarcodeDetected, resolveBarcodeProduct, runVisionRecognition]
  );

  // Handle photo upload in Photo mode
  const handlePhotoFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file || !file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => {
        const url = typeof reader.result === 'string' ? reader.result : '';
        if (!url || !url.startsWith('data:image/')) return;
        lastBarcodeRef.current = '';
        resetAllVoters();
        setTextBoxes([]);
        setLookupFeedback('');
        setFields({
          barcode: '',
          barcodeFormat: '',
          name: '',
          brand: '',
          spec: '',
          shelfLife: '',
          productionDate: '',
          expiryDate: '',
          category: '食品饮料',
        });
        setUploadedPhotoUrl(url);
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    },
    [resetAllVoters]
  );

  // Auto-scan uploaded photo when image loads
  const handleUploadedPhotoLoad = useCallback(async () => {
    const img = photoImgRef.current;
    if (!img) return;
    if (engineRef.current) {
      const decoded = await engineRef.current.decodeImageElement(img);
      if (decoded) {
        handleBarcodeDetected(decoded.code, decoded.format, decoded.lookupEligible);
      }
    }
    await runVisionRecognition('all', { forceOverwrite: false });
  }, [handleBarcodeDetected, runVisionRecognition]);

  // Manual GTIN test helper in Photo/Desktop mode
  const handleManualBarcodeSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const raw = manualBarcodeInput.trim();
      if (!raw) return;
      const evalRes = evaluateDecodedCode(raw, /^\d{13}$/.test(raw) ? 'EAN-13' : 'CODE-128');
      if (!evalRes.accepted) {
        flashHint('纯数字条码需至少 8 位且校验位合法');
        return;
      }
      lastBarcodeRef.current = '';
      handleBarcodeDetected(evalRes.code, evalRes.format, evalRes.lookupEligible);
    },
    [manualBarcodeInput, flashHint, handleBarcodeDetected]
  );

  // Save current live fields -> transition to「确认物品信息」page
  const handleConfirmSave = useCallback(() => {
    const snapshot = captureCurrentFrameBase64(480, 0.72);
    onSaveDraft({
      barcode: fields.barcode,
      barcodeFormat: fields.barcodeFormat,
      name: fields.name,
      brand: fields.brand,
      spec: fields.spec,
      shelfLife: fields.shelfLife,
      productionDate: fields.productionDate,
      expiryDate: fields.expiryDate,
      category: fields.category,
      location: '常温橱柜',
      quantity: 1,
      opened: false,
      notes: '',
      imageDataUrl: snapshot?.dataUrl || uploadedPhotoUrl || undefined,
      nameSource: fields.nameSource,
    });
  }, [captureCurrentFrameBase64, fields, onSaveDraft, uploadedPhotoUrl]);

  return (
    <div className="fixed inset-0 z-50 bg-black text-white select-none overflow-hidden">
      {/* Fullscreen Borderless Live Camera or Photo Canvas (No white frame, no dark mask) */}
      {mode === 'camera' ? (
        <div
          className="absolute inset-0 cursor-crosshair"
          onClick={handleViewportTap}
          role="presentation"
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover"
          />

          {/* Tap-to-focus indicator */}
          {focusPoint && (
            <div
              key={focusPoint.id}
              className="pointer-events-none absolute w-16 h-16 rounded-full border-2 border-[#38BDF8] shadow-[0_0_0_1px_rgba(0,0,0,0.4)] animate-focus-ring"
              style={{ left: focusPoint.x, top: focusPoint.y }}
            />
          )}
        </div>
      ) : (
        <div className="absolute inset-0 bg-[#0D1117] flex flex-col items-center justify-start pt-16 pb-[230px] px-4 overflow-y-auto">
          {uploadedPhotoUrl ? (
            <div className="relative max-w-md w-full rounded-2xl overflow-hidden bg-black/50 border border-white/10">
              <img
                ref={photoImgRef}
                src={uploadedPhotoUrl}
                alt="待识别包装图片"
                onLoad={handleUploadedPhotoLoad}
                className="w-full max-h-[42vh] object-contain mx-auto"
              />
              {/* On-screen text bounding boxes on photo */}
              {showTextBoxes &&
                textBoxes.map((tb, idx) => {
                  const [ymin, xmin, ymax, xmax] = tb.box;
                  return (
                    <div
                      key={`${tb.field}-${idx}`}
                      className="pointer-events-none absolute border border-[#38BDF8] bg-[#38BDF8]/15 rounded-sm"
                      style={{
                        top: `${ymin / 10}%`,
                        left: `${xmin / 10}%`,
                        height: `${Math.max(2, (ymax - ymin) / 10)}%`,
                        width: `${Math.max(4, (xmax - xmin) / 10)}%`,
                      }}
                    >
                      <span className="absolute -top-5 left-0 whitespace-nowrap bg-[#0B1220]/85 text-[#7DD3FC] text-[10px] px-1.5 py-0.5 rounded">
                        {tb.label}
                      </span>
                    </div>
                  );
                })}
            </div>
          ) : (
            <div className="max-w-md w-full rounded-2xl bg-white/[0.06] border border-white/10 p-5 text-center space-y-4 mt-2">
              {cameraError && (
                <p className="text-xs text-amber-300/95 leading-relaxed">{cameraError}</p>
              )}
              <div className="space-y-1.5">
                <p className="text-base font-semibold text-white">上传包装照片或输入条码测试</p>
                <p className="text-xs text-white/65 leading-relaxed">
                  支持本地条码解码、ANCC 商品库查询、本地记忆秒出与 AI 视觉识别喷码日期
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#1677FF] hover:bg-[#2B85FF] text-white text-sm font-medium transition-colors whitespace-nowrap"
                >
                  <Upload className="w-4 h-4" />
                  选择包装照片
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManualBarcodeInput('6956553401228');
                    lastBarcodeRef.current = '';
                    handleBarcodeDetected('6956553401228', 'EAN-13', true);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-sm font-medium transition-colors whitespace-nowrap"
                >
                  试扫示例条码
                </button>
              </div>
            </div>
          )}

          {/* Quick GTIN test bar + re-upload button */}
          <form
            onSubmit={handleManualBarcodeSubmit}
            className="max-w-md w-full mt-3 flex items-center gap-2"
          >
            <input
              type="text"
              inputMode="numeric"
              value={manualBarcodeInput}
              onChange={(e) => setManualBarcodeInput(e.target.value)}
              placeholder="输入 8-13 位商品条码查 ANCC..."
              className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-white/10 border border-white/15 text-sm text-white placeholder:text-white/45 font-mono-tabular focus:outline-none focus:border-[#38BDF8]"
            />
            <button
              type="submit"
              className="min-h-[44px] px-4 rounded-xl bg-white/15 hover:bg-white/25 text-white text-sm font-medium whitespace-nowrap transition-colors"
            >
              查码
            </button>
            {uploadedPhotoUrl && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] px-3 rounded-xl bg-white/10 hover:bg-white/20 text-white text-sm whitespace-nowrap transition-colors"
                aria-label="更换照片"
              >
                <Upload className="w-4 h-4" />
              </button>
            )}
          </form>
        </div>
      )}

      {/* Hidden file input for photo mode */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handlePhotoFileChange}
        className="hidden"
      />

      {/* Live On-Screen Text Bounding Boxes Overlay in Camera Mode (Spec Section 4 #3) */}
      {mode === 'camera' && showTextBoxes && textBoxes.length > 0 && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {textBoxes.map((tb, idx) => {
            const [ymin, xmin, ymax, xmax] = tb.box;
            return (
              <div
                key={`${tb.field}-${idx}`}
                className="absolute border border-[#38BDF8]/90 bg-[#38BDF8]/12 rounded-sm transition-all duration-200"
                style={{
                  top: `${ymin / 10}%`,
                  left: `${xmin / 10}%`,
                  height: `${Math.max(2, (ymax - ymin) / 10)}%`,
                  width: `${Math.max(5, (xmax - xmin) / 10)}%`,
                }}
              >
                <span className="absolute -top-5 left-0 whitespace-nowrap bg-black/75 text-[#7DD3FC] text-[11px] font-medium px-1.5 py-0.5 rounded">
                  {tb.label}: {tb.text.slice(0, 14)}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Top Overlay Controls (Faithful to screenshot: left circular close X, right mode pill) */}
      <div className="pointer-events-none fixed top-0 left-0 right-0 z-20 flex items-center justify-between px-4 pt-safe">
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭扫描"
          className="pointer-events-auto w-11 h-11 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-sm flex items-center justify-center text-white transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="pointer-events-auto flex items-center gap-2">
          {/* Optional on-screen text box toggle */}
          <button
            type="button"
            onClick={() => setShowTextBoxes((v) => !v)}
            className={`min-h-[40px] px-3 rounded-full backdrop-blur-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              showTextBoxes
                ? 'bg-black/55 text-[#7DD3FC] border border-[#38BDF8]/40'
                : 'bg-black/40 text-white/75 border border-white/10'
            }`}
            title="显示或隐藏画面文字识别框"
          >
            <ScanText className="w-3.5 h-3.5" />
            <span>文字框</span>
          </button>

          {/* Top-right segmented mode switch matching screenshot */}
          <div className="flex items-center p-1 rounded-full bg-white/85 backdrop-blur-md text-[#111827] shadow-sm">
            <button
              type="button"
              onClick={() => setMode('camera')}
              className={`min-h-[34px] px-3 rounded-full flex items-center gap-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'camera' ? 'bg-[#111827] text-white' : 'text-[#4B5563] hover:text-[#111827]'
              }`}
              aria-label="实时相机扫描"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>相机</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('photo')}
              className={`min-h-[34px] px-3 rounded-full flex items-center gap-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'photo' ? 'bg-[#111827] text-white' : 'text-[#4B5563] hover:text-[#111827]'
              }`}
              aria-label="照片或条码测试模式"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>照片</span>
            </button>
          </div>
        </div>
      </div>

      {/* Compact Bottom Stack: Single slim control strip + low-profile collapsible 5-field panel */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex flex-col items-center pb-safe px-3">
        {/* Single slim horizontal bar: Flashlight + Hint + AI Fallback (keeps >70% camera view unobstructed) */}
        <div className="pointer-events-auto w-full max-w-lg flex items-center justify-between gap-2 mb-1.5">
          {mode === 'camera' ? (
            <button
              type="button"
              onClick={handleToggleTorch}
              aria-label={torchOn ? '关闭闪光灯' : '开启闪光灯'}
              className={`w-9 h-9 shrink-0 rounded-full backdrop-blur-md flex items-center justify-center transition-colors ${
                torchOn
                  ? 'bg-amber-400/90 text-[#111827]'
                  : 'bg-black/50 hover:bg-black/65 text-white'
              }`}
            >
              {torchOn ? <Flashlight className="w-4 h-4" /> : <FlashlightOff className="w-4 h-4" />}
            </button>
          ) : (
            <span className="w-2 shrink-0" />
          )}

          <div className="min-w-0 flex-1 flex justify-center">
            <div className="max-w-full rounded-full bg-black/55 backdrop-blur-md px-3 py-1 text-center">
              <p className="text-[11px] text-white/95 truncate">
                {lookupFeedback || hintText}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(busyFields.all)}
            onClick={() => void runVisionRecognition('all', { forceOverwrite: true })}
            className="h-9 px-3 shrink-0 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-md text-white/95 text-[11px] font-medium inline-flex items-center gap-1 border border-white/15 transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {busyFields.all ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#38BDF8]" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-[#38BDF8]" />
            )}
            <span>{busyFields.all ? '识别中' : 'AI 识别'}</span>
          </button>
        </div>

        {/* Compact Translucent Black 5-Field Panel (Collapsible for maximum unobstructed framing) */}
        <div className="pointer-events-auto w-full max-w-lg rounded-2xl bg-black/70 backdrop-blur-md px-3.5 pt-2.5 pb-2 shadow-2xl border border-white/[0.08]">
          {!panelCollapsed && (
            <div className="space-y-1">
              {FIELD_ROWS.map(({ key, label }) => {
                const value = fields[key];
                const isBusy = Boolean(busyFields[key] || busyFields.all);

                return (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 min-h-[24px]"
                  >
                    <div className="flex items-baseline gap-1 min-w-0 flex-1">
                      <span className="text-[13px] text-white/85 shrink-0 font-normal">
                        {label}：
                      </span>
                      {value ? (
                        <span
                          className={`text-[13px] text-white font-medium truncate ${
                            key === 'barcode' || key === 'productionDate' || key === 'expiryDate'
                              ? 'font-mono-tabular'
                              : ''
                          }`}
                          title={value}
                        >
                          {value}
                        </span>
                      ) : (
                        <span className="text-[13px] text-white/45 truncate">
                          {isBusy ? '识别中...' : '等待识别...'}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleReRecognizeField(key)}
                      className="shrink-0 h-6 px-2 rounded-md text-[11px] text-white/75 hover:text-white hover:bg-white/10 inline-flex items-center gap-1 transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      {isBusy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3 h-3" />
                      )}
                      <span>重新识别</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Compact Bottom Bar: Collapse toggle + Primary Blue Save CTA */}
          <div
            className={`flex items-center gap-2 ${
              panelCollapsed ? '' : 'mt-2 pt-1.5 border-t border-white/10'
            }`}
          >
            <button
              type="button"
              onClick={() => setPanelCollapsed((c) => !c)}
              className="h-9 px-2 rounded-lg text-xs text-white/70 hover:text-white hover:bg-white/10 inline-flex items-center gap-0.5 shrink-0 transition-colors whitespace-nowrap"
              aria-label={panelCollapsed ? '展开识别字段' : '收起识别字段'}
            >
              {panelCollapsed ? (
                <>
                  <ChevronUp className="w-4 h-4" />
                  <span>展开</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-4 h-4" />
                  <span>收起</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleConfirmSave}
              className="flex-1 h-9 rounded-lg text-[#2F88FF] hover:text-[#5EA4FF] hover:bg-white/[0.06] active:scale-[0.99] text-[15px] font-semibold tracking-wide transition-all flex items-center justify-center whitespace-nowrap"
            >
              已完成识别，保存当前信息
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
