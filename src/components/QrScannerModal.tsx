import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ImagePlus, QrCode, RefreshCw, X } from 'lucide-react';

import { normalizeAppName } from '../utils/branding';

interface QrScannerModalProps {
  open: boolean;
  appName?: string;
  onClose: () => void;
  onScanOtp: (otp: string) => Promise<void> | void;
}

export function extractSwagatOtpFromQr(rawText: string): string | null {
  const text = (rawText || '').trim();
  if (!text) return null;

  const labeledMatch = text.match(/OTP\s*[-:]\s*(\d{4})\b/i);
  if (labeledMatch) return labeledMatch[1];

  if (/^\d{4}$/.test(text)) return text;

  if (/SWAGAT|SPM\s*NIWAS/i.test(text)) {
    const fallbackMatch = text.match(/\b(\d{4})\b/);
    if (fallbackMatch) return fallbackMatch[1];
  }

  return null;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  appName = 'Swagat',
  onClose,
  onScanOtp,
}) => {
  const cleanAppName = normalizeAppName(appName);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledRef = useRef(false);

  const [cameraStatus, setCameraStatus] = useState<'starting' | 'active' | 'unavailable'>('starting');
  const [statusMessage, setStatusMessage] = useState('Starting rear camera...');
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current) {
      clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleDecodedPayload = useCallback(
    async (rawText: string): Promise<boolean> => {
      const otp = extractSwagatOtpFromQr(rawText);
      if (!otp) {
        setErrorDetail(`QR detected, but it is not a valid ${cleanAppName} Guest Pass.`);
        return false;
      }
      handledRef.current = true;
      stopCamera();
      onClose();
      await onScanOtp(otp);
      return true;
    },
    [cleanAppName, onClose, onScanOtp, stopCamera]
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    let active = true;
    handledRef.current = false;
    setCameraStatus('starting');
    setStatusMessage('Starting rear camera...');
    setErrorDetail(null);

    const startAndScan = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (active) {
          setCameraStatus('unavailable');
          setStatusMessage('Live camera unavailable here. Use the photo button below.');
        }
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }

        if (!active) return;
        setCameraStatus('active');
        setStatusMessage('Point camera at the guest QR pass');

        const scanFrame = async () => {
          if (!active || handledRef.current) return;
          const vid = videoRef.current;
          if (vid && vid.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && vid.videoWidth > 0) {
            const maxDim = 640;
            const scale = Math.min(1, maxDim / Math.max(vid.videoWidth, vid.videoHeight));
            const width = Math.max(1, Math.round(vid.videoWidth * scale));
            const height = Math.max(1, Math.round(vid.videoHeight * scale));

            let canvas = canvasRef.current;
            if (!canvas) {
              canvas = document.createElement('canvas');
              canvasRef.current = canvas;
            }
            if (canvas.width !== width) canvas.width = width;
            if (canvas.height !== height) canvas.height = height;

            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(vid, 0, 0, width, height);
              const imgData = ctx.getImageData(0, 0, width, height);
              const qr = jsQR(imgData.data, width, height, {
                inversionAttempts: 'attemptBoth',
              });
              if (qr?.data) {
                const ok = await handleDecodedPayload(qr.data);
                if (ok || !active) return;
              }
            }
          }
          if (active && !handledRef.current) {
            scanTimerRef.current = setTimeout(scanFrame, 180);
          }
        };

        scanTimerRef.current = setTimeout(scanFrame, 250);
      } catch {
        if (active) {
          setCameraStatus('unavailable');
          setStatusMessage('Camera permission blocked or unavailable. Snap/upload a QR photo below.');
        }
      }
    };

    startAndScan();

    return () => {
      active = false;
      stopCamera();
    };
  }, [open, retryTick, handleDecodedPayload, stopCamera]);

  const handlePhotoFallback = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorDetail(null);
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not load selected image.'));
        el.src = objectUrl;
      });

      const maxDim = 1280;
      const naturalW = img.naturalWidth || img.width;
      const naturalH = img.naturalHeight || img.height;
      const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
      const w = Math.max(1, Math.round(naturalW * scale));
      const h = Math.max(1, Math.round(naturalH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas unavailable');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const qr = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });

      if (!qr?.data) {
        setErrorDetail('No readable QR code found in the photo. Try a clearer shot.');
        return;
      }

      await handleDecodedPayload(qr.data);
    } catch (err) {
      setErrorDetail(err instanceof Error ? err.message : 'Could not scan QR image.');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 bg-slate-950/75 dark:bg-slate-950/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-3xl overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-800">
        <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 px-4 py-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h3 className="text-lg font-bold">Scan Pre-Approved QR Pass</h3>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close QR Scanner"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="relative aspect-square w-full rounded-2xl overflow-hidden bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={`w-full h-full object-cover ${
                cameraStatus === 'active' ? 'opacity-100' : 'opacity-0'
              }`}
            />

            {cameraStatus === 'active' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="w-52 h-52 rounded-2xl border-2 border-blue-400/90 shadow-[0_0_0_9999px_rgba(15,23,42,0.45)]" />
              </div>
            )}

            {cameraStatus !== 'active' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-5 gap-2.5 text-slate-200">
                <Camera className="w-8 h-8 text-blue-300" />
                <p className="text-sm font-medium leading-relaxed">{statusMessage}</p>
                {cameraStatus === 'unavailable' && (
                  <button
                    type="button"
                    onClick={() => setRetryTick((t) => t + 1)}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-sm font-bold transition"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Camera</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {errorDetail && (
            <p className="text-sm font-semibold text-rose-700 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 rounded-xl px-3 py-2 text-center">
              {errorDetail}
            </p>
          )}

          {cameraStatus === 'active' && (
            <p className="text-sm text-slate-500 dark:text-slate-400 text-center font-medium">
              {statusMessage}
            </p>
          )}

          <label className="cursor-pointer w-full min-h-[44px] bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-950/80 text-blue-800 dark:text-blue-200 border border-blue-200 dark:border-blue-800/70 font-bold text-sm py-2.5 px-3 rounded-xl transition flex items-center justify-center gap-2">
            <ImagePlus className="w-4 h-4 shrink-0" />
            <span>Snap / Upload QR Photo</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handlePhotoFallback}
            />
          </label>
        </div>
      </div>
    </div>
  );
};
