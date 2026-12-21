import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Building2,
  CheckCircle2,
  ClipboardList,
  Home,
  LogIn,
  LogOut,
  QrCode,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import type { AccessZone, DirectoryEntry, VisitorRecord, VisitorStatus } from '../types/swagat';
import {
  buildCategoryOptions,
  displayIndianMobile,
  formatDateShort,
  formatDirectoryLabel,
  formatTime,
  formatTimeLabel,
  formatTitleCaseValue,
  getZoneDirectoryLabels,
  isSameUnit,
  isValidIndianMobile,
  normalizeIndianMobile,
} from '../utils/formatters';
import type { BackgroundPushState, WalkInPushResult } from '../services/pushNotifications';
import { MobileInput } from './MobileInput';
import { QrScannerModal } from './QrScannerModal';

interface GuardViewProps {
  visitors: VisitorRecord[];
  directory: DirectoryEntry[];
  appName?: string;
  guardJoinedAtMs?: number;
  backgroundPushState: BackgroundPushState;
  onEnableBackgroundPush: () => Promise<void>;
  onEnforceGeofence: () => boolean;
  onLookupPreApprovedPass?: (code: string, visitorId?: string) => Promise<VisitorRecord | null>;
  onCreateVisitor: (record: Omit<VisitorRecord, 'id'>) => Promise<WalkInPushResult | void>;
  onUpdateVisitorStatus: (
    id: string,
    status: VisitorStatus,
    verifiedPassCode?: string
  ) => Promise<void>;
  onOpenPassModal: (visitor: VisitorRecord) => void;
  onShowToast: (msg: string) => void;
}

