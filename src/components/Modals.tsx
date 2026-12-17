import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Download,
  MapPin,
  QrCode,
  Send,
  Share2,
  X,
} from 'lucide-react';
import type {
  ConfirmDialogConfig,
  GuardGpsPopupState,
  VisitorRecord,
} from '../types/swagat';
import {
  displayIndianMobile,
  formatTimeLabel,
  isValidIndianMobile,
  normalizeIndianMobile,
} from '../utils/formatters';
import { normalizeAppName } from '../utils/branding';
import {
  copyQrPassImage,
  generateQrDataUrl,
  shareQrPassImage,
  type GeneratedQrPassCard,
} from '../utils/qrPassCard';

/* 1. Digital Zone Pass Modal */
export const PassModal: React.FC<{
  visitor: VisitorRecord | null;
  appName?: string;
  logoDataUrl?: string;
  onClose: () => void;
}> = ({ visitor, appName = 'Swagat', logoDataUrl, onClose }) => {
  const cleanAppName = normalizeAppName(appName);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    if (!visitor) {
      setQrDataUrl('');
      return;
    }
    generateQrDataUrl({
      otp: visitor.passCode || '0000',
      guestName: visitor.visitorName,
      destination: visitor.destination,
      zone: visitor.zone,
      appName: cleanAppName,
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [visitor, cleanAppName]);

  if (!visitor) return null;
  const isOffice = visitor.zone === 'OFFICE';
  return (
    <div className="fixed inset-0 bg-slate-950/70 dark:bg-slate-950/85 backdrop-blur-sm z-50 flex items-center justify-center p-5">
      <div
        className={`w-full max-w-sm bg-white dark:bg-slate-900 rounded-3xl overflow-hidden shadow-2xl border-4 ${
          isOffice
            ? 'border-blue-600 dark:border-blue-500'
            : 'border-emerald-600 dark:border-emerald-500'
        }`}
      >
        <div
          className={`${
            isOffice
              ? 'bg-blue-600 dark:bg-blue-700'
              : 'bg-emerald-600 dark:bg-emerald-700'
          } text-white p-5 text-center relative`}
        >
          {logoDataUrl && (
            <img
              src={logoDataUrl}
              alt={cleanAppName}
              className="w-9 h-9 rounded-xl bg-white/95 object-contain p-1 mx-auto mb-2 shadow-sm"
            />
          )}
          <p className="text-sm font-bold uppercase tracking-widest opacity-90">
            {cleanAppName} · Authorized Pass
          </p>
          <h3 className="text-lg font-extrabold mt-0.5">
            {isOffice ? 'CORPORATE OFFICE' : 'RESIDENTIAL WING'}
          </h3>
        </div>
        <div className="p-5 text-center space-y-3">
          <div className="inline-flex items-center justify-center w-36 h-36 rounded-2xl bg-white border-2 border-slate-200 dark:border-slate-700 p-2 mx-auto shadow-sm">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR Code for ${visitor.visitorName}`}
                className="w-full h-full object-contain rounded-lg"
              />
            ) : (
              <QrCode className="w-16 h-16 text-slate-800" />
            )}
          </div>
          <div>
            <h4 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {visitor.visitorName}
            </h4>
            <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
              {visitor.visitorType}
              {visitor.vehicleNumber ? ` · ${visitor.vehicleNumber}` : ''}
            </p>
          </div>
          <div className="bg-slate-50 dark:bg-slate-800/80 rounded-2xl p-3 border border-slate-200 dark:border-slate-700 text-sm space-y-1">
            <p className="text-slate-500 dark:text-slate-400">
              Destination:{' '}
              <strong className="text-slate-800 dark:text-slate-100">
                {visitor.destination}
              </strong>
            </p>
            <p className="text-slate-500 dark:text-slate-400 font-mono-tabular">
              Pass OTP:{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {visitor.passCode}
              </strong>{' '}
              · <span>{formatTimeLabel(visitor.timeLabel, visitor.createdAt)}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm py-3 rounded-xl transition"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

/* 2. Unified Confirmation Modal */
export const ConfirmActionModal: React.FC<{
  config: ConfirmDialogConfig | null;
  onClose: () => void;
}> = ({ config, onClose }) => {
  const [typedConfirm, setTypedConfirm] = useState('');

  useEffect(() => {
    setTypedConfirm('');
  }, [config]);

  if (!config) return null;

  const requiredText = config.requiredText?.trim() || '';
  const isConfirmDisabled =
    Boolean(requiredText) &&
    typedConfirm.trim().toLowerCase() !== requiredText.toLowerCase();

  return (
    <div className="fixed inset-0 bg-slate-950/70 dark:bg-slate-950/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 shadow-2xl space-y-3.5 text-center">
        <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div>
          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">
            {config.title}
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
            {config.message}
          </p>
        </div>
        {requiredText && (
          <div className="space-y-1.5 text-left">
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200">
              Type &quot;{requiredText}&quot; to confirm
            </label>
            <input
              type="text"
              value={typedConfirm}
              onChange={(e) => setTypedConfirm(e.target.value)}
              placeholder={requiredText}
              aria-label={`Type ${requiredText} to confirm`}
              autoComplete="off"
              className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-rose-500"
            />
          </div>
        )}
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm py-3 rounded-xl transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isConfirmDisabled}
            onClick={async () => {
              if (isConfirmDisabled) return;
              const action = config.onConfirm;
              onClose();
              await action();
            }}
            className="w-full min-h-[44px] bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm py-3 rounded-xl shadow transition"
          >
            {config.confirmLabel || 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* 4. Guard GPS Alert Modal */
export const GuardGpsModal: React.FC<{
  popup: GuardGpsPopupState;
  radiusMeters: number;
  onClose: () => void;
  onRetry: () => void;
}> = ({ popup, radiusMeters, onClose, onRetry }) => {
  if (!popup.open) return null;

  return (
    <div className="fixed inset-0 bg-slate-950/70 dark:bg-slate-950/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 shadow-2xl space-y-3.5 text-center">
        <div
          className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto ${
            popup.reason === 'OUTSIDE'
              ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'
              : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
          }`}
        >
          <MapPin className="w-6 h-6" />
        </div>
        <div>
          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">
            {popup.reason === 'OUTSIDE'
              ? 'Outside Main Gate Threshold'
              : 'Turn On GPS Location'}
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
            {popup.reason === 'OUTSIDE'
              ? `You are currently ${popup.distanceMeters ?? ''}m away from the Main Gate. Please come within ${radiusMeters}m to proceed.`
              : 'GPS is turned off or unavailable. Enable Location Services on your phone and tap Retry GPS.'}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm py-3 rounded-xl transition"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onRetry}
            className="w-full min-h-[44px] bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm py-3 rounded-xl shadow transition"
          >
            Retry GPS
          </button>
        </div>
      </div>
    </div>
  );
};

