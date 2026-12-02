import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Camera,
  CheckCircle2,
  ClipboardList,
  Home,
  Loader2,
  QrCode,
  Search,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { AccessZone, DirectoryEntry, VisitorRecord, VisitorStatus } from '../types/swagat';
import {
  buildCategoryOptions,
  displayIndianMobile,
  formatDirectoryLabel,
  formatTime,
  formatTitleCaseValue,
  getZoneDirectoryLabels,
  isSameUnit,
  isValidIndianMobile,
  normalizeIndianMobile,
} from '../utils/formatters';
import { analyzeIdOrPlateApi } from '../services/api';
import { MobileInput } from './MobileInput';
import { QrScannerModal } from './QrScannerModal';

interface GuardViewProps {
  visitors: VisitorRecord[];
  directory: DirectoryEntry[];
  onEnforceGeofence: () => boolean;
  onCreateVisitor: (record: Omit<VisitorRecord, 'id'>) => Promise<void>;
  onUpdateVisitorStatus: (id: string, status: VisitorStatus) => Promise<void>;
  onOpenPassModal: (visitor: VisitorRecord) => void;
  onShowToast: (msg: string) => void;
}

export const GuardView: React.FC<GuardViewProps> = ({
  visitors,
  directory,
  onEnforceGeofence,
  onCreateVisitor,
  onUpdateVisitorStatus,
  onOpenPassModal,
  onShowToast,
}) => {
  const [showGateLog, setShowGateLog] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [selectedZone, setSelectedZone] = useState<AccessZone>('OFFICE');
  const [destinationSearch, setDestinationSearch] = useState('');
  const [selectedDestination, setSelectedDestination] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const [visitorName, setVisitorName] = useState('');
  const [visitorPhone, setVisitorPhone] = useState('');
  const [visitorType, setVisitorType] = useState('Personal Guest');
  const [visitorVehicle, setVisitorVehicle] = useState('');
  const [visitorIdProof, setVisitorIdProof] = useState('');
  const [aiScanning, setAiScanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);

  const [seenPendingIds, setSeenPendingIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('swagat_guard_seen_pending_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  });
  const [dismissedApprovedIds, setDismissedApprovedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('swagat_guard_dismissed_approved_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  });
  const prevStatusByIdRef = useRef<Map<string, VisitorStatus> | null>(null);

  const dropdownRef = useRef<HTMLDivElement>(null);

  const compressImageForScan = (file: File): Promise<{ base64Data: string; mimeType: string }> =>
    new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1280;
          let width = img.naturalWidth || img.width;
          let height = img.naturalHeight || img.height;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas unavailable');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const compressedUrl = canvas.toDataURL('image/jpeg', 0.82);
          const base64Data = compressedUrl.split(',')[1];
          if (!base64Data) throw new Error('Could not encode compressed image.');
          resolve({ base64Data, mimeType: 'image/jpeg' });
        } catch (err) {
          reject(err);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        if (file.size > 4 * 1024 * 1024) {
          reject(new Error('Image format not supported or too large (>4 MB). Take a JPEG/PNG photo.'));
          return;
        }
        const reader = new FileReader();
        reader.onload = (ev) => {
          const dataUrl = String(ev.target?.result || '');
          const base64Data = dataUrl.split(',')[1];
          if (!base64Data) {
            reject(new Error('Could not read image.'));
            return;
          }
          resolve({ base64Data, mimeType: file.type || 'image/jpeg' });
        };
        reader.onerror = () => reject(new Error('Could not read image.'));
        reader.readAsDataURL(file);
      };
      img.src = objectUrl;
    });

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    const pendingIdsNow = visitors.filter((v) => v.status === 'PENDING').map((v) => v.id);
    if (pendingIdsNow.length > 0) {
      setSeenPendingIds((prev) => {
        const merged = Array.from(new Set([...prev, ...pendingIdsNow])).slice(-200);
        if (merged.length !== prev.length || merged.some((id, idx) => id !== prev[idx])) {
          try {
            localStorage.setItem('swagat_guard_seen_pending_v1', JSON.stringify(merged));
          } catch {
            // ignore storage failure
          }
          return merged;
        }
        return prev;
      });
    }

    const prevMap = prevStatusByIdRef.current;
    const nextMap = new Map<string, VisitorStatus>();
    for (const v of visitors) {
      nextMap.set(v.id, v.status);
    }
    if (prevMap) {
      const newlyApproved = visitors.find(
        (v) => v.status === 'APPROVED' && prevMap.get(v.id) === 'PENDING'
      );
      if (newlyApproved) {
        onShowToast(
          `Host approved walk-in: ${newlyApproved.visitorName} (${newlyApproved.destination})`
        );
      }
      const newlyDenied = visitors.find(
        (v) => v.status === 'DENIED' && prevMap.get(v.id) === 'PENDING'
      );
      if (newlyDenied) {
        onShowToast(
          `Host rejected walk-in: ${newlyDenied.visitorName} (${newlyDenied.destination})`
        );
      }
    }
    prevStatusByIdRef.current = nextMap;
  }, [visitors, onShowToast]);

  const dismissDecisionBanner = (id: string) => {
    setDismissedApprovedIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id].slice(-200);
      try {
        localStorage.setItem('swagat_guard_dismissed_approved_v1', JSON.stringify(next));
      } catch {
        // ignore storage failure
      }
      return next;
    });
  };

  const walkInDecisions = visitors.filter(
    (v) =>
      (v.status === 'APPROVED' || v.status === 'DENIED') &&
      !dismissedApprovedIds.includes(v.id) &&
      (v.entrySource === 'WALK_IN' ||
        (v.entrySource !== 'PRE_APPROVED' && seenPendingIds.includes(v.id)))
  );

  const categoryOptions = buildCategoryOptions(selectedZone === 'RESIDENTIAL');
  const zoneLabels = getZoneDirectoryLabels(directory, selectedZone);
  const filteredLabels = zoneLabels.filter((label) =>
    label.toLowerCase().includes(destinationSearch.trim().toLowerCase())
  );

  const handleZoneChange = (zone: AccessZone) => {
    setSelectedZone(zone);
    setDestinationSearch('');
    setSelectedDestination('');
    const nextOptions = buildCategoryOptions(zone === 'RESIDENTIAL');
    if (!nextOptions.some((o) => o.value === visitorType)) {
      setVisitorType(nextOptions[0].value);
    }
  };

  const verifyOtpCode = async (rawCode: string) => {
    if (!onEnforceGeofence()) return;
    const code = rawCode.trim();
    if (code.length !== 4) {
      onShowToast('Enter a valid 4-digit OTP code.');
      return;
    }
    const match = visitors.find(
      (v) => v.passCode === code && (v.status === 'PRE_APPROVED' || v.status === 'APPROVED')
    );
    if (!match) {
      onShowToast('Invalid or expired OTP code.');
      return;
    }
    setOtpCode('');
    if (match.status === 'PRE_APPROVED') {
      await onUpdateVisitorStatus(match.id, 'APPROVED');
    }
    onOpenPassModal(match);
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await verifyOtpCode(otpCode);
  };

  const handleAiScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAiScanning(true);

    try {
      const { base64Data, mimeType } = await compressImageForScan(file);
      const result = await analyzeIdOrPlateApi(base64Data, mimeType);
      const filled: string[] = [];

      if (result.name) {
        setVisitorName(formatTitleCaseValue(result.name));
        filled.push('Name');
      }
      const cleanScannedPhone = normalizeIndianMobile(result.phone);
      if (isValidIndianMobile(cleanScannedPhone)) {
        setVisitorPhone(displayIndianMobile(cleanScannedPhone));
        filled.push('Mobile');
      }
      if (result.vehicle) {
        setVisitorVehicle(result.vehicle.toUpperCase());
        filled.push('Vehicle');
      }
      if (result.idProof) {
        setVisitorIdProof(result.idProof);
        filled.push('ID Proof');
      }
      if (result.visitorType) {
        const mappedType =
          selectedZone === 'OFFICE' &&
          (result.visitorType === 'Service / Vendor' || result.visitorType === 'Domestic Help')
            ? 'Official Visitor'
            : result.visitorType;
        if (categoryOptions.some((c) => c.value === mappedType)) {
          setVisitorType(mappedType);
          filled.push('Category');
        }
      }

      if (filled.length > 0) {
        onShowToast(`AI Scan filled: ${filled.join(', ')}`);
      } else {
        onShowToast('No readable ID details or vehicle plate found in image.');
      }
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Could not extract details from image.');
    } finally {
      setAiScanning(false);
    }
  };

  const isPhoneOptional = visitorType === 'Delivery' || visitorType === 'Cab / Taxi';

  const handleWalkInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onEnforceGeofence()) return;
    const name = visitorName.trim();
    const cleanPhone = normalizeIndianMobile(visitorPhone);
    const destination = selectedDestination || destinationSearch.trim();

    if (!name || !destination) {
      onShowToast('Please select a Host/Unit and enter Visitor Name.');
      return;
    }
    if (!isPhoneOptional && !isValidIndianMobile(cleanPhone)) {
      onShowToast('Enter a valid 10-digit Mobile starting with 6, 7, 8, or 9.');
      return;
    }
    if (isPhoneOptional && cleanPhone.length > 0 && !isValidIndianMobile(cleanPhone)) {
      onShowToast('Enter a valid 10-digit Mobile starting with 6, 7, 8, or 9, or leave it blank.');
      return;
    }

    setSubmitting(true);
    try {
      const matchedEntries = directory.filter(
        (d) => d.zone === selectedZone && isSameUnit(d.unit, destination)
      );
      const exactMatch =
        matchedEntries.find((d) => formatDirectoryLabel(d) === destination) || matchedEntries[0];
      const hostUids = Array.from(
        new Set(matchedEntries.map((d) => d.uid).filter((u): u is string => Boolean(u)))
      );
      const hostEmails = Array.from(
        new Set(
          matchedEntries
            .map((d) => (d.email || '').trim().toLowerCase())
            .filter(Boolean)
        )
      );

      const now = Date.now();
      await onCreateVisitor({
        visitorName: name,
        visitorPhone: cleanPhone ? displayIndianMobile(cleanPhone) : 'Not Provided',
        visitorType,
        zone: selectedZone,
        destination,
        hostPhone: exactMatch?.phone || '',
        hostUid: exactMatch?.uid || hostUids[0] || '',
        hostUids,
        hostEmails,
        vehicleNumber: visitorVehicle.trim().toUpperCase(),
        idProof: visitorIdProof.trim().slice(0, 60),
        entrySource: 'WALK_IN',
        passCode: String(Math.floor(1000 + Math.random() * 9000)),
        status: 'PENDING',
        createdAt: now,
        timeLabel: formatTime(now),
      });
      setVisitorName('');
      setVisitorPhone('');
      setVisitorVehicle('');
      setVisitorIdProof('');
      setDestinationSearch('');
      setSelectedDestination('');
      onShowToast(`Approval request sent to ${destination}`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Failed to submit walk-in visitor.');
    } finally {
      setSubmitting(false);
    }
  };

  if (showGateLog) {
    return (
      <section className="space-y-3.5 max-w-2xl mx-auto w-full">
        <div className="bg-white rounded-2xl p-3.5 shadow-sm border border-slate-200/80 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowGateLog(false)}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Gate Check-In</span>
          </button>
          <span className="text-xs font-bold font-mono-tabular text-slate-500">
            {visitors.length} entries
          </span>
        </div>

        <div className="space-y-2.5">
          {visitors.length === 0 ? (
            <div className="bg-white rounded-2xl p-8 text-center text-xs text-slate-400 border border-slate-200">
              No gate entries recorded yet today.
            </div>
          ) : (
            visitors.map((v) => {
              const isOffice = v.zone === 'OFFICE';
              const statusLabelMap: Record<VisitorStatus, { text: string; cls: string }> = {
                PENDING: { text: 'Pending', cls: 'text-amber-700' },
                PRE_APPROVED: { text: `OTP ${v.passCode}`, cls: 'text-indigo-700' },
                APPROVED: { text: 'Inside', cls: 'text-emerald-700' },
                DENIED: { text: 'Denied', cls: 'text-rose-700' },
                CHECKED_OUT: { text: 'Checked Out', cls: 'text-slate-500' },
              };
              const st = statusLabelMap[v.status];

              return (
                <div key={v.id} className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200/80">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-500">
                        <span className={isOffice ? 'text-blue-700' : 'text-emerald-700'}>
                          {isOffice ? 'Office' : 'Residential'}
                        </span>
                        <span> · </span>
                        <span className="font-mono-tabular">{v.timeLabel}</span>
                      </p>
                      <h4 className="font-bold text-slate-900 text-sm mt-0.5">
                        {v.visitorName}{' '}
                        <span className="text-xs font-normal text-slate-500">({v.visitorType})</span>
                      </h4>
                      <p className="text-xs text-slate-600 mt-0.5">
                        To: <strong>{v.destination}</strong>
                      </p>
                      {v.vehicleNumber && (
                        <p className="text-xs font-mono-tabular text-slate-500 mt-0.5">
                          Vehicle: {v.vehicleNumber}
                        </p>
                      )}
                      {v.idProof && (
                        <p className="text-xs font-mono-tabular text-indigo-700 mt-0.5">
                          ID: {v.idProof}
                        </p>
                      )}
                    </div>
                    <span className={`text-xs font-bold shrink-0 font-mono-tabular ${st.cls}`}>
                      {st.text}
                    </span>
                  </div>

                  {v.status === 'APPROVED' && (
                    <div className="flex gap-2 mt-3 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => onOpenPassModal(v)}
                        className="flex-1 min-h-[40px] bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs py-2 rounded-xl transition"
                      >
                        View Pass
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateVisitorStatus(v.id, 'CHECKED_OUT')}
                        className="flex-1 min-h-[40px] bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs py-2 rounded-xl transition"
                      >
                        Check Out
                      </button>
                    </div>
                  )}

                  {v.status === 'PRE_APPROVED' && (
                    <div className="mt-3 pt-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => onUpdateVisitorStatus(v.id, 'APPROVED')}
                        className="w-full min-h-[40px] bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs py-2 rounded-xl transition"
                      >
                        Check In Guest (OTP {v.passCode})
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-4 max-w-2xl mx-auto w-full">
      {/* Pre-Approved Entry Code Quick Bar */}
      <form
        onSubmit={handleVerifyOtp}
        className="bg-gradient-to-r from-indigo-600 to-blue-600 rounded-2xl p-4 text-white shadow-md"
      >
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-xs font-bold uppercase tracking-wider text-indigo-100">
            Pre-Approved Entry Code
          </span>
          <span className="text-xs font-semibold text-indigo-100">Fast-Track</span>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="tel"
            inputMode="numeric"
            maxLength={4}
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            placeholder="OTP"
            aria-label="Pre-approved 4-digit OTP"
            className="w-[92px] sm:w-[108px] shrink-0 min-h-[44px] bg-white/15 border border-white/30 rounded-xl px-2.5 py-2.5 text-sm font-bold font-mono-tabular tracking-widest placeholder-indigo-200 text-white text-center focus:outline-none focus:ring-2 focus:ring-white"
          />
          <button
            type="submit"
            className="min-h-[44px] bg-white text-indigo-700 font-bold text-xs sm:text-sm px-4 py-2.5 rounded-xl shadow hover:bg-indigo-50 active:scale-95 transition shrink-0"
          >
            Verify
          </button>
          <button
            type="button"
            onClick={() => {
              if (!onEnforceGeofence()) return;
              setQrScannerOpen(true);
            }}
            className="flex-1 min-w-[96px] min-h-[44px] bg-slate-900/90 hover:bg-slate-900 text-white border border-white/25 font-bold text-xs sm:text-sm px-3 py-2.5 rounded-xl shadow active:scale-95 transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <QrCode className="w-4 h-4 shrink-0" />
            <span>Scan QR</span>
          </button>
        </div>
      </form>

      {/* Host Walk-In Decisions (Approved = Muted Green, Rejected = Muted Red) */}
      {walkInDecisions.length > 0 && (
        <div className="space-y-2.5">
          {walkInDecisions.map((v) => {
            const isOffice = v.zone === 'OFFICE';
            const isApproved = v.status === 'APPROVED';

            return (
              <div
                key={v.id}
                className={`rounded-2xl p-3.5 border shadow-xs space-y-2.5 ${
                  isApproved
                    ? 'bg-emerald-50/75 border-emerald-200/90'
                    : 'bg-rose-50/75 border-rose-200/90'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {isApproved ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-700 shrink-0" />
                    )}
                    <h3
                      className={`text-xs font-extrabold uppercase tracking-wider ${
                        isApproved ? 'text-emerald-900' : 'text-rose-900'
                      }`}
                    >
                      {isApproved ? 'Host Approved Walk-In' : 'Host Rejected Walk-In'}
                    </h3>
                  </div>
                  <span
                    className={`text-[11px] font-bold ${
                      isApproved ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {isApproved ? 'Allow Entry' : 'Entry Denied'}
                  </span>
                </div>

                <div
                  className={`bg-white/90 rounded-xl p-3 border space-y-2 ${
                    isApproved ? 'border-emerald-200/70' : 'border-rose-200/70'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          isOffice ? 'text-blue-700' : 'text-emerald-700'
                        }`}
                      >
                        {isOffice ? (
                          <Building2 className="w-3.5 h-3.5" />
                        ) : (
                          <Home className="w-3.5 h-3.5" />
                        )}
                        <span>{isOffice ? 'Office' : 'Residence'}</span>
                      </span>
                      <span>·</span>
                      <span className="font-mono-tabular">{v.timeLabel}</span>
                      {isApproved && (
                        <>
                          <span>·</span>
                          <span className="font-mono-tabular font-bold text-emerald-700">
                            Pass {v.passCode}
                          </span>
                        </>
                      )}
                    </p>
                    <h4 className="font-bold text-slate-900 text-sm mt-0.5">
                      {v.visitorName}{' '}
                      <span className="text-xs font-normal text-slate-500">({v.visitorType})</span>
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {isApproved ? 'Approved by:' : 'Rejected by:'}{' '}
                      <strong>{v.destination}</strong>
                    </p>
                    {(v.vehicleNumber || v.idProof) && (
                      <p className="text-xs font-mono-tabular text-slate-500 mt-0.5">
                        {v.vehicleNumber ? `Vehicle: ${v.vehicleNumber}` : ''}
                        {v.vehicleNumber && v.idProof ? ' · ' : ''}
                        {v.idProof ? `ID: ${v.idProof}` : ''}
                      </p>
                    )}
                  </div>

                  {isApproved ? (
                    <div className="flex gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onOpenPassModal(v)}
                        className="flex-1 min-h-[38px] bg-emerald-100/90 hover:bg-emerald-200/80 text-emerald-900 border border-emerald-200 font-bold text-xs px-3 py-2 rounded-xl transition flex items-center justify-center gap-1.5"
                      >
                        <QrCode className="w-3.5 h-3.5 text-emerald-700" />
                        <span>View Pass</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => dismissDecisionBanner(v.id)}
                        className="flex-1 min-h-[38px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs px-3 py-2 rounded-xl transition flex items-center justify-center gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Allow & Clear</span>
                      </button>
                    </div>
                  ) : (
                    <div className="pt-0.5">
                      <button
                        type="button"
                        onClick={() => dismissDecisionBanner(v.id)}
                        className="w-full min-h-[38px] bg-rose-100/90 hover:bg-rose-200/80 text-rose-900 border border-rose-200 font-bold text-xs px-3 py-2 rounded-xl transition flex items-center justify-center gap-1.5"
                      >
                        <XCircle className="w-3.5 h-3.5 text-rose-700" />
                        <span>Acknowledge & Clear</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* New Walk-In Visitor Check-In Card */}
      <form
        onSubmit={handleWalkInSubmit}
        className="bg-white rounded-2xl p-4 shadow-sm border border-slate-200/80 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold text-slate-800 text-base">Walk-in Visitor</h2>
          <label className="cursor-pointer inline-flex items-center gap-1.5 min-h-[40px] bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0">
            <Camera className="w-3.5 h-3.5" />
            <span>AI Scan ID/Plate</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handleAiScan}
            />
          </label>
        </div>

        {aiScanning && (
          <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 text-xs text-indigo-800 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600 shrink-0" />
            <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span>Gemini AI is reading card or number plate...</span>
          </div>
        )}

        {/* Zone Access Control Selector */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => handleZoneChange('OFFICE')}
            className={`min-h-[44px] p-3 rounded-xl border-2 font-bold text-xs flex items-center justify-center gap-2 transition ${
              selectedZone === 'OFFICE'
                ? 'border-blue-600 bg-blue-50 text-blue-900'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>Office</span>
          </button>
          <button
            type="button"
            onClick={() => handleZoneChange('RESIDENTIAL')}
            className={`min-h-[44px] p-3 rounded-xl border-2 font-bold text-xs flex items-center justify-center gap-2 transition ${
              selectedZone === 'RESIDENTIAL'
                ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Home className="w-4 h-4" />
            <span>Residence</span>
          </button>
        </div>

        {/* Searchable Host / Destination Selector */}
        <div className="relative" ref={dropdownRef}>
          <div className="relative">
            <input
              type="text"
              autoComplete="off"
              value={destinationSearch}
              onFocus={() => setDropdownOpen(true)}
              onChange={(e) => {
                setDestinationSearch(e.target.value);
                setSelectedDestination('');
                setDropdownOpen(true);
              }}
              placeholder="Search Host / Unit (flat no., dept, name) *"
              aria-label="Search Host or Unit"
              className="w-full min-h-[44px] bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-10 py-2.5 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
            />
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
            {(destinationSearch || selectedDestination) && (
              <button
                type="button"
                onClick={() => {
                  setDestinationSearch('');
                  setSelectedDestination('');
                  setDropdownOpen(true);
                }}
                aria-label="Clear destination"
                className="absolute right-2 top-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {dropdownOpen && (
            <div className="absolute left-0 right-0 mt-1 max-h-52 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg z-30 divide-y divide-slate-100">
              {filteredLabels.length === 0 ? (
                <div className="px-3.5 py-3 text-xs text-slate-400">
                  No matching unit or host found.
                </div>
              ) : (
                filteredLabels.map((label) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setDestinationSearch(label);
                      setSelectedDestination(label);
                      setDropdownOpen(false);
                    }}
                    className="w-full text-left px-3.5 py-2.5 min-h-[42px] text-xs font-semibold text-slate-800 hover:bg-indigo-50 transition block"
                  >
                    {label}
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Visitor Details */}
        <div className="space-y-2.5">
          <select
            value={visitorType}
            onChange={(e) => setVisitorType(e.target.value)}
            aria-label="Visitor Category"
            className="w-full min-h-[44px] bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
          >
            {categoryOptions.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={visitorName}
            onChange={(e) => setVisitorName(formatTitleCaseValue(e.target.value))}
            placeholder="Name *"
            aria-label="Visitor Name"
            className="w-full min-h-[44px] bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
          />
          <MobileInput
            value={visitorPhone}
            onChange={(formatted) => setVisitorPhone(formatted)}
            placeholder={isPhoneOptional ? 'Mobile (Optional)' : 'Mobile *'}
            ariaLabel={isPhoneOptional ? 'Mobile (Optional)' : 'Mobile *'}
            className="w-full min-h-[44px] bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
          />
          <input
            type="text"
            value={visitorVehicle}
            onChange={(e) => setVisitorVehicle(e.target.value.toUpperCase())}
            placeholder="Vehicle No. (Optional — e.g., WB 02 AB 1234)"
            aria-label="Vehicle Number"
            className="w-full min-h-[44px] bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm uppercase font-mono-tabular placeholder:normal-case placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
          />
          <input
            type="text"
            maxLength={60}
            value={visitorIdProof}
            onChange={(e) => setVisitorIdProof(e.target.value)}
            placeholder="ID Proof (Optional — masked last 4 digits)"
            aria-label="ID Proof"
            className="w-full min-h-[44px] bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-mono-tabular placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full min-h-[48px] bg-blue-600 hover:bg-blue-700 disabled:opacity-60 active:scale-[0.99] text-white font-bold text-base py-3 rounded-xl shadow-md shadow-blue-600/20 transition flex items-center justify-center gap-2"
        >
          <span>{submitting ? 'Sending...' : 'Request Host Approval'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </form>

      {/* Link to Dedicated Live Gate Log Sub-View */}
      <button
        type="button"
        onClick={() => setShowGateLog(true)}
        className="w-full min-h-[60px] bg-white hover:bg-slate-50 active:scale-[0.99] rounded-2xl p-4 shadow-sm border border-slate-200/80 flex items-center justify-between transition"
      >
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
            <ClipboardList className="w-5 h-5" />
          </span>
          <div className="text-left">
            <p className="text-sm font-bold text-slate-900">Live Gate Log</p>
            <p className="text-xs text-slate-500">
              {visitors.length} entries · Active passes, approvals & check-outs
            </p>
          </div>
        </div>
        <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
      </button>

      <QrScannerModal
        open={qrScannerOpen}
        onClose={() => setQrScannerOpen(false)}
        onScanOtp={verifyOtpCode}
      />
    </section>
  );
};