export const GuardView: React.FC<GuardViewProps> = ({
  visitors,
  directory,
  appName = 'Swagat',
  guardJoinedAtMs,
  backgroundPushState,
  onEnableBackgroundPush,
  onEnforceGeofence,
  onLookupPreApprovedPass,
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
  const [submitting, setSubmitting] = useState(false);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [qrTargetVisitorId, setQrTargetVisitorId] = useState<string | undefined>(undefined);
  const [inlinePinVisitorId, setInlinePinVisitorId] = useState<string | null>(null);
  const [inlinePinValue, setInlinePinValue] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [walkInPushFeedback, setWalkInPushFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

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

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const visibleVisitors = useMemo(() => {
    if (typeof guardJoinedAtMs !== 'number') return visitors;
    return visitors.filter((v) => (v.updatedAt || v.createdAt) >= guardJoinedAtMs);
  }, [visitors, guardJoinedAtMs]);

  useEffect(() => {
    const pendingIdsNow = visibleVisitors.filter((v) => v.status === 'PENDING').map((v) => v.id);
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
    for (const v of visibleVisitors) {
      nextMap.set(v.id, v.status);
    }
    if (prevMap) {
      const newlyApproved = visibleVisitors.find(
        (v) => v.status === 'APPROVED' && prevMap.get(v.id) === 'PENDING'
      );
      if (newlyApproved) {
        onShowToast(
          `Host approved walk-in: ${newlyApproved.visitorName} (${newlyApproved.destination})`
        );
      }
      const newlyDenied = visibleVisitors.find(
        (v) => v.status === 'DENIED' && prevMap.get(v.id) === 'PENDING'
      );
      if (newlyDenied) {
        onShowToast(
          `Host rejected walk-in: ${newlyDenied.visitorName} (${newlyDenied.destination})`
        );
      }
    }
    prevStatusByIdRef.current = nextMap;
  }, [visibleVisitors, onShowToast]);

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

  const walkInDecisions = visibleVisitors.filter(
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

  const verifyOtpCode = async (rawCode: string, expectedVisitorId?: string) => {
    if (!onEnforceGeofence()) return;
    const code = rawCode.replace(/\D/g, '').trim();
    if (code.length !== 4) {
      onShowToast('Enter a valid 4-digit guest PIN.');
      return;
    }
    setVerifyingPin(true);
    try {
      let match: VisitorRecord | undefined;
      if (expectedVisitorId) {
        if (onLookupPreApprovedPass) {
          match = (await onLookupPreApprovedPass(code, expectedVisitorId)) || undefined;
        } else {
          match = visibleVisitors.find(
            (v) =>
              v.id === expectedVisitorId && v.status === 'PRE_APPROVED' && v.passCode === code
          );
        }
        if (!match) {
          const expectedGuest = visibleVisitors.find((v) => v.id === expectedVisitorId);
          onShowToast(
            expectedGuest
              ? `Incorrect PIN for ${expectedGuest.visitorName}. Ask the guest for their 4-digit PIN.`
              : 'Incorrect PIN for this guest.'
          );
          return;
        }
      } else {
        if (onLookupPreApprovedPass) {
          match = (await onLookupPreApprovedPass(code)) || undefined;
        }
        if (!match) {
          match = visibleVisitors.find(
            (v) => v.passCode === code && (v.status === 'PRE_APPROVED' || v.status === 'APPROVED')
          );
        }
        if (!match) {
          onShowToast('Invalid or expired guest PIN.');
          return;
        }
      }

      if (match.status === 'PRE_APPROVED') {
        await onUpdateVisitorStatus(match.id, 'APPROVED', code);
        match = { ...match, status: 'APPROVED', passCode: code };
      }
      setOtpCode('');
      setInlinePinVisitorId(null);
      setInlinePinValue('');
      setQrTargetVisitorId(undefined);
      onOpenPassModal(match);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'PIN verification failed.');
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await verifyOtpCode(otpCode);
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
      const hostEmails = Array.from(
        new Set(
          matchedEntries
            .map((d) => (d.email || '').trim().toLowerCase())
            .filter(Boolean)
        )
      );
      const hostEmailSet = new Set(hostEmails);
      const hostUids = Array.from(
        new Set([
          ...matchedEntries.map((d) => d.uid).filter((u): u is string => Boolean(u)),
          ...matchedEntries.map((d) => d.primaryHostUid).filter((u): u is string => Boolean(u)),
          ...directory
            .filter(
              (d) =>
                Boolean(d.uid) &&
                Boolean(d.email) &&
                hostEmailSet.has((d.email || '').trim().toLowerCase())
            )
            .map((d) => d.uid as string),
        ])
      );

      const now = Date.now();
      const pushRes = await onCreateVisitor({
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
      if (pushRes && pushRes.sent > 0) {
        const msg = `Walk-in alert & lock-screen push sent to ${destination}`;
        setWalkInPushFeedback({ ok: true, message: msg });
        onShowToast(msg);
      } else if (pushRes && (pushRes.targetCount === 0 || pushRes.subCount === 0)) {
        const msg = `Request sent to ${destination}. ${pushRes.error || 'Host needs to enable Lock-Screen Alerts.'}`;
        setWalkInPushFeedback({ ok: false, message: msg });
        onShowToast(msg);
      } else if (pushRes && pushRes.error) {
        const msg = `Request sent to ${destination} (Push: ${pushRes.error})`;
        setWalkInPushFeedback({ ok: false, message: msg });
        onShowToast(msg);
      } else {
        const msg = `Approval request sent to ${destination}`;
        setWalkInPushFeedback({ ok: true, message: msg });
        onShowToast(msg);
      }
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Failed to submit walk-in visitor.');
    } finally {
      setSubmitting(false);
    }
  };

  if (showGateLog) {
    return (
      <section className="space-y-3.5 max-w-2xl mx-auto w-full">
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 shadow-sm border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowGateLog(false)}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-sm font-bold transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Gate Check-In</span>
          </button>
          <span className="text-sm font-bold font-mono-tabular text-slate-500 dark:text-slate-400">
            {visibleVisitors.length} entries
          </span>
        </div>

        <div className="space-y-2.5">
          {visibleVisitors.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800">
              No gate entries recorded yet.
            </div>
          ) : (
            visibleVisitors.map((v) => {
              const isOffice = v.zone === 'OFFICE';
              const statusLabelMap: Record<VisitorStatus, { text: string; cls: string }> = {
                PENDING: { text: 'Pending', cls: 'text-amber-700 dark:text-amber-400' },
                PRE_APPROVED: { text: 'PIN Required', cls: 'text-blue-700 dark:text-blue-400' },
                APPROVED: { text: 'Inside', cls: 'text-emerald-700 dark:text-emerald-400' },
                DENIED: { text: 'Denied', cls: 'text-rose-700 dark:text-rose-400' },
                CHECKED_OUT: { text: 'Checked Out', cls: 'text-slate-500 dark:text-slate-400' },
              };
              const st = statusLabelMap[v.status];
              const checkInTs =
                v.checkedInAt ??
                (v.status === 'APPROVED'
                  ? v.updatedAt || v.createdAt
                  : v.status === 'CHECKED_OUT'
                    ? v.createdAt
                    : null);
              const checkOutTs =
                v.checkedOutAt ??
                (v.status === 'CHECKED_OUT' ? v.updatedAt || v.createdAt : null);

              return (
                <div
                  key={v.id}
                  className="bg-white dark:bg-slate-900 rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-800"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                        <span
                          className={
                            isOffice
                              ? 'text-blue-700 dark:text-blue-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }
                        >
                          {isOffice ? 'Office' : 'Residential'}
                        </span>
                        {!checkInTs && !checkOutTs && (
                          <>
                            <span> · </span>
                            <span className="font-mono-tabular">
                              {formatDateShort(v.createdAt)} · {formatTimeLabel(v.timeLabel, v.createdAt)}
                            </span>
                          </>
                        )}
                      </p>
                      <h4 className="font-bold text-slate-900 dark:text-slate-100 text-lg mt-0.5">
                        {v.visitorName}{' '}
                        <span className="text-sm font-normal text-slate-500 dark:text-slate-400">
                          ({v.visitorType})
                        </span>
                      </h4>
                      <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                        To: <strong className="text-slate-900 dark:text-slate-100">{v.destination}</strong>
                      </p>
                      {v.vehicleNumber && (
                        <p className="text-sm font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5">
                          Vehicle: {v.vehicleNumber}
                        </p>
                      )}
                      {v.idProof && (
                        <p className="text-sm font-mono-tabular text-blue-700 dark:text-blue-400 mt-0.5">
                          ID: {v.idProof}
                        </p>
                      )}
                    </div>
                    <span className={`text-sm font-bold shrink-0 font-mono-tabular ${st.cls}`}>
                      {st.text}
                    </span>
                  </div>

                  {/* Two-sided Check-In / Check-Out Date & Time */}
                  <div className="grid grid-cols-2 divide-x divide-slate-200 dark:divide-slate-700 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200/80 dark:border-slate-700/80 mt-3 overflow-hidden">
                    <div className="px-3 py-2.5 min-w-0">
                      <p className="flex items-center gap-1.5 text-sm font-bold text-emerald-700 dark:text-emerald-400">
                        <LogIn className="w-3.5 h-3.5 shrink-0" />
                        <span>Check-In</span>
                      </p>
                      {checkInTs ? (
                        <>
                          <p className="text-sm font-bold font-mono-tabular text-slate-900 dark:text-slate-100 mt-1">
                            {formatTime(checkInTs)}
                          </p>
                          <p className="text-sm font-mono-tabular text-slate-500 dark:text-slate-400">
                            {formatDateShort(checkInTs)}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="text-sm font-bold font-mono-tabular text-slate-400 dark:text-slate-500 mt-1">
                            —
                          </p>
                          <p className="text-sm text-slate-400 dark:text-slate-500">
                            {v.status === 'DENIED' ? 'Denied' : 'Pending'}
                          </p>
                        </>
                      )}
                    </div>

                    <div className="px-3 py-2.5 min-w-0 text-right">
                      <p className="flex items-center justify-end gap-1.5 text-sm font-bold text-slate-600 dark:text-slate-300">
                        <span>Check-Out</span>
                        <LogOut className="w-3.5 h-3.5 shrink-0" />
                      </p>
                      {checkOutTs ? (
                        <>
                          <p className="text-sm font-bold font-mono-tabular text-slate-900 dark:text-slate-100 mt-1">
                            {formatTime(checkOutTs)}
                          </p>
                          <p className="text-sm font-mono-tabular text-slate-500 dark:text-slate-400">
                            {formatDateShort(checkOutTs)}
                          </p>
                        </>
                      ) : (
                        <>
                          <p className="text-sm font-bold font-mono-tabular text-slate-400 dark:text-slate-500 mt-1">
                            —
                          </p>
                          <p className="text-sm text-slate-400 dark:text-slate-500">
                            {v.status === 'APPROVED' ? 'Inside' : 'Not out'}
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  {v.status === 'APPROVED' && (
                    <div className="flex gap-2 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => onOpenPassModal(v)}
                        className="flex-1 min-h-[40px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-sm py-2 rounded-xl transition"
                      >
                        View Pass
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateVisitorStatus(v.id, 'CHECKED_OUT')}
                        className="flex-1 min-h-[40px] bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 font-bold text-sm py-2 rounded-xl transition"
                      >
                        Check Out
                      </button>
                    </div>
                  )}

                  {v.status === 'PRE_APPROVED' && (
                    <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      {inlinePinVisitorId === v.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void verifyOtpCode(inlinePinValue, v.id);
                          }}
                          className="flex items-center gap-2"
                        >
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={4}
                            autoFocus
                            value={inlinePinValue}
                            onChange={(e) =>
                              setInlinePinValue(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))
                            }
                            placeholder="Guest PIN"
                            aria-label={`Enter 4-digit PIN for ${v.visitorName}`}
                            className="w-[112px] shrink-0 min-h-[42px] bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-bold font-mono-tabular tracking-widest text-center text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                          <button
                            type="submit"
                            disabled={verifyingPin}
                            className="flex-1 min-h-[42px] bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-sm px-3 py-2 rounded-xl transition"
                          >
                            {verifyingPin ? 'Checking...' : 'Check In'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setInlinePinVisitorId(null);
                              setInlinePinValue('');
                            }}
                            aria-label="Cancel PIN entry"
                            className="min-w-[42px] min-h-[42px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl flex items-center justify-center transition"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </form>
                      ) : (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setInlinePinVisitorId(v.id);
                              setInlinePinValue('');
                            }}
                            className="flex-1 min-h-[42px] bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm px-3 py-2 rounded-xl transition"
                          >
                            Enter Guest PIN
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!onEnforceGeofence()) return;
                              setQrTargetVisitorId(v.id);
                              setQrScannerOpen(true);
                            }}
                            className="min-h-[42px] bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 font-bold text-sm px-3.5 py-2 rounded-xl transition inline-flex items-center justify-center gap-1.5"
                          >
                            <QrCode className="w-4 h-4" />
                            <span>Scan QR</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <QrScannerModal
          open={qrScannerOpen}
          appName={appName}
          onClose={() => {
            setQrScannerOpen(false);
            setQrTargetVisitorId(undefined);
          }}
          onScanOtp={(code) => verifyOtpCode(code, qrTargetVisitorId)}
        />
      </section>
    );
  }

  return (
    <section className="space-y-4 max-w-2xl mx-auto w-full">
      {/* Pre-Approved Entry Code Quick Bar */}
      <form
        onSubmit={handleVerifyOtp}
        className="bg-blue-600 dark:bg-blue-700 rounded-2xl p-4 text-white shadow-sm"
      >
        <div className="flex items-center justify-between mb-2.5 gap-2">
          <span className="text-sm font-bold uppercase tracking-wider text-blue-100">
            Pre-Approved Entry Code
          </span>
          <span className="text-sm font-semibold text-blue-100 shrink-0">Fast-Track</span>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="tel"
            inputMode="numeric"
            maxLength={4}
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            placeholder="PIN"
            aria-label="Pre-approved 4-digit guest PIN"
            className="w-[88px] sm:w-[108px] shrink-0 min-h-[44px] bg-white/15 border border-white/30 rounded-xl px-2.5 py-2.5 text-sm font-bold font-mono-tabular tracking-widest placeholder-blue-100 text-white text-center focus:outline-none focus:ring-2 focus:ring-white"
          />
          <button
            type="submit"
            disabled={verifyingPin}
            className="min-h-[44px] bg-white text-blue-700 font-bold text-sm px-4 py-2.5 rounded-xl shadow-xs hover:bg-blue-50 disabled:opacity-60 active:scale-95 transition shrink-0"
          >
            {verifyingPin ? 'Checking...' : 'Verify'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!onEnforceGeofence()) return;
              setQrTargetVisitorId(undefined);
              setQrScannerOpen(true);
            }}
            className="flex-1 min-w-[96px] min-h-[44px] bg-slate-900/90 hover:bg-slate-900 text-white border border-white/25 font-bold text-sm px-3 py-2.5 rounded-xl shadow-xs active:scale-95 transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <QrCode className="w-4 h-4 shrink-0" />
            <span>Scan QR</span>
          </button>
        </div>
      </form>

      {/* Live Gate Log Quick Access */}
      <button
        type="button"
        onClick={() => setShowGateLog(true)}
        className="w-full min-h-[60px] bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/80 active:scale-[0.99] rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-800 flex items-center justify-between transition"
      >
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-center shrink-0">
            <ClipboardList className="w-5 h-5" />
          </span>
          <div className="text-left">
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100">Live Gate Log</p>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {visibleVisitors.length} entries · Active passes, approvals & check-outs
            </p>
          </div>
        </div>
        <ArrowRight className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
      </button>

      {/* Guard Lock-Screen Host Approval Alerts */}
      {backgroundPushState !== 'unsupported' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 shadow-sm border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                backgroundPushState === 'active'
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                  : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400'
              }`}
            >
              <Bell className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {backgroundPushState === 'active'
                  ? 'Lock-Screen Gate Alerts Active'
                  : 'Host Response Lock-Screen Alerts'}
              </p>
              <p className="text-sm text-slate-500 dark:text-slate-400 truncate">
                {backgroundPushState === 'active'
                  ? 'Vibrates & rings when Host approves or denies'
                  : backgroundPushState === 'denied'
                    ? 'Notifications blocked in browser settings'
                    : backgroundPushState === 'vapid_missing'
                      ? 'Add VAPID keys in Secrets/Vercel for off-screen push'
                      : 'Get notified even when screen is off'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onEnableBackgroundPush}
            className={`min-h-[38px] px-3 py-1.5 rounded-xl font-bold text-sm shrink-0 transition ${
              backgroundPushState === 'active'
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
            }`}
          >
            {backgroundPushState === 'active' ? 'Active' : 'Enable'}
          </button>
        </div>
      )}

      {/* Host Walk-In Decisions (Approved = Emerald, Rejected = Rose) */}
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
                    ? 'bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/80'
                    : 'bg-rose-50/80 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/80'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {isApproved ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0" />
                    )}
                    <h3
                      className={`text-sm font-extrabold uppercase tracking-wider ${
                        isApproved
                          ? 'text-emerald-900 dark:text-emerald-200'
                          : 'text-rose-900 dark:text-rose-200'
                      }`}
                    >
                      {isApproved ? 'Host Approved Walk-In' : 'Host Rejected Walk-In'}
                    </h3>
                  </div>
                  <span
                    className={`text-sm font-bold shrink-0 ${
                      isApproved
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {isApproved ? 'Allow Entry' : 'Entry Denied'}
                  </span>
                </div>

                <div
                  className={`bg-white dark:bg-slate-900 rounded-xl p-3 border space-y-2 ${
                    isApproved
                      ? 'border-emerald-200/80 dark:border-emerald-800/60'
                      : 'border-rose-200/80 dark:border-rose-800/60'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          isOffice
                            ? 'text-blue-700 dark:text-blue-400'
                            : 'text-emerald-700 dark:text-emerald-400'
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
                      <span className="font-mono-tabular">
                        {formatTimeLabel(v.timeLabel, v.createdAt)}
                      </span>
                      {isApproved && (
                        <>
                          <span>·</span>
                          <span className="font-mono-tabular font-bold text-emerald-700 dark:text-emerald-400">
                            Pass {v.passCode}
                          </span>
                        </>
                      )}
                    </p>
                    <h4 className="font-bold text-slate-900 dark:text-slate-100 text-lg mt-0.5">
                      {v.visitorName}{' '}
                      <span className="text-sm font-normal text-slate-500 dark:text-slate-400">
                        ({v.visitorType})
                      </span>
                    </h4>
                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                      {isApproved ? 'Approved by:' : 'Rejected by:'}{' '}
                      <strong className="text-slate-900 dark:text-slate-100">{v.destination}</strong>
                    </p>
                    {(v.vehicleNumber || v.idProof) && (
                      <p className="text-sm font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5">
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
                        className="flex-1 min-h-[40px] bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-900 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 font-bold text-sm px-3 py-2 rounded-xl transition flex items-center justify-center gap-1.5"
                      >
                        <QrCode className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                        <span>View Pass</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => dismissDecisionBanner(v.id)}
                        className="flex-1 min-h-[40px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm px-3 py-2 rounded-xl transition flex items-center justify-center gap-1.5"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                        <span>Allow & Clear</span>
                      </button>
                    </div>
                  ) : (
                    <div className="pt-0.5">
                      <button
                        type="button"
                        onClick={() => dismissDecisionBanner(v.id)}
                        className="w-full min-h-[40px] bg-rose-100 hover:bg-rose-200 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-900 dark:text-rose-200 border border-rose-200 dark:border-rose-800 font-bold text-sm px-3 py-2 rounded-xl transition flex items-center justify-center gap-1.5"
                      >
                        <XCircle className="w-3.5 h-3.5 text-rose-700 dark:text-rose-400" />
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
        className="bg-white dark:bg-slate-900 rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-800 space-y-4"
      >
        <h2 className="font-bold text-slate-900 dark:text-slate-100 text-lg">Walk-in Visitor</h2>

        {/* Zone Access Control Selector */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => handleZoneChange('OFFICE')}
            className={`min-h-[44px] p-3 rounded-xl border-2 font-bold text-sm flex items-center justify-center gap-2 transition ${
              selectedZone === 'OFFICE'
                ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-100'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>Office</span>
          </button>
          <button
            type="button"
            onClick={() => handleZoneChange('RESIDENTIAL')}
            className={`min-h-[44px] p-3 rounded-xl border-2 font-bold text-sm flex items-center justify-center gap-2 transition ${
              selectedZone === 'RESIDENTIAL'
                ? 'border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/60 dark:text-emerald-100'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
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
              className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl pl-9 pr-10 py-2.5 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white dark:focus:bg-slate-800"
            />
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-3.5 pointer-events-none" />
            {(destinationSearch || selectedDestination) && (
              <button
                type="button"
                onClick={() => {
                  setDestinationSearch('');
                  setSelectedDestination('');
                  setDropdownOpen(true);
                }}
                aria-label="Clear destination"
                className="absolute right-2 top-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {dropdownOpen && (
            <div className="absolute left-0 right-0 mt-1 max-h-52 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg z-30 divide-y divide-slate-100 dark:divide-slate-800">
              {filteredLabels.length === 0 ? (
                <div className="px-3.5 py-3 text-sm text-slate-500 dark:text-slate-400">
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
                    className="w-full text-left px-3.5 py-2.5 min-h-[42px] text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-blue-50 dark:hover:bg-slate-800 transition block"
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
            className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white dark:focus:bg-slate-800"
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
            className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white dark:focus:bg-slate-800"
          />
          <MobileInput
            value={visitorPhone}
            onChange={(formatted) => setVisitorPhone(formatted)}
            placeholder={isPhoneOptional ? 'Mobile (Optional)' : 'Mobile *'}
            ariaLabel={isPhoneOptional ? 'Mobile (Optional)' : 'Mobile *'}
            className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono-tabular placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white dark:focus:bg-slate-800"
          />
          <input
            type="text"
            value={visitorVehicle}
            onChange={(e) => setVisitorVehicle(e.target.value.toUpperCase())}
            placeholder="Vehicle No. (Optional — e.g., WB 02 AB 1234)"
            aria-label="Vehicle Number"
            className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 uppercase font-mono-tabular placeholder:normal-case placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white dark:focus:bg-slate-800"
          />
          <input
            type="text"
            maxLength={60}
            value={visitorIdProof}
            onChange={(e) => setVisitorIdProof(e.target.value)}
            placeholder="ID Proof (Optional — masked last 4 digits)"
            aria-label="ID Proof"
            className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono-tabular placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white dark:focus:bg-slate-800"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full min-h-[48px] bg-blue-600 hover:bg-blue-700 disabled:opacity-60 active:scale-[0.99] text-white font-bold text-sm py-3 rounded-xl shadow-sm transition flex items-center justify-center gap-2"
        >
          <span>{submitting ? 'Sending...' : 'Request Host Approval'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        {walkInPushFeedback && (
          <p
            className={`text-sm font-medium px-3 py-2 rounded-xl border ${
              walkInPushFeedback.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
            }`}
          >
            {walkInPushFeedback.message}
          </p>
        )}
      </form>

      <QrScannerModal
        open={qrScannerOpen}
        appName={appName}
        onClose={() => {
          setQrScannerOpen(false);
          setQrTargetVisitorId(undefined);
        }}
        onScanOtp={(code) => verifyOtpCode(code, qrTargetVisitorId)}
      />
    </section>
  );
};
