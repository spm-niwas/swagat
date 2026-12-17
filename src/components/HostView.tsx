import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Building2,
  CheckCircle2,
  Copy,
  Download,
  History,
  Home,
  Maximize2,
  Phone,
  QrCode,
  RefreshCw,
  Send,
  Share2,
  Sparkles,
  Sun,
  Trash2,
  Users,
  Volume2,
  XCircle,
} from 'lucide-react';
import type {
  AccessZone,
  ConfirmDialogConfig,
  DirectoryEntry,
  UserSession,
  VisitorRecord,
  VisitorStatus,
} from '../types/swagat';
import {
  buildCategoryOptions,
  canHostViewVisitor,
  displayIndianMobile,
  extractUnitName,
  formatDirectoryLabel,
  formatTime,
  formatTimeLabel,
  formatTitleCaseValue,
  isPrimaryHostOfFlat,
  isSameDirectoryUser,
  isSameUnit,
  isValidIndianMobile,
  normalizeIndianMobile,
  playGateDoorbellChime,
  resolveHostDestinationForCategory,
  unlockSharedAudioContext,
  validateGoogleEmail,
} from '../utils/formatters';
import { draftAiInviteApi } from '../services/api';
import {
  copyQrPassImage,
  generateMobileQrPassCard,
  openWhatsAppChatLink,
  shareQrPassImage,
  type GeneratedQrPassCard,
} from '../utils/qrPassCard';
import { normalizeAppName } from '../utils/branding';
import { QrPassShareModal } from './Modals';
import { MobileInput } from './MobileInput';
import type { BackgroundPushState } from '../services/pushNotifications';

interface HostViewProps {
  session: UserSession | null;
  visitors: VisitorRecord[];
  directory: DirectoryEntry[];
  appName?: string;
  logoDataUrl?: string;
  hostAlertsEnabled: boolean;
  backgroundPushState: BackgroundPushState;
  onEnableHostAlerts: () => Promise<{ ok: boolean; message: string } | void>;
  onTestHostAlerts?: () => Promise<{ ok: boolean; message: string } | void>;
  onRefreshVisitors: () => Promise<void>;
  onCreateVisitor: (record: Omit<VisitorRecord, 'id'>) => Promise<VisitorRecord | void>;
  onUpdateVisitorStatus: (id: string, status: VisitorStatus) => Promise<void>;
  onAddFamilyMember: (entry: Omit<DirectoryEntry, 'id' | 'unit'>, units: string[]) => Promise<void>;
  onDeleteDirectoryEntry: (idOrIds: string | string[]) => Promise<void>;
  onShareInvite: (name: string, email: string, phone?: string, unit?: string) => void;
  onRequestConfirm: (cfg: ConfirmDialogConfig) => void;
  onShowToast: (msg: string) => void;
}