/* 5. Share Google Access Invite Modal */
export const ShareInviteModal: React.FC<{
  payload: { name: string; email: string; phone?: string; message: string } | null;
  appName?: string;
  onClose: () => void;
  onCopy: () => void;
}> = ({ payload, appName = 'Swagat', onClose, onCopy }) => {
  if (!payload) return null;
  const cleanAppName = normalizeAppName(appName);
  const cleanPhone = normalizeIndianMobile(payload.phone || '');
  const waUrl = isValidIndianMobile(cleanPhone)
    ? `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(payload.message)}`
    : `https://wa.me/?text=${encodeURIComponent(payload.message)}`;

  return (
    <div className="fixed inset-0 bg-slate-950/70 dark:bg-slate-950/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-5 shadow-2xl space-y-3.5">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">
            {cleanAppName} Access Ready
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Invite Modal"
            className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          <strong className="text-slate-900 dark:text-slate-100">{payload.name}</strong> can sign
          in directly with Google ID{' '}
          <strong className="text-blue-700 dark:text-blue-400 break-all">{payload.email}</strong>
          {isValidIndianMobile(cleanPhone) ? ` (${displayIndianMobile(cleanPhone)})` : ''}.
        </p>
        <pre className="bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl p-3 text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">
          {payload.message}
        </pre>
        <div className="grid grid-cols-2 gap-2">
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send WhatsApp</span>
          </a>
          <button
            type="button"
            onClick={onCopy}
            className="min-h-[44px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-sm py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy</span>
          </button>
        </div>
      </div>
    </div>
  );
};

/* 6. Mobile QR Pass Image Preview & WhatsApp Share Modal */
export const QrPassShareModal: React.FC<{
  payload: {
    card: GeneratedQrPassCard;
    visitorName: string;
    phone?: string;
    inviteText: string;
  } | null;
  appName?: string;
  onClose: () => void;
  onShowToast: (msg: string) => void;
}> = ({ payload, appName = 'Swagat', onClose, onShowToast }) => {
  const [sharing, setSharing] = useState(false);

  if (!payload) return null;

  const cleanAppName = normalizeAppName(appName);
  const cleanPhone = normalizeIndianMobile(payload.phone || '');
  const waUrl = isValidIndianMobile(cleanPhone)
    ? `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(payload.inviteText)}`
    : `https://wa.me/?text=${encodeURIComponent(payload.inviteText)}`;

  const handleShareImage = async () => {
    setSharing(true);
    try {
      const result = await shareQrPassImage(payload.card, payload.inviteText, cleanAppName);
      if (result === 'shared') {
        onShowToast('QR Pass image shared!');
      } else if (result === 'copied_and_downloaded') {
        onShowToast('QR Pass downloaded & copied — attach or paste into WhatsApp!');
      } else if (result === 'downloaded') {
        onShowToast('QR Pass PNG downloaded — attach in WhatsApp!');
      }
    } finally {
      setSharing(false);
    }
  };

  const handleCopyImage = async () => {
    const ok = await copyQrPassImage(payload.card);
    onShowToast(
      ok
        ? 'QR Pass image copied! Paste it directly in WhatsApp.'
        : 'Clipboard image copy unavailable here — use Download PNG.'
    );
  };

  return (
    <div className="fixed inset-0 bg-slate-950/75 dark:bg-slate-950/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-4 shadow-2xl space-y-3 max-h-[92dvh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">
              Mobile QR Guest Pass
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">{payload.visitorName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR Pass Preview"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 shadow-inner">
          <img
            src={payload.card.dataUrl}
            alt={`Mobile QR Entry Pass for ${payload.visitorName}`}
            className="w-full h-auto block"
          />
        </div>

        <div className="space-y-2">
          <button
            type="button"
            disabled={sharing}
            onClick={handleShareImage}
            className="w-full min-h-[46px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-sm py-3 px-4 rounded-xl shadow-md shadow-emerald-600/20 flex items-center justify-center gap-2 transition"
          >
            <Share2 className="w-4 h-4" />
            <span>{sharing ? 'Preparing Image...' : 'Share QR Image on WhatsApp'}</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <a
              href={payload.card.dataUrl}
              download={payload.card.fileName}
              onClick={() => onShowToast('Downloading QR Pass PNG...')}
              className="min-h-[44px] bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download PNG</span>
            </a>
            <button
              type="button"
              onClick={handleCopyImage}
              className="min-h-[44px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-sm py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Image</span>
            </button>
          </div>

          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[44px] bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800/70 font-bold text-sm py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Open WhatsApp Chat</span>
          </a>
        </div>
      </div>
    </div>
  );
};
