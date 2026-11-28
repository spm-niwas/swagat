import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Crown,
  Download,
  MapPin,
  QrCode,
  Send,
  Settings,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  ConfirmDialogConfig,
  GuardGpsPopupState,
  UserSession,
  VisitorRecord,
} from '../types/swagat';
import {
  displayIndianMobile,
  isValidIndianMobile,
  normalizeIndianMobile,
  SUPERADMIN_EMAIL,
} from '../utils/formatters';
import {
  copyQrPassImage,
  generateQrDataUrl,
  shareQrPassImage,
  type GeneratedQrPassCard,
} from '../utils/qrPassCard';

/* 1. Digital Zone Pass Modal */
export const PassModal: React.FC<{
  visitor: VisitorRecord | null;
  logoDataUrl?: string;
  onClose: () => void;
}> = ({ visitor, logoDataUrl, onClose }) => {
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
  }, [visitor]);

  if (!visitor) return null;
  const isOffice = visitor.zone === 'OFFICE';
  return (
    <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-50 flex items-center justify-center p-5">
      <div
        className={`w-full max-w-sm bg-white rounded-3xl overflow-hidden shadow-2xl border-4 ${
          isOffice ? 'border-blue-600' : 'border-emerald-600'
        }`}
      >
        <div
          className={`${
            isOffice ? 'bg-blue-600' : 'bg-emerald-600'
          } text-white p-5 text-center relative`}
        >
          {logoDataUrl && (
            <img
              src={logoDataUrl}
              alt="SPM NIWAS"
              className="w-9 h-9 rounded-xl bg-white/95 object-contain p-1 mx-auto mb-2 shadow-sm"
            />
          )}
          <p className="text-xs font-bold uppercase tracking-widest opacity-90">
            Authorized Zone Pass
          </p>
          <h3 className="text-xl font-extrabold mt-0.5">
            {isOffice ? 'CORPORATE OFFICE' : 'RESIDENTIAL WING'}
          </h3>
        </div>
        <div className="p-5 text-center space-y-3">
          <div className="inline-flex items-center justify-center w-36 h-36 rounded-2xl bg-white border-2 border-slate-200 p-2 mx-auto shadow-sm">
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
            <h4 className="text-lg font-bold text-slate-900">{visitor.visitorName}</h4>
            <p className="text-xs font-semibold text-slate-500">
              {visitor.visitorType}
              {visitor.vehicleNumber ? ` · ${visitor.vehicleNumber}` : ''}
            </p>
          </div>
          <div className="bg-slate-50 rounded-2xl p-3 border border-slate-200/80 text-xs space-y-1">
            <p className="text-slate-500">
              Destination: <strong className="text-slate-800">{visitor.destination}</strong>
            </p>
            <p className="text-slate-500 font-mono-tabular">
              Pass OTP: <strong className="text-slate-900">{visitor.passCode}</strong> ·{' '}
              <span>{visitor.timeLabel}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs py-3 rounded-xl transition"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

/* 2. Account Settings Modal */
export const SettingsModal: React.FC<{
  open: boolean;
  session: UserSession | null;
  onClose: () => void;
}> = ({ open, session, onClose }) => {
  if (!open) return null;

  const roleLabels: Record<string, string> = {
    superadmin: 'Super Admin',
    admin: 'Campus Admin',
    guard: 'Security Guard',
    host: 'Host / Resident',
  };

  return (
    <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl p-5 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
            <Settings className="w-4 h-4 text-slate-700" />
            <span>Account Settings</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-100 text-slate-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {session && (
          <div className="bg-indigo-50/75 border border-indigo-200 rounded-2xl p-4 space-y-2">
            <p className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
              {session.role === 'superadmin' ? (
                <Crown className="w-3.5 h-3.5 text-amber-600" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
              )}
              <span>Google Account Authentication</span>
            </p>
            <p className="text-xs text-slate-700 leading-relaxed">
              Signed in as <strong className="break-all">{session.email || SUPERADMIN_EMAIL}</strong>{' '}
              ({roleLabels[session.role] || 'Member'}).
            </p>
            {session.phone && (
              <p className="text-xs text-slate-600 font-mono-tabular">
                Mobile: <strong>{displayIndianMobile(session.phone)}</strong>
              </p>
            )}
            {session.allowedUnits && session.allowedUnits.length > 0 && (
              <p className="text-xs text-slate-600">
                Assigned: <strong>{session.allowedUnits.join(' · ')}</strong>
              </p>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[42px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs py-2.5 rounded-xl transition"
        >
          Close
        </button>
      </div>
    </div>
  );
};

/* 3. Unified Confirmation Modal */
export const ConfirmActionModal: React.FC<{
  config: ConfirmDialogConfig | null;
  onClose: () => void;
}> = ({ config, onClose }) => {
  if (!config) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-3xl p-5 shadow-2xl space-y-3.5 text-center">
        <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <div>
          <h3 className="font-bold text-slate-900 text-base">{config.title}</h3>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">{config.message}</p>
        </div>
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs py-3 rounded-xl transition"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={async () => {
              const action = config.onConfirm;
              onClose();
              await action();
            }}
            className="w-full min-h-[44px] bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs py-3 rounded-xl shadow transition"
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
    <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-3xl p-5 shadow-2xl space-y-3.5 text-center">
        <div
          className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto ${
            popup.reason === 'OUTSIDE'
              ? 'bg-rose-100 text-rose-600'
              : 'bg-amber-100 text-amber-700'
          }`}
        >
          <MapPin className="w-6 h-6" />
        </div>
        <div>
          <h3 className="font-bold text-slate-900 text-base">
            {popup.reason === 'OUTSIDE'
              ? 'Outside Main Gate Threshold'
              : 'Turn On GPS Location'}
          </h3>
          <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
            {popup.reason === 'OUTSIDE'
              ? `You are currently ${popup.distanceMeters ?? ''}m away from the Main Gate. Please come within ${radiusMeters}m to proceed.`
              : 'GPS is turned off or unavailable. Enable Location Services on your phone and tap Retry GPS.'}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs py-3 rounded-xl transition"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onRetry}
            className="w-full min-h-[44px] bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs py-3 rounded-xl shadow transition"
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
  onClose: () => void;
  onCopy: () => void;
}> = ({ payload, onClose, onCopy }) => {
  if (!payload) return null;
  const cleanPhone = normalizeIndianMobile(payload.phone || '');
  const waUrl = isValidIndianMobile(cleanPhone)
    ? `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(payload.message)}`
    : `https://wa.me/?text=${encodeURIComponent(payload.message)}`;

  return (
    <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-3xl p-5 shadow-2xl space-y-3.5">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-slate-900 text-base">Swagat Access Ready</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-100 text-slate-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          <strong>{payload.name}</strong> can sign in directly with Google ID{' '}
          <strong className="text-indigo-800 break-all">{payload.email}</strong>
          {isValidIndianMobile(cleanPhone) ? ` (${displayIndianMobile(cleanPhone)})` : ''}.
        </p>
        <pre className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed">
          {payload.message}
        </pre>
        <div className="grid grid-cols-2 gap-2">
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send WhatsApp</span>
          </a>
          <button
            type="button"
            onClick={onCopy}
            className="min-h-[44px] bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition"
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
  onClose: () => void;
  onShowToast: (msg: string) => void;
}> = ({ payload, onClose, onShowToast }) => {
  const [sharing, setSharing] = useState(false);

  if (!payload) return null;

  const cleanPhone = normalizeIndianMobile(payload.phone || '');
  const waUrl = isValidIndianMobile(cleanPhone)
    ? `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(payload.inviteText)}`
    : `https://wa.me/?text=${encodeURIComponent(payload.inviteText)}`;

  const handleShareImage = async () => {
    setSharing(true);
    try {
      const result = await shareQrPassImage(payload.card, payload.inviteText);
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
    <div className="fixed inset-0 bg-slate-900/85 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-3xl p-4 shadow-2xl space-y-3 max-h-[92dvh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-slate-900 text-base">Mobile QR Guest Pass</h3>
            <p className="text-xs text-slate-500">{payload.visitorName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR Pass Preview"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-2xl overflow-hidden border border-slate-200 bg-slate-50 shadow-inner">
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
            className="w-full min-h-[46px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-xs py-3 px-4 rounded-xl shadow-md shadow-emerald-600/20 flex items-center justify-center gap-2 transition"
          >
            <Share2 className="w-4 h-4" />
            <span>{sharing ? 'Preparing Image...' : 'Share QR Image on WhatsApp'}</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <a
              href={payload.card.dataUrl}
              download={payload.card.fileName}
              onClick={() => onShowToast('Downloading QR Pass PNG...')}
              className="min-h-[44px] bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download PNG</span>
            </a>
            <button
              type="button"
              onClick={handleCopyImage}
              className="min-h-[44px] bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Image</span>
            </button>
          </div>

          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[44px] bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-xs py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Open WhatsApp Chat</span>
          </a>
        </div>
      </div>
    </div>
  );
};