export const HostView: React.FC<HostViewProps> = ({
  session,
  visitors,
  directory,
  appName = 'Swagat',
  logoDataUrl,
  hostAlertsEnabled,
  backgroundPushState,
  onEnableHostAlerts,
  onTestHostAlerts,
  onRefreshVisitors,
  onCreateVisitor,
  onUpdateVisitorStatus,
  onAddFamilyMember,
  onDeleteDirectoryEntry,
  onShareInvite,
  onRequestConfirm,
  onShowToast,
}) => {
  const cleanAppName = normalizeAppName(appName);
  const [subView, setSubView] = useState<'main' | 'history' | 'family'>('main');
  const [pushFeedback, setPushFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [wakeLockWanted, setWakeLockWanted] = useState(
    () => localStorage.getItem('swagat_host_wakelock_v1') === '1'
  );

  // Pre-approve form state
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [guestType, setGuestType] = useState('Personal Guest');
  const [preApproveZone, setPreApproveZone] = useState<AccessZone>('RESIDENTIAL');
  const [selectedResLabel, setSelectedResLabel] = useState('');
  const [guestNote, setGuestNote] = useState('');
  const [generatedOtp, setGeneratedOtp] = useState('');
  const [lastGuestName, setLastGuestName] = useState('');
  const [lastGuestPhone, setLastGuestPhone] = useState('');
  const [inviteText, setInviteText] = useState('');
  const [draftingInvite, setDraftingInvite] = useState(false);
  const [qrPassCard, setQrPassCard] = useState<GeneratedQrPassCard | null>(null);
  const [generatingQrCard, setGeneratingQrCard] = useState(false);
  const [sharingQr, setSharingQr] = useState(false);
  const [addingFamily, setAddingFamily] = useState(false);
  const [passModalPayload, setPassModalPayload] = useState<{
    card: GeneratedQrPassCard;
    visitorName: string;
    phone?: string;
    inviteText: string;
  } | null>(null);
  const [loadingHistoryPassId, setLoadingHistoryPassId] = useState<string | null>(null);

  // Family form state (Google ID + optional Mobile)
  const [familyName, setFamilyName] = useState('');
  const [familyEmail, setFamilyEmail] = useState('');
  const [familyEmailError, setFamilyEmailError] = useState('');
  const [familyPhone, setFamilyPhone] = useState('');

  // WakeLock effect
  useEffect(() => {
    let sentinel: { release: () => Promise<void> } | null = null;
    const syncLock = async () => {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      if (wakeLockWanted && nav.wakeLock && document.visibilityState === 'visible') {
        try {
          sentinel = await nav.wakeLock.request('screen');
        } catch {
          // Ignore wake lock rejection
        }
      }
    };
    syncLock();
    return () => {
      if (sentinel) {
        sentinel.release().catch(() => {});
      }
    };
  }, [wakeLockWanted]);

  const toggleWakeLock = () => {
    const next = !wakeLockWanted;
    setWakeLockWanted(next);
    try {
      localStorage.setItem('swagat_host_wakelock_v1', next ? '1' : '0');
    } catch {
      // ignore
    }
    onShowToast(
      next
        ? 'Screen Wake-Lock ON — phone stays ready for gate rings.'
        : 'Screen Wake-Lock OFF.'
    );
  };

  const myHostEntries = session
    ? directory.filter(
        (d) =>
          (d.zone === 'OFFICE' || d.zone === 'RESIDENTIAL') &&
          isSameDirectoryUser(d, session)
      )
    : [];
  const officeEntries = myHostEntries.filter((d) => d.zone === 'OFFICE');
  const residentialEntries = myHostEntries.filter((d) => d.zone === 'RESIDENTIAL');

  const officeLabels =
    officeEntries.length > 0
      ? officeEntries.map(formatDirectoryLabel)
      : (session?.allowedUnits || []).filter(
          (u) =>
            !u.toLowerCase().startsWith('flat') &&
            !directory.some((d) => d.zone === 'RESIDENTIAL' && isSameUnit(d.unit, u))
        );
  const residentialLabels =
    residentialEntries.length > 0
      ? residentialEntries.map(formatDirectoryLabel)
      : (session?.allowedUnits || []).filter(
          (u) =>
            u.toLowerCase().startsWith('flat') ||
            directory.some((d) => d.zone === 'RESIDENTIAL' && isSameUnit(d.unit, u))
        );

  const hasOfficeAccess = officeLabels.length > 0;
  const hasHouseAccess = residentialLabels.length > 0;
  const isDualHost = hasOfficeAccess && hasHouseAccess;
  const isFamilyOnly =
    !hasOfficeAccess &&
    residentialEntries.length > 0 &&
    residentialEntries.every((d) => d.isFamilyMember === true);

  const hostRoleLabel = isDualHost
    ? 'Office with Residence'
    : isFamilyOnly
      ? 'Family Member'
      : hasHouseAccess
        ? 'Resident Host'
        : 'Office Host';

  const categoryOptions = buildCategoryOptions(hasHouseAccess);

  const unitVisitors = visitors.filter((v) =>
    canHostViewVisitor(v, session, directory)
  );
  const pendingVisitors = unitVisitors.filter((v) => v.status === 'PENDING');
  const historyVisitors = unitVisitors.filter((v) => v.status !== 'PENDING');

  const uniqueResidentialUnits = Array.from(
    new Map(
      (residentialEntries.length > 0
        ? residentialEntries.map((d) => d.unit)
        : residentialLabels.map(extractUnitName)
      )
        .filter(Boolean)
        .map((u) => [u.trim().toLowerCase(), u.trim()] as const)
    ).values()
  );

  const uniqueResidentialKeys = new Set(uniqueResidentialUnits.map((u) => u.toLowerCase()));
  const allFlatMembers = uniqueResidentialUnits.length
    ? directory.filter(
        (d) => d.zone === 'RESIDENTIAL' && uniqueResidentialKeys.has(d.unit.trim().toLowerCase())
      )
    : [];

  const primaryResidentialEntries = session
    ? uniqueResidentialUnits
        .map((unitName) => {
          const unitMembers = allFlatMembers.filter(
            (d) => d.unit.trim().toLowerCase() === unitName.toLowerCase()
          );
          const me = unitMembers.find((m) => isSameDirectoryUser(m, session));
          return me && isPrimaryHostOfFlat(me, unitMembers, directory) ? me : null;
        })
        .filter((e): e is DirectoryEntry => Boolean(e))
    : [];

  const primaryUnitsList = primaryResidentialEntries.map((e) => e.unit.trim());
  const viewerIsPrimary = primaryResidentialEntries.length > 0;
  const activeResidentialUnit = uniqueResidentialUnits[0] || '';
  const allResidentialUnitsText = uniqueResidentialUnits.join(', ');

  const groupedFlatMembers = (() => {
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        email: string;
        phone: string;
        isPrimary: boolean;
        isSelf: boolean;
        coveredUnits: string[];
        deletableIds: string[];
      }
    >();

    for (const m of allFlatMembers) {
      const cleanEmail = (m.email || '').trim().toLowerCase();
      const cleanPhone = normalizeIndianMobile(m.phone);
      const key = cleanEmail
        ? `E_${cleanEmail}`
        : cleanPhone
          ? `P_${cleanPhone}`
          : `ID_${m.id}`;

      const unitMembers = allFlatMembers.filter(
        (d) => d.unit.trim().toLowerCase() === m.unit.trim().toLowerCase()
      );
      const isPrimaryHere = isPrimaryHostOfFlat(m, unitMembers, directory);
      const isSelfHere = isSameDirectoryUser(m, session);

      if (!map.has(key)) {
        map.set(key, {
          key,
          name: m.name,
          email: cleanEmail,
          phone: m.phone || '',
          isPrimary: isPrimaryHere,
          isSelf: isSelfHere,
          coveredUnits: [m.unit.trim()],
          deletableIds: !isPrimaryHere && !isSelfHere ? [m.id] : [],
        });
      } else {
        const existing = map.get(key)!;
        if (isPrimaryHere) existing.isPrimary = true;
        if (isSelfHere) existing.isSelf = true;
        if (!existing.phone && m.phone) existing.phone = m.phone;
        if (!existing.coveredUnits.some((u) => u.toLowerCase() === m.unit.trim().toLowerCase())) {
          existing.coveredUnits.push(m.unit.trim());
        }
        if (!isPrimaryHere && !isSelfHere && !existing.deletableIds.includes(m.id)) {
          existing.deletableIds.push(m.id);
        }
      }
    }

    return Array.from(map.values());
  })();

  const MAX_FAMILY_MEMBERS = 2;
  const familyMembersOnly = groupedFlatMembers.filter((m) => !m.isPrimary);
  const familyLimitReached = familyMembersOnly.length >= MAX_FAMILY_MEMBERS;

  useEffect(() => {
    if (residentialLabels.length > 0 && !residentialLabels.includes(selectedResLabel)) {
      setSelectedResLabel(residentialLabels[0]);
    } else if (residentialLabels.length === 0 && selectedResLabel) {
      setSelectedResLabel('');
    }
  }, [residentialLabels, selectedResLabel]);

  useEffect(() => {
    if (hasOfficeAccess && !hasHouseAccess) {
      setPreApproveZone('OFFICE');
    } else if (hasHouseAccess && !hasOfficeAccess) {
      setPreApproveZone('RESIDENTIAL');
    }
  }, [hasOfficeAccess, hasHouseAccess]);

  const getSelectedDestination = (): { zone: AccessZone; destination: string } => {
    const activeResLabel = selectedResLabel || residentialLabels[0] || '';
    if (isDualHost) {
      if (preApproveZone === 'OFFICE') {
        return {
          zone: 'OFFICE',
          destination: officeLabels[0] || resolveHostDestinationForCategory(guestType, session, directory),
        };
      }
      return {
        zone: 'RESIDENTIAL',
        destination:
          activeResLabel || resolveHostDestinationForCategory(guestType, session, directory),
      };
    }
    const fallbackDest =
      activeResLabel || resolveHostDestinationForCategory(guestType, session, directory);
    const isRes =
      hasHouseAccess ||
      fallbackDest.toLowerCase().startsWith('flat') ||
      directory.some((d) => d.zone === 'RESIDENTIAL' && isSameUnit(d.unit, fallbackDest));
    return {
      zone: isRes ? 'RESIDENTIAL' : 'OFFICE',
      destination: fallbackDest,
    };
  };

  const handleGeneratePass = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = guestName.trim();
    const cleanPhone = normalizeIndianMobile(guestPhone);
    if (!name) {
      onShowToast("Please enter the guest's name.");
      return;
    }
    if (guestPhone.trim() && !isValidIndianMobile(cleanPhone)) {
      onShowToast('Enter a valid 10-digit Mobile starting with 6, 7, 8, or 9.');
      return;
    }
    const myCleanPhone = normalizeIndianMobile(session?.phone || '');
    if (cleanPhone && myCleanPhone && cleanPhone === myCleanPhone) {
      onShowToast('You cannot send a guest invite to your own mobile number.');
      return;
    }

    const { zone, destination } = getSelectedDestination();
    const otp = String(Math.floor(1000 + Math.random() * 9000));
    const now = Date.now();
    const timeLabel = formatTime(now);

    const matchedMembers = directory.filter(
      (d) => d.zone === zone && isSameUnit(d.unit, destination)
    );
    const hostEmails = Array.from(
      new Set([
        ...matchedMembers.map((d) => (d.email || '').trim().toLowerCase()).filter(Boolean),
        ...(session?.email ? [session.email.trim().toLowerCase()] : []),
      ])
    );
    const hostEmailSet = new Set(hostEmails);
    const hostUids = Array.from(
      new Set([
        ...matchedMembers.map((d) => d.uid).filter((u): u is string => Boolean(u)),
        ...matchedMembers.map((d) => d.primaryHostUid).filter((u): u is string => Boolean(u)),
        ...directory
          .filter(
            (d) =>
              Boolean(d.uid) &&
              Boolean(d.email) &&
              hostEmailSet.has((d.email || '').trim().toLowerCase())
          )
          .map((d) => d.uid as string),
        ...(session?.uid ? [session.uid] : []),
      ])
    );

    const createdVisitor = await onCreateVisitor({
      visitorName: name,
      visitorPhone: cleanPhone ? displayIndianMobile(cleanPhone) : 'Pre-Approved',
      visitorType: guestType,
      zone,
      destination,
      hostPhone: session?.phone || '',
      hostUid: session?.uid || '',
      hostUids,
      hostEmails,
      vehicleNumber: '',
      entrySource: 'PRE_APPROVED',
      passCode: otp,
      status: 'PRE_APPROVED',
      createdAt: now,
      timeLabel,
    });

    const confirmedOtp =
      createdVisitor && /^\d{4}$/.test(String(createdVisitor.passCode || '').trim())
        ? String(createdVisitor.passCode).trim()
        : otp;

    const targetPhone = isValidIndianMobile(cleanPhone) ? cleanPhone : '';
    const defaultInvite = `Namaste ${name}! Your ${cleanAppName} gate pass for ${destination} at SPM NIWAS is ready. Show OTP *${confirmedOtp}* or the attached QR Pass at the Main Gate for instant entry.`;

    setGeneratedOtp(confirmedOtp);
    setLastGuestName(name);
    setLastGuestPhone(targetPhone);
    setInviteText(defaultInvite);
    setGuestPhone('');

    setGeneratingQrCard(true);
    setQrPassCard(null);
    try {
      const card = await generateMobileQrPassCard({
        guestName: name,
        guestType,
        destination,
        hostName: session?.name,
        zone,
        otp: confirmedOtp,
        timeLabel,
        note: guestNote.trim(),
        logoDataUrl,
        appName: cleanAppName,
      });
      setQrPassCard(card);
      const shareResult = await shareQrPassImage(card, defaultInvite, cleanAppName);
      if (shareResult === 'shared') {
        onShowToast(`Pass ${confirmedOtp} generated — QR photo ready in WhatsApp!`);
      } else if (shareResult === 'cancelled') {
        onShowToast(`Pass ${confirmedOtp} generated for ${name}.`);
      } else {
        openWhatsAppChatLink(targetPhone, defaultInvite);
        onShowToast(
          shareResult === 'copied_and_downloaded'
            ? `Pass ${confirmedOtp} ready — QR photo copied & downloaded. Paste/attach in WhatsApp!`
            : `Pass ${confirmedOtp} ready — QR photo downloaded. Attach it in WhatsApp!`
        );
      }
    } catch {
      onShowToast('Could not render mobile QR pass image.');
    } finally {
      setGeneratingQrCard(false);
    }
  };

  const handleShareGeneratedQr = async () => {
    if (!qrPassCard) return;
    setSharingQr(true);
    try {
      const result = await shareQrPassImage(qrPassCard, inviteText.trim(), cleanAppName);
      if (result === 'shared') {
        onShowToast('QR Pass image shared!');
      } else if (result === 'copied_and_downloaded') {
        onShowToast('QR Pass downloaded & copied — attach or paste into WhatsApp!');
      } else if (result === 'downloaded') {
        onShowToast('QR Pass PNG downloaded — attach in WhatsApp!');
      }
    } finally {
      setSharingQr(false);
    }
  };

  const handleCopyGeneratedQrImage = async () => {
    if (!qrPassCard) return;
    const ok = await copyQrPassImage(qrPassCard);
    onShowToast(
      ok
        ? 'QR Pass image copied! Paste it directly in WhatsApp.'
        : 'Clipboard image copy unavailable here — use Download PNG.'
    );
  };

  const handleOpenHistoryQrPass = async (v: VisitorRecord, message: string) => {
    setLoadingHistoryPassId(v.id);
    try {
      const card = await generateMobileQrPassCard({
        guestName: v.visitorName,
        guestType: v.visitorType,
        destination: v.destination,
        hostName: session?.name,
        zone: v.zone,
        otp: v.passCode || '0000',
        timeLabel: formatTimeLabel(v.timeLabel, v.createdAt),
        vehicleNumber: v.vehicleNumber,
        logoDataUrl,
        appName: cleanAppName,
      });
      const cleanHistPhone = normalizeIndianMobile(v.visitorPhone);
      setPassModalPayload({
        card,
        visitorName: v.visitorName,
        phone: isValidIndianMobile(cleanHistPhone) ? cleanHistPhone : undefined,
        inviteText: message,
      });
    } catch {
      onShowToast('Could not generate QR pass image.');
    } finally {
      setLoadingHistoryPassId(null);
    }
  };

  const handleDraftAiInvite = async () => {
    setDraftingInvite(true);
    const { destination } = getSelectedDestination();
    try {
      const res = await draftAiInviteApi({
        guestName: guestName.trim() || lastGuestName || 'Guest',
        destination,
        otp: generatedOtp || '0000',
        note: guestNote.trim(),
        appName: cleanAppName,
      });
      if (res.text) {
        setInviteText(res.text);
        onShowToast('Gemini drafted your invite!');
      }
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Could not draft invite with AI.');
    } finally {
      setDraftingInvite(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!inviteText.trim()) return;
    try {
      await navigator.clipboard.writeText(inviteText);
      onShowToast('Invite message copied!');
    } catch {
      onShowToast('Copy failed — please copy manually.');
    }
  };

  const handleAddFamilySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewerIsPrimary || primaryUnitsList.length === 0) return;
    if (familyLimitReached) {
      onShowToast('One Host can add only up to 2 family members.');
      return;
    }
    const name = familyName.trim();
    const emailCheck = validateGoogleEmail(familyEmail, { allowSuperAdmin: true });
    const cleanPhone = normalizeIndianMobile(familyPhone);

    if (!name || name.length < 2 || !/^[A-Za-z][A-Za-z\s.'-]{1,49}$/.test(name)) {
      onShowToast('Enter a valid Name (letters only, at least 2 characters).');
      return;
    }
    if (!emailCheck.valid) {
      setFamilyEmailError(emailCheck.error);
      onShowToast(emailCheck.error);
      return;
    }
    if (familyPhone.trim() && !isValidIndianMobile(cleanPhone)) {
      onShowToast('Enter a valid 10-digit Mobile starting with 6, 7, 8, or 9, or leave it blank.');
      return;
    }
    const myCleanEmail = (session?.email || '').trim().toLowerCase();
    const myCleanPhone = normalizeIndianMobile(session?.phone || '');
    if (
      (myCleanEmail && emailCheck.email === myCleanEmail) ||
      (cleanPhone && myCleanPhone && cleanPhone === myCleanPhone)
    ) {
      const msg = 'You cannot add or send an invite to yourself.';
      setFamilyEmailError(msg);
      onShowToast(msg);
      return;
    }

    const targetUnits = primaryUnitsList.filter(
      (unitName) =>
        !allFlatMembers.some(
          (m) =>
            m.unit.trim().toLowerCase() === unitName.toLowerCase() &&
            (m.email || '').trim().toLowerCase() === emailCheck.email
        )
    );

    if (targetUnits.length === 0) {
      const msg = `This Google ID is already registered for ${allResidentialUnitsText}.`;
      setFamilyEmailError(msg);
      onShowToast(msg);
      return;
    }

    setFamilyEmailError('');
    setAddingFamily(true);
    try {
      await onAddFamilyMember(
        {
          zone: 'RESIDENTIAL',
          name,
          email: emailCheck.email,
          phone: cleanPhone,
          isFamilyMember: true,
        },
        targetUnits
      );
      setFamilyName('');
      setFamilyEmail('');
      setFamilyPhone('');
      onShareInvite(name, emailCheck.email, cleanPhone, targetUnits.join(', '));
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Could not add family member.');
    } finally {
      setAddingFamily(false);
    }
  };

  if (subView === 'history') {
    return (
      <section className="space-y-3.5 max-w-2xl mx-auto w-full">
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 shadow-sm border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSubView('main')}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-sm font-bold transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Host</span>
          </button>
          <span className="text-sm font-bold font-mono-tabular text-slate-500 dark:text-slate-400">
            {historyVisitors.length} {historyVisitors.length === 1 ? 'visit' : 'visits'}
          </span>
        </div>

        <div className="space-y-2">
          {historyVisitors.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-800">
              No recent visitor history.
            </div>
          ) : (
            historyVisitors.map((v) => {
              const cleanHistPhone = normalizeIndianMobile(v.visitorPhone);
              const histMsg =
                v.status === 'PRE_APPROVED'
                  ? `Namaste ${v.visitorName}! Your ${cleanAppName} gate pass for ${v.destination} at SPM NIWAS is ready. Show OTP *${v.passCode}* at the Main Gate for instant entry.`
                  : `Namaste ${v.visitorName}! Welcome to ${v.destination} at SPM NIWAS. Your ${cleanAppName} gate entry has been approved.`;
              const histWaUrl = isValidIndianMobile(cleanHistPhone)
                ? `https://wa.me/91${cleanHistPhone}?text=${encodeURIComponent(histMsg)}`
                : `https://wa.me/?text=${encodeURIComponent(histMsg)}`;
              return (
                <div
                  key={v.id}
                  className="bg-white dark:bg-slate-900 rounded-xl p-3.5 border border-slate-200 dark:border-slate-800 space-y-2 text-sm"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-slate-900 dark:text-slate-100 break-words">
                        {v.visitorName}{' '}
                        <span className="font-normal text-slate-500 dark:text-slate-400">
                          ({v.visitorType})
                        </span>
                      </p>
                      <p className="text-slate-600 dark:text-slate-300 break-words mt-0.5 flex items-center gap-1 flex-wrap">
                        {v.zone === 'OFFICE' ? (
                          <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        ) : (
                          <Home className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        )}
                        <span>{v.destination}</span>
                        <span>·</span>
                        <span className="font-mono-tabular">
                          {formatTimeLabel(v.timeLabel, v.createdAt)}
                        </span>
                      </p>
                      {v.idProof && (
                        <p className="text-blue-700 dark:text-blue-400 font-mono-tabular mt-0.5">
                          ID: {v.idProof}
                        </p>
                      )}
                    </div>
                    <span className="font-bold text-sm text-slate-700 dark:text-slate-300 shrink-0">
                      {v.status.replace('_', ' ')}
                    </span>
                  </div>
                  {(v.status === 'PRE_APPROVED' || v.status === 'APPROVED') && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={loadingHistoryPassId === v.id}
                        onClick={() => handleOpenHistoryQrPass(v, histMsg)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white disabled:opacity-60 text-white dark:text-slate-900 font-bold transition"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>
                          {loadingHistoryPassId === v.id ? 'Creating...' : 'QR Pass Image'}
                        </span>
                      </button>
                      <a
                        href={histWaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold transition"
                      >
                        <Send className="w-3 h-3" />
                        <span>Welcome on WhatsApp</span>
                      </a>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <QrPassShareModal
          payload={passModalPayload}
          appName={cleanAppName}
          onClose={() => setPassModalPayload(null)}
          onShowToast={onShowToast}
        />
      </section>
    );
  }

  if (subView === 'family') {
    return (
      <section className="space-y-3.5 max-w-2xl mx-auto w-full">
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 shadow-sm border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSubView('main')}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-sm font-bold transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Host</span>
          </button>
          <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400 truncate max-w-[55%] text-right">
            {allResidentialUnitsText}
          </span>
        </div>

        {viewerIsPrimary ? (
          familyLimitReached ? (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 space-y-1.5">
              <h3 className="text-lg font-bold text-amber-900 dark:text-amber-200">
                Family Member Limit Reached (2/2)
              </h3>
              <p className="text-sm text-amber-800 dark:text-amber-300 leading-relaxed">
                One Host can add only up to 2 family members. Remove an existing family member below
                if you want to add someone else.
              </p>
            </div>
          ) : (
            <form
              onSubmit={handleAddFamilySubmit}
              className="bg-white dark:bg-slate-900 rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-800 space-y-3"
            >
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Add Family Member ({familyMembersOnly.length}/{MAX_FAMILY_MEMBERS})
                </h3>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  You can add up to 2 family members. They sign in with their Google ID and
                  receive Main Gate alerts for{' '}
                  {primaryUnitsList.length > 1
                    ? `all your flats (${primaryUnitsList.join(', ')})`
                    : activeResidentialUnit}
                  .
                </p>
              </div>
              <div className="space-y-3">
                <input
                  type="text"
                  value={familyName}
                  onChange={(e) => setFamilyName(formatTitleCaseValue(e.target.value))}
                  placeholder="Name *"
                  aria-label="Family Member Name"
                  className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white dark:focus:bg-slate-800"
                />
                <div className="space-y-1">
                  <input
                    type="email"
                    value={familyEmail}
                    onChange={(e) => {
                      setFamilyEmail(e.target.value);
                      if (familyEmailError) setFamilyEmailError('');
                    }}
                    placeholder="Google ID * (Gmail, Googlemail, or Google domain)"
                    aria-label="Family Member Google ID"
                    aria-invalid={Boolean(familyEmailError)}
                    className={`w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border rounded-xl px-4 py-2.5 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:bg-white dark:focus:bg-slate-800 ${
                      familyEmailError
                        ? 'border-rose-400 focus:ring-rose-500'
                        : 'border-slate-200 dark:border-slate-700 focus:ring-blue-500'
                    }`}
                  />
                  {familyEmailError && (
                    <p className="text-sm font-semibold text-rose-600 dark:text-rose-400 px-1">
                      {familyEmailError}
                    </p>
                  )}
                </div>
                <MobileInput
                  value={familyPhone}
                  onChange={(formatted) => setFamilyPhone(formatted)}
                  placeholder="Mobile (Optional)"
                  ariaLabel="Mobile (Optional)"
                  className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm font-bold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono-tabular placeholder:font-sans placeholder:font-medium focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white dark:focus:bg-slate-800"
                />
                <button
                  type="submit"
                  disabled={addingFamily}
                  className="w-full min-h-[46px] bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-sm py-3 rounded-xl shadow-sm transition"
                >
                  {addingFamily ? 'Adding Member...' : 'Add Family Member'}
                </button>
              </div>
            </form>
          )
        ) : (
          <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-2xl p-4 text-sm text-blue-950 dark:text-blue-100 font-medium leading-relaxed">
            Only the <strong>Primary Host</strong> of {allResidentialUnitsText} can add or remove family members.
          </div>
        )}

        <div className="space-y-2">
          <h4 className="text-sm font-bold text-slate-500 dark:text-slate-400 px-1">
            Authorised members of {allResidentialUnitsText}
          </h4>
          {groupedFlatMembers.map((m) => {
            const canInvite =
              viewerIsPrimary && !m.isSelf && !m.isPrimary && Boolean(m.email);
            const canDelete =
              viewerIsPrimary &&
              !m.isPrimary &&
              !m.isSelf &&
              m.deletableIds.length > 0 &&
              groupedFlatMembers.length > 1;
            const coveredText = m.coveredUnits.join(', ');
            return (
              <div
                key={m.key}
                className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2.5"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-lg font-bold text-slate-900 dark:text-slate-100 break-words">
                      {m.name}
                    </p>
                    <span className="text-sm font-semibold text-slate-600 dark:text-slate-400">
                      {m.isPrimary ? 'Primary Host' : 'Family Member'}
                      {m.isSelf ? ' · You' : ''}
                    </span>
                  </div>
                  {m.email ? (
                    <p className="text-sm font-medium text-blue-700 dark:text-blue-400 mt-1 break-all">
                      {m.email}
                    </p>
                  ) : (
                    <p className="text-sm font-semibold text-amber-700 dark:text-amber-400 mt-1">
                      Google ID not linked yet
                    </p>
                  )}
                  {m.phone && (
                    <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5 font-mono-tabular">
                      {displayIndianMobile(m.phone)}
                    </p>
                  )}
                  {uniqueResidentialUnits.length > 1 && (
                    <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 mt-1">
                      {coveredText}
                    </p>
                  )}
                </div>

                {(canInvite || canDelete) && (
                  <div
                    className={`grid ${canInvite && canDelete ? 'grid-cols-2' : 'grid-cols-1'} gap-2 pt-2 border-t border-slate-100 dark:border-slate-800`}
                  >
                    {canInvite && (
                      <button
                        type="button"
                        onClick={() => onShareInvite(m.name, m.email || '', m.phone, coveredText)}
                        className="min-h-[40px] py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition inline-flex items-center justify-center gap-1.5"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Send Invite</span>
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() =>
                          onRequestConfirm({
                            title: 'Delete Family Member',
                            message: `Remove ${m.name} from ${coveredText}? They will lose gate alert and login access.`,
                            onConfirm: () =>
                              onDeleteDirectoryEntry(
                                m.deletableIds.length === 1 ? m.deletableIds[0] : m.deletableIds
                              ),
                          })
                        }
                        className="min-h-[40px] py-2 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-sm font-bold transition inline-flex items-center justify-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  const waGuestUrl = lastGuestPhone
    ? `https://wa.me/91${lastGuestPhone}?text=${encodeURIComponent(inviteText.trim())}`
    : `https://wa.me/?text=${encodeURIComponent(inviteText.trim())}`;

  return (
    <section className="space-y-4 max-w-2xl mx-auto w-full">
      {/* Host Role & Assigned Unit Strip */}
      {session && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 shadow-sm border border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
              {session.name}
            </p>
            <span className="text-sm font-bold text-blue-700 dark:text-blue-400 shrink-0">
              {hostRoleLabel}
            </span>
          </div>
          {(hasOfficeAccess || hasHouseAccess) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 text-sm">
              {hasOfficeAccess && (
                <span className="inline-flex items-center gap-1.5 font-semibold text-blue-800 dark:text-blue-300">
                  <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>{officeLabels.map(extractUnitName).join(', ')}</span>
                </span>
              )}
              {hasHouseAccess && (
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-300">
                  <Home className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{residentialLabels.map(extractUnitName).join(', ')}</span>
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Gate Bell Sound & Lock-Screen Alerts Banner */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 shadow-sm border border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                backgroundPushState === 'active' || hostAlertsEnabled
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                  : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400'
              }`}
            >
              <Bell className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                {backgroundPushState === 'active'
                  ? 'Lock-Screen Alerts Active'
                  : hostAlertsEnabled
                    ? 'Gate Bell Active'
                    : 'Gate Bell & Lock-Screen Alerts'}
              </p>
              <p className="text-sm text-slate-500 dark:text-slate-400 truncate">
                {backgroundPushState === 'active'
                  ? 'Wakes phone via Android notification sound'
                  : backgroundPushState === 'denied'
                    ? 'Notification permission blocked in browser settings'
                    : backgroundPushState === 'vapid_missing'
                      ? 'In-app bell ready (add VAPID keys for off-screen push)'
                      : 'Ring & vibrate on phone even when screen is locked'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={async () => {
                if (onTestHostAlerts) {
                  const res = await onTestHostAlerts();
                  if (res && typeof res.message === 'string') {
                    setPushFeedback(res);
                  }
                } else {
                  unlockSharedAudioContext();
                  playGateDoorbellChime();
                }
              }}
              className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm transition inline-flex items-center gap-1"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Test</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                const res = await onEnableHostAlerts();
                if (res && typeof res.message === 'string') {
                  setPushFeedback(res);
                }
              }}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl font-bold text-sm transition ${
                backgroundPushState === 'active'
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
              }`}
            >
              {backgroundPushState === 'active'
                ? 'Active'
                : hostAlertsEnabled
                  ? 'Arm Push'
                  : 'Enable'}
            </button>
          </div>
        </div>

        {pushFeedback && (
          <p
            className={`text-sm font-medium px-3 py-2 rounded-xl border ${
              pushFeedback.ok
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
            }`}
          >
            {pushFeedback.message}
          </p>
        )}

        {(hostAlertsEnabled || backgroundPushState === 'active') && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-sm">
            <span className="text-emerald-700 dark:text-emerald-400 font-medium truncate">
              {backgroundPushState === 'active'
                ? 'Background Web Push synced'
                : 'In-app gate bell active'}
            </span>
            <button
              type="button"
              onClick={toggleWakeLock}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg font-bold shrink-0 transition inline-flex items-center gap-1 ${
                wakeLockWanted
                  ? 'bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              <span>Keep Screen Ready: {wakeLockWanted ? 'ON' : 'OFF'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Pending Approval Alerts */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between px-1 gap-2">
          <h3 className="text-sm font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
            Action Required at Main Gate ({pendingVisitors.length})
          </h3>
          <button
            type="button"
            onClick={onRefreshVisitors}
            className="min-h-[36px] text-sm font-bold text-blue-700 dark:text-blue-300 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 border border-blue-200 dark:border-blue-800 px-3 py-1 rounded-lg transition inline-flex items-center gap-1 shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {pendingVisitors.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 text-center text-sm text-slate-500 dark:text-slate-400">
            No visitors waiting at the gate right now.
          </div>
        ) : (
          pendingVisitors.map((v) => {
            const cleanVisitorPhone = normalizeIndianMobile(v.visitorPhone);
            const hasValidPhone = isValidIndianMobile(cleanVisitorPhone);
            const waVerifyMsg = `Namaste ${v.visitorName}, checking on your entry request at the SPM NIWAS Main Gate for ${v.destination}.`;
            const waVerifyUrl = `https://wa.me/91${cleanVisitorPhone}?text=${encodeURIComponent(waVerifyMsg)}`;

            return (
              <div
                key={v.id}
                className="bg-amber-50 dark:bg-amber-950/35 border-2 border-amber-400 dark:border-amber-700 rounded-2xl p-4 shadow-sm space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-amber-900 dark:text-amber-200">
                        Waiting for Approval
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-sm font-bold ${
                          v.zone === 'OFFICE'
                            ? 'text-blue-700 dark:text-blue-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {v.zone === 'OFFICE' ? (
                          <Building2 className="w-3.5 h-3.5" />
                        ) : (
                          <Home className="w-3.5 h-3.5" />
                        )}
                        <span>{v.zone === 'OFFICE' ? 'Office' : 'Residence'}</span>
                      </span>
                    </div>
                    <h4 className="font-bold text-slate-900 dark:text-slate-100 text-lg mt-0.5">
                      {v.visitorName}
                    </h4>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      {v.visitorType} ·{' '}
                      <span className="font-mono-tabular">
                        {hasValidPhone ? displayIndianMobile(cleanVisitorPhone) : v.visitorPhone}
                      </span>
                    </p>
                    <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 mt-0.5">
                      For: {v.destination}
                    </p>
                    {v.vehicleNumber && (
                      <p className="text-sm font-mono-tabular text-slate-600 dark:text-slate-300 mt-0.5">
                        Vehicle: {v.vehicleNumber}
                      </p>
                    )}
                    {v.idProof && (
                      <p className="text-sm font-mono-tabular text-blue-700 dark:text-blue-400 mt-0.5">
                        ID: {v.idProof}
                      </p>
                    )}
                  </div>
                  <span className="text-sm font-bold font-mono-tabular text-slate-600 dark:text-slate-400 shrink-0">
                    {formatTimeLabel(v.timeLabel, v.createdAt)}
                  </span>
                </div>

                {hasValidPhone && (
                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={`tel:+91${cleanVisitorPhone}`}
                      className="min-h-[40px] bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 border border-amber-300 dark:border-amber-700 font-bold text-sm py-2 px-3 rounded-xl transition inline-flex items-center justify-center gap-1.5"
                    >
                      <Phone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      <span>Call Visitor</span>
                    </a>
                    <a
                      href={waVerifyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] bg-white hover:bg-emerald-50 dark:bg-slate-900 dark:hover:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-amber-300 dark:border-amber-700 font-bold text-sm py-2 px-3 rounded-xl transition inline-flex items-center justify-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>WhatsApp</span>
                    </a>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateVisitorStatus(v.id, 'APPROVED')}
                    className="min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm py-2.5 rounded-xl shadow-xs transition inline-flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Approve</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateVisitorStatus(v.id, 'DENIED')}
                    className="min-h-[44px] bg-white hover:bg-rose-50 dark:bg-slate-900 dark:hover:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-bold text-sm py-2.5 rounded-xl transition inline-flex items-center justify-center gap-1.5"
                  >
                    <XCircle className="w-4 h-4" />
                    <span>Deny</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Pre-Approve Guest & AI Invite Generator */}
      <form
        onSubmit={handleGeneratePass}
        className="bg-white dark:bg-slate-900 rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-800 space-y-3"
      >
        <h2 className="font-bold text-slate-900 dark:text-slate-100 text-lg">
          Pre-Approve Guest
        </h2>

        <div className="space-y-2.5">
          <input
            type="text"
            value={guestName}
            onChange={(e) => setGuestName(formatTitleCaseValue(e.target.value))}
            placeholder="Name *"
            aria-label="Pre-approved Guest Name"
            className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white dark:focus:bg-slate-800"
          />
          <MobileInput
            value={guestPhone}
            onChange={(formatted) => setGuestPhone(formatted)}
            placeholder="Mobile (Optional)"
            ariaLabel="Mobile (Optional)"
            className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono-tabular placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white dark:focus:bg-slate-800"
          />
          <select
            value={guestType}
            onChange={(e) => {
              const nextType = e.target.value;
              setGuestType(nextType);
              if (isDualHost) {
                if (nextType === 'Official Visitor') {
                  setPreApproveZone('OFFICE');
                } else {
                  setPreApproveZone('RESIDENTIAL');
                }
              }
            }}
            aria-label="Pre-approved Guest Category"
            className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white dark:focus:bg-slate-800"
          >
            {categoryOptions.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>

          {isDualHost && (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Guest Destination Zone">
              <button
                type="button"
                onClick={() => {
                  setPreApproveZone('OFFICE');
                  if (guestType === 'Domestic Help' || guestType === 'Service / Vendor') {
                    setGuestType('Official Visitor');
                  }
                }}
                className={`min-h-[42px] px-3 py-2 rounded-xl border-2 text-sm font-bold flex items-center justify-center gap-1.5 transition ${
                  preApproveZone === 'OFFICE'
                    ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-100'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700'
                }`}
              >
                <Building2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Office</span>
              </button>
              <button
                type="button"
                onClick={() => setPreApproveZone('RESIDENTIAL')}
                className={`min-h-[42px] px-3 py-2 rounded-xl border-2 text-sm font-bold flex items-center justify-center gap-1.5 transition ${
                  preApproveZone === 'RESIDENTIAL'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/60 dark:text-emerald-100'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700'
                }`}
              >
                <Home className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {extractUnitName(selectedResLabel || residentialLabels[0] || 'Residence')}
                </span>
              </button>
            </div>
          )}

          {(!isDualHost || preApproveZone === 'RESIDENTIAL') && residentialLabels.length > 1 && (
            <select
              value={selectedResLabel || residentialLabels[0]}
              onChange={(e) => setSelectedResLabel(e.target.value)}
              aria-label="Select Residence Flat"
              className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white dark:focus:bg-slate-800"
            >
              {residentialLabels.map((lbl) => (
                <option key={lbl} value={lbl}>
                  {extractUnitName(lbl)}
                </option>
              ))}
            </select>
          )}

          <input
            type="text"
            value={guestNote}
            onChange={(e) => setGuestNote(e.target.value)}
            placeholder="Quick Note / Instructions (Optional)"
            aria-label="Quick Note"
            className="w-full min-h-[44px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white dark:focus:bg-slate-800"
          />
        </div>

        <button
          type="submit"
          disabled={generatingQrCard}
          className="w-full min-h-[48px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 active:scale-[0.99] text-white font-bold text-sm py-3 rounded-xl shadow-sm transition"
        >
          {generatingQrCard ? 'Generating Pass...' : 'Generate Pass'}
        </button>

        {generatedOtp && (
          <div className="bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/80 rounded-2xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  4-Digit Entry OTP
                </p>
                <p className="text-lg font-black tracking-[0.25em] text-emerald-950 dark:text-emerald-100 font-mono-tabular mt-0.5">
                  {generatedOtp}
                </p>
              </div>
              <button
                type="button"
                disabled={draftingInvite}
                onClick={handleDraftAiInvite}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-sm shadow-xs transition inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{draftingInvite ? 'Drafting...' : 'Draft Invite'}</span>
              </button>
            </div>

            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800/70 bg-white dark:bg-slate-900 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <QrCode className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>Mobile QR Pass Card</span>
                </p>
                {qrPassCard && (
                  <button
                    type="button"
                    onClick={() =>
                      setPassModalPayload({
                        card: qrPassCard,
                        visitorName: lastGuestName || guestName.trim() || 'Guest',
                        phone: lastGuestPhone || undefined,
                        inviteText: inviteText.trim(),
                      })
                    }
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-bold inline-flex items-center gap-1 transition"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Full Preview</span>
                  </button>
                )}
              </div>

              {generatingQrCard ? (
                <div className="h-40 rounded-xl bg-slate-50 dark:bg-slate-800 border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
                  Generating mobile QR pass image...
                </div>
              ) : qrPassCard ? (
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setPassModalPayload({
                        card: qrPassCard,
                        visitorName: lastGuestName || guestName.trim() || 'Guest',
                        phone: lastGuestPhone || undefined,
                        inviteText: inviteText.trim(),
                      })
                    }
                    className="w-28 shrink-0 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 shadow-sm hover:opacity-95 transition"
                  >
                    <img
                      src={qrPassCard.dataUrl}
                      alt={`QR Entry Pass for ${lastGuestName || 'Guest'}`}
                      className="w-full h-auto block"
                    />
                  </button>
                  <div className="flex-1 min-w-0 space-y-2">
                    <button
                      type="button"
                      disabled={sharingQr}
                      onClick={handleShareGeneratedQr}
                      className="w-full min-h-[42px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-sm py-2 px-3 rounded-xl shadow-xs transition flex items-center justify-center gap-1.5"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>{sharingQr ? 'Sharing...' : 'Share QR Image'}</span>
                    </button>
                    <a
                      href={qrPassCard.dataUrl}
                      download={qrPassCard.fileName}
                      onClick={() => onShowToast('Downloading QR Pass PNG...')}
                      className="w-full min-h-[40px] bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 font-bold text-sm py-2 px-3 rounded-xl transition flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PNG</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyGeneratedQrImage}
                      className="w-full min-h-[40px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-sm py-2 px-3 rounded-xl transition flex items-center justify-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy QR Image</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            <textarea
              rows={3}
              value={inviteText}
              onChange={(e) => setInviteText(e.target.value)}
              className="w-full bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 rounded-xl p-2.5 text-sm text-slate-800 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />

            <div className="grid grid-cols-2 gap-2">
              <a
                href={waGuestUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm py-2.5 px-3 rounded-xl shadow-xs transition flex items-center justify-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send on WhatsApp</span>
              </a>
              <button
                type="button"
                onClick={handleCopyInvite}
                className="min-h-[44px] bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 font-bold text-sm py-2.5 px-3 rounded-xl transition flex items-center justify-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Message</span>
              </button>
            </div>
          </div>
        )}
      </form>

      {/* Sub-View Navigation Buttons */}
      <button
        type="button"
        onClick={() => setSubView('history')}
        className="w-full min-h-[60px] bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/80 active:scale-[0.99] rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 transition"
      >
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-center shrink-0">
            <History className="w-5 h-5" />
          </span>
          <div className="text-left">
            <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
              My Visitor History
            </p>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {historyVisitors.length} visits · Past & pre-approved visitors
            </p>
          </div>
        </div>
        <ArrowRight className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
      </button>

      {uniqueResidentialUnits.length > 0 && (
        <button
          type="button"
          onClick={() => setSubView('family')}
          className="w-full min-h-[60px] bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/80 active:scale-[0.99] rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-800 flex items-center justify-between transition"
        >
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </span>
            <div className="text-left">
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Add / Manage Family
              </p>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {familyMembersOnly.length}/{MAX_FAMILY_MEMBERS} family added · Parallel gate approval
              </p>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
        </button>
      )}

      <QrPassShareModal
        payload={passModalPayload}
        appName={cleanAppName}
        onClose={() => setPassModalPayload(null)}
        onShowToast={onShowToast}
      />
    </section>
  );
};
