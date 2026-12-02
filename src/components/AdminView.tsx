import React, { useEffect, useRef, useState } from 'react';
import {
  Building,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Edit3,
  Home,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  ConfirmDialogConfig,
  DirectoryEntry,
  VisitorRecord,
} from '../types/swagat';
import {
  displayIndianMobile,
  formatDateTime,
  formatTitleCaseValue,
  isSameUnit,
  isValidIndianMobile,
  normalizeIndianMobile,
  validateGoogleEmail,
} from '../utils/formatters';
import { generateSecurityBriefingApi } from '../services/api';
import { MobileInput } from './MobileInput';

interface AdminViewProps {
  visitors: VisitorRecord[];
  directory: DirectoryEntry[];
  housingUnits: string[];
  onDeleteVisitors: (ids: string[]) => Promise<void>;
  onAddDirectoryEntries: (entries: Array<Omit<DirectoryEntry, 'id'>>) => Promise<void>;
  onUpdateDirectoryEntries: (
    updates: Array<{ id: string; patch: Partial<DirectoryEntry> }>
  ) => Promise<void>;
  onAddHousingUnits: (unitsText: string) => Promise<{ added: string[] }>;
  onDeleteHousingUnit: (unit: string) => Promise<void>;
  onTagHostToHousingUnit: (hostKey: string, unit: string) => Promise<void>;
  onDeleteDirectoryEntry: (id: string) => Promise<void>;
  onDeleteUser: (opts: { email?: string; phone?: string; id?: string }) => Promise<void>;
  onShareInvite: (name: string, email: string, phone?: string, unit?: string) => void;
  onRequestConfirm: (cfg: ConfirmDialogConfig) => void;
  onShowToast: (msg: string) => void;
}

type AdminSection = 'none' | 'users' | 'housing';

interface ConsolidatedUser {
  userKey: string;
  primaryId: string;
  name: string;
  email: string;
  phone: string;
  officeRec: DirectoryEntry | null;
  resRecs: DirectoryEntry[];
  guardRec: DirectoryEntry | null;
  allEntries: DirectoryEntry[];
  category: 'OFFICE' | 'OFFICE_RES' | 'RESIDENT' | 'FAMILY' | 'GUARD';
}

export const AdminView: React.FC<AdminViewProps> = ({
  visitors,
  directory,
  housingUnits,
  onDeleteVisitors,
  onAddDirectoryEntries,
  onUpdateDirectoryEntries,
  onAddHousingUnits,
  onDeleteHousingUnit,
  onTagHostToHousingUnit,
  onDeleteDirectoryEntry,
  onDeleteUser,
  onShareInvite,
  onRequestConfirm,
  onShowToast,
}) => {
  const [gateFeedOpen, setGateFeedOpen] = useState(false);
  const [openSection, setOpenSection] = useState<AdminSection>('none');
  const [showAddUser, setShowAddUser] = useState(false);
  const prunedVisitorIdsRef = useRef<Set<string>>(new Set());

  // Add User Form
  const [newCategory, setNewCategory] = useState<'OFFICE' | 'GUARD'>('OFFICE');
  const [newOfficeUnit, setNewOfficeUnit] = useState('');
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [savingUser, setSavingUser] = useState(false);

  // Edit User Form
  const [editingUserKey, setEditingUserKey] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUnit, setEditUnit] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editEmailError, setEditEmailError] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editPhoneError, setEditPhoneError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Housing Units State
  const [housingTab, setHousingTab] = useState<'tag' | 'tagged' | 'houses'>('tag');
  const [showAddHouseBox, setShowAddHouseBox] = useState(false);
  const [housingInputText, setHousingInputText] = useState('');
  const [savingHouses, setSavingHouses] = useState(false);
  const [hostSearchQuery, setHostSearchQuery] = useState('');
  const [unitSearchQuery, setUnitSearchQuery] = useState('');
  const [selectedTagHostKey, setSelectedTagHostKey] = useState('');
  const [selectedTagUnit, setSelectedTagUnit] = useState('');
  const [hostDropdownOpen, setHostDropdownOpen] = useState(false);
  const [unitDropdownOpen, setUnitDropdownOpen] = useState(false);
  const [taggingHost, setTaggingHost] = useState(false);
  const hostPickerRef = useRef<HTMLDivElement>(null);
  const unitPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (hostPickerRef.current && !hostPickerRef.current.contains(e.target as Node)) {
        setHostDropdownOpen(false);
      }
      if (unitPickerRef.current && !unitPickerRef.current.contains(e.target as Node)) {
        setUnitDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // AI Security Briefing
  const [briefingText, setBriefingText] = useState('');
  const [briefingError, setBriefingError] = useState('');
  const [briefingLoading, setBriefingLoading] = useState(false);

  const officeInside = visitors.filter((v) => v.zone === 'OFFICE' && v.status === 'APPROVED').length;
  const resInside = visitors.filter((v) => v.zone === 'RESIDENTIAL' && v.status === 'APPROVED').length;
  const pendingCount = visitors.filter((v) => v.status === 'PENDING').length;
  const preApprovedCount = visitors.filter((v) => v.status === 'PRE_APPROVED').length;
  const todayDateStr = new Date().toDateString();
  const todayLogs = visitors.filter((v) => new Date(v.createdAt).toDateString() === todayDateStr).length;

  const sortedByLatestActivity = [...visitors].sort(
    (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)
  );

  const liveGateActivities: VisitorRecord[] = (() => {
    const seenVisitors = new Set<string>();
    const latestPerVisitor: VisitorRecord[] = [];
    for (const v of sortedByLatestActivity) {
      const phoneDigits = normalizeIndianMobile(v.visitorPhone);
      const visitorKey = isValidIndianMobile(phoneDigits)
        ? `PHONE_${phoneDigits}`
        : `NAME_${v.visitorName.trim().toLowerCase()}`;
      if (seenVisitors.has(visitorKey)) continue;
      seenVisitors.add(visitorKey);
      latestPerVisitor.push(v);
      if (latestPerVisitor.length >= 50) break;
    }
    return latestPerVisitor;
  })();

  useEffect(() => {
    if (sortedByLatestActivity.length <= 50) return;
    const olderIds = sortedByLatestActivity
      .slice(50)
      .map((v) => v.id)
      .filter((id) => !prunedVisitorIdsRef.current.has(id));
    if (olderIds.length === 0) return;
    olderIds.forEach((id) => prunedVisitorIdsRef.current.add(id));
    onDeleteVisitors(olderIds).catch(() => {
      // Do not retry continuously on transient errors
    });
  }, [sortedByLatestActivity, onDeleteVisitors]);

  // Consolidate directory entries by Google ID (fallback phone/id for legacy records)
  const consolidated: ConsolidatedUser[] = (() => {
    const groupedMap = new Map<string, Omit<ConsolidatedUser, 'category'>>();
    directory.forEach((d) => {
      if (d.zone === 'SUPERADMIN' || d.zone === 'ADMIN') return;
      const cleanEmail = (d.email || '').trim().toLowerCase();
      const cleanPhone = normalizeIndianMobile(d.phone);
      const userKey = cleanEmail
        ? `EMAIL_${cleanEmail}`
        : cleanPhone
          ? `PHONE_${cleanPhone}`
          : `ID_${d.id}`;

      if (!groupedMap.has(userKey)) {
        groupedMap.set(userKey, {
          userKey,
          primaryId: d.id,
          name: d.name,
          email: cleanEmail,
          phone: cleanPhone || d.phone || '',
          officeRec: null,
          resRecs: [],
          guardRec: null,
          allEntries: [],
        });
      }
      const g = groupedMap.get(userKey)!;
      g.allEntries.push(d);
      if (!g.email && cleanEmail) g.email = cleanEmail;
      if (!g.phone && cleanPhone) g.phone = cleanPhone;
      if (d.zone === 'OFFICE') g.officeRec = d;
      else if (d.zone === 'RESIDENTIAL') g.resRecs.push(d);
      else if (d.zone === 'GUARD') g.guardRec = d;
    });

    return Array.from(groupedMap.values()).map((g) => {
      const hasPrimaryRes = g.resRecs.some((r) => !r.isFamilyMember);
      const isFamilyOnly =
        !g.officeRec &&
        !g.guardRec &&
        g.resRecs.length > 0 &&
        g.resRecs.every((r) => r.isFamilyMember === true);
      let category: ConsolidatedUser['category'] = 'OFFICE';
      if (g.guardRec) category = 'GUARD';
      else if (g.officeRec && hasPrimaryRes) category = 'OFFICE_RES';
      else if (g.officeRec) category = 'OFFICE';
      else if (isFamilyOnly) category = 'FAMILY';
      else if (g.resRecs.length > 0) category = 'RESIDENT';
      return { ...g, category };
    });
  })();

  const handleGenerateBriefing = async () => {
    setBriefingLoading(true);
    setBriefingError('');
    try {
      const res = await generateSecurityBriefingApi({
        totalLogs: visitors.length,
        todayLogs,
        officeInside,
        resInside,
        pendingCount,
        preApprovedCount,
      });
      const cleaned = (res.text || '')
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/__(.*?)__/g, '$1')
        .replace(/^\s*[-*]\s+/gm, '• ')
        .trim();
      if (!cleaned) {
        throw new Error('AI Briefing returned an empty response. Please try again.');
      }
      setBriefingText(cleaned);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not generate AI briefing.';
      setBriefingError(msg);
      onShowToast(msg);
    } finally {
      setBriefingLoading(false);
    }
  };

  const handleAddUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    const emailCheck = validateGoogleEmail(newEmail, { allowSuperAdmin: true });
    const cleanPhone = normalizeIndianMobile(newPhone);
    const officeUnit = newOfficeUnit.trim();

    if (!name) {
      onShowToast('Enter Full Name.');
      return;
    }
    if (newCategory === 'OFFICE' && !officeUnit) {
      onShowToast('Enter the Designation.');
      return;
    }
    if (!emailCheck.valid) {
      setEmailError(emailCheck.error);
      onShowToast(emailCheck.error);
      return;
    }
    if (consolidated.some((u) => u.email === emailCheck.email)) {
      const msg = 'This Google ID is already registered in Users.';
      setEmailError(msg);
      onShowToast(msg);
      return;
    }
    if (!isValidIndianMobile(cleanPhone)) {
      setPhoneError('Enter a valid 10-digit Mobile starting with 6, 7, 8, or 9.');
      onShowToast('Enter a valid 10-digit Mobile starting with 6, 7, 8, or 9.');
      return;
    }

    const assignedUnit =
      newCategory === 'GUARD' ? officeUnit || 'Main Gate' : officeUnit;

    setEmailError('');
    setPhoneError('');
    setSavingUser(true);
    try {
      await onAddDirectoryEntries([
        {
          zone: newCategory,
          unit: assignedUnit,
          name,
          email: emailCheck.email,
          phone: cleanPhone,
        },
      ]);
      setNewOfficeUnit('');
      setNewName('');
      setNewEmail('');
      setNewPhone('');
      setOpenSection('users');
      setShowAddUser(false);
      onShareInvite(name, emailCheck.email, cleanPhone, assignedUnit);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Could not register user.');
    } finally {
      setSavingUser(false);
    }
  };

  const handleSaveUserEdit = async (item: ConsolidatedUser) => {
    const name = editName.trim();
    const unit = editUnit.trim();
    const emailCheck = validateGoogleEmail(editEmail, { allowSuperAdmin: true });
    const cleanPhone = normalizeIndianMobile(editPhone);

    if (!name) {
      onShowToast('Enter Full Name.');
      return;
    }
    if (!emailCheck.valid) {
      setEditEmailError(emailCheck.error);
      onShowToast(emailCheck.error);
      return;
    }
    if (
      consolidated.some(
        (u) => u.userKey !== item.userKey && u.email === emailCheck.email
      )
    ) {
      const msg = 'Another user already uses this Google ID.';
      setEditEmailError(msg);
      onShowToast(msg);
      return;
    }
    if (editPhone.trim() && !isValidIndianMobile(cleanPhone)) {
      setEditPhoneError('Enter a valid 10-digit Mobile starting with 6, 7, 8, or 9.');
      onShowToast('Enter a valid 10-digit Mobile starting with 6, 7, 8, or 9.');
      return;
    }

    setSavingEdit(true);
    try {
      const primaryUnitTarget = item.guardRec || item.officeRec;
      const updates = item.allEntries.map((entry) => ({
        id: entry.id,
        patch: {
          name,
          email: emailCheck.email,
          phone: cleanPhone,
          ...(primaryUnitTarget && entry.id === primaryUnitTarget.id && unit
            ? { unit }
            : {}),
        },
      }));
      await onUpdateDirectoryEntries(updates);
      setEditingUserKey(null);
      setEditEmailError('');
      setEditPhoneError('');
      onShowToast(`Updated ${name}'s details.`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Could not update user.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAddHousesSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!housingInputText.trim()) {
      onShowToast('Enter at least one housing unit (comma separated).');
      return;
    }
    setSavingHouses(true);
    try {
      const res = await onAddHousingUnits(housingInputText);
      if (res.added.length > 0) {
        onShowToast(
          `Added ${res.added.length} housing ${res.added.length === 1 ? 'unit' : 'units'}.`
        );
        setHousingInputText('');
        setShowAddHouseBox(false);
      } else {
        onShowToast('All entered housing units already exist.');
      }
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Could not add housing units.');
    } finally {
      setSavingHouses(false);
    }
  };

  const taggableHosts = consolidated.filter(
    (u) => u.category === 'OFFICE' || u.category === 'OFFICE_RES' || u.category === 'RESIDENT'
  );
  const taggedStaff = consolidated.filter(
    (u) => u.category !== 'FAMILY' && u.resRecs.some((r) => !r.isFamilyMember)
  );

  const filteredTagHosts = taggableHosts
    .filter((h) => {
      const q = hostSearchQuery.trim().toLowerCase();
      if (!q) return true;
      return h.name.toLowerCase().includes(q) || h.email.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      const aTagged = a.resRecs.some((r) => !r.isFamilyMember) ? 1 : 0;
      const bTagged = b.resRecs.some((r) => !r.isFamilyMember) ? 1 : 0;
      return aTagged - bTagged;
    });

  const filteredHousingUnits = housingUnits
    .filter((unit) => {
      const q = unitSearchQuery.trim().toLowerCase();
      if (!q) return true;
      return unit.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      const aAssigned = directory.some(
        (d) => d.zone === 'RESIDENTIAL' && !d.isFamilyMember && isSameUnit(d.unit, a)
      )
        ? 1
        : 0;
      const bAssigned = directory.some(
        (d) => d.zone === 'RESIDENTIAL' && !d.isFamilyMember && isSameUnit(d.unit, b)
      )
        ? 1
        : 0;
      return aAssigned - bAssigned;
    });

  const selectedTagHost =
    taggableHosts.find((h) => h.userKey === selectedTagHostKey) || null;
  const selectedTagUnitValue =
    housingUnits.find((u) => u === selectedTagUnit) || '';

  const selectedHostExistingFlats = selectedTagHost
    ? selectedTagHost.resRecs.filter((r) => !r.isFamilyMember)
    : [];
  const selectedUnitExistingHosts = selectedTagUnitValue
    ? directory.filter(
        (d) =>
          d.zone === 'RESIDENTIAL' &&
          !d.isFamilyMember &&
          isSameUnit(d.unit, selectedTagUnitValue)
      )
    : [];

  const isHostAlreadyTagged = selectedHostExistingFlats.length > 0;
  const isUnitAlreadyTagged = selectedUnitExistingHosts.length > 0;

  const handleConfirmTagHost = async () => {
    if (!selectedTagHost || !selectedTagUnitValue) {
      onShowToast('Select both a host and a housing unit.');
      return;
    }
    if (!selectedTagHost.email) {
      onShowToast(`Add a Google ID for ${selectedTagHost.name} in Users → Added Users first.`);
      return;
    }
    if (isHostAlreadyTagged) {
      onShowToast(
        `${selectedTagHost.name} is already tagged to ${selectedHostExistingFlats[0].unit}. Untag it first.`
      );
      return;
    }
    if (isUnitAlreadyTagged) {
      onShowToast(
        `${selectedTagUnitValue} is already tagged to ${selectedUnitExistingHosts[0].name}. Untag it first.`
      );
      return;
    }
    setTaggingHost(true);
    try {
      await onTagHostToHousingUnit(selectedTagHost.email, selectedTagUnitValue);
      setSelectedTagHostKey('');
      setSelectedTagUnit('');
      setHostSearchQuery('');
      setUnitSearchQuery('');
      setHostDropdownOpen(false);
      setUnitDropdownOpen(false);
    } finally {
      setTaggingHost(false);
    }
  };

  return (
    <section className="space-y-4 w-full">
      {/* Overview Section */}
      <div className="space-y-4">
        {/* Live Campus Headcount + AI Security Briefing */}
        <div className="space-y-2.5">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="bg-blue-600 dark:bg-blue-700 text-white rounded-2xl p-3.5 shadow-sm min-w-0 flex flex-col justify-between">
              <p className="text-sm font-bold text-blue-100 leading-tight">Office Inside</p>
              <p className="text-lg font-extrabold font-mono-tabular mt-1">{officeInside}</p>
              <p className="text-sm text-blue-100/90 mt-0.5 truncate">Corporate</p>
            </div>
            <div className="bg-emerald-600 dark:bg-emerald-700 text-white rounded-2xl p-3.5 shadow-sm min-w-0 flex flex-col justify-between">
              <p className="text-sm font-bold text-emerald-100 leading-tight">Residential</p>
              <p className="text-lg font-extrabold font-mono-tabular mt-1">{resInside}</p>
              <p className="text-sm text-emerald-100/90 mt-0.5 truncate">Flats</p>
            </div>
            <button
              type="button"
              onClick={handleGenerateBriefing}
              disabled={briefingLoading}
              className="bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 active:scale-95 text-slate-900 dark:text-slate-100 rounded-2xl p-3.5 shadow-sm border border-slate-200 dark:border-slate-800 min-w-0 flex flex-col justify-between text-left transition"
            >
              <p className="text-sm font-bold text-blue-700 dark:text-blue-400 leading-tight">
                AI Briefing
              </p>
              <Sparkles className="w-5 h-5 text-blue-600 dark:text-blue-400 mt-1" />
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {briefingLoading ? 'Loading...' : briefingText ? 'Tap to refresh' : 'Tap to view'}
              </p>
            </button>
          </div>

          {(briefingText || briefingLoading || briefingError) && (
            <div
              className={`rounded-2xl p-4 text-sm leading-relaxed shadow-sm border ${
                briefingError && !briefingLoading
                  ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              {briefingLoading ? (
                <span>Analyzing live Office & Residential gate movements...</span>
              ) : (
                <div className="flex items-start justify-between gap-2">
                  <div className="whitespace-pre-line flex-1 min-w-0">
                    {briefingError || briefingText}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setBriefingText('');
                      setBriefingError('');
                    }}
                    aria-label="Close AI Briefing"
                    className="p-1.5 -mt-1 -mr-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Live Gate Activity Feed */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-800 overflow-hidden">
          <button
            type="button"
            onClick={() => setGateFeedOpen((prev) => !prev)}
            className="w-full min-h-[44px] flex items-center justify-between gap-2 text-left"
          >
            <div className="flex items-center gap-2.5">
              <ClipboardList className="w-4 h-4 text-slate-700 dark:text-slate-300" />
              <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">
                Live Gate Activity
              </h3>
              <span className="text-sm font-semibold text-slate-500 dark:text-slate-400 font-mono-tabular">
                {liveGateActivities.length} {liveGateActivities.length === 1 ? 'entry' : 'entries'}
              </span>
            </div>
            <span className="text-slate-500 dark:text-slate-400 p-1">
              {gateFeedOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </button>

          {gateFeedOpen && (
            <div className="max-h-96 overflow-y-auto space-y-2 pr-0.5 mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800">
              {liveGateActivities.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-4">
                  No gate activity recorded yet.
                </p>
              ) : (
                liveGateActivities.map((v) => {
                  const statusMeta: Record<VisitorRecord['status'], { label: string; cls: string }> = {
                    PRE_APPROVED: { label: 'Pre-Approved', cls: 'text-blue-700 dark:text-blue-400' },
                    PENDING: { label: 'Waiting Approval', cls: 'text-amber-700 dark:text-amber-400' },
                    APPROVED: { label: 'Entered', cls: 'text-emerald-700 dark:text-emerald-400' },
                    CHECKED_OUT: { label: 'Left', cls: 'text-slate-600 dark:text-slate-300' },
                    DENIED: { label: 'Denied', cls: 'text-rose-700 dark:text-rose-400' },
                  };
                  const activity = statusMeta[v.status] || {
                    label: v.status.replace('_', ' '),
                    cls: 'text-slate-700 dark:text-slate-300',
                  };
                  const activityAt = v.updatedAt || v.createdAt;
                  return (
                    <div
                      key={v.id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 space-y-1 text-sm"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-slate-900 dark:text-slate-100 truncate">
                          {v.visitorName}
                        </p>
                        <span className={`text-sm font-bold shrink-0 ${activity.cls}`}>
                          {activity.label}
                        </span>
                      </div>
                      <p className="text-slate-500 dark:text-slate-400 truncate">
                        {v.destination}
                      </p>
                      <p className="text-sm font-medium text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {formatDateTime(activityAt)}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Management Section: Users & Housing Units */}
      <div className="space-y-3">
        {/* 1. Users Toggle */}
        <button
          type="button"
          onClick={() => {
            setOpenSection((prev) => {
              const next = prev === 'users' ? 'none' : 'users';
              if (next === 'users') setShowAddUser(false);
              return next;
            });
          }}
          className="w-full min-h-[52px] bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/80 text-slate-900 dark:text-slate-100 font-bold text-lg py-3.5 px-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 flex items-center justify-between transition"
        >
          <span className="flex items-center gap-2.5">
            <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Users</span>
            <span className="text-sm font-semibold text-slate-500 dark:text-slate-400 font-mono-tabular">
              {consolidated.length}
            </span>
          </span>
          {openSection === 'users' ? (
            <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          )}
        </button>

        {openSection === 'users' && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-800 space-y-3">
            {showAddUser ? (
              <form onSubmit={handleAddUserSubmit} className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">
                      Add User
                    </h3>
                    <p className="text-sm text-slate-500 dark:text-slate-400">
                      Sign-in is through Google ID; Mobile is saved for WhatsApp & contact
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddUser(false);
                      setEmailError('');
                      setPhoneError('');
                    }}
                    aria-label="Close Add User screen"
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 shrink-0 transition"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="bg-slate-50 dark:bg-slate-800/70 rounded-xl p-3.5 border border-slate-200 dark:border-slate-700 space-y-2.5">
                  <div
                    role="radiogroup"
                    aria-label="Staff Category"
                    className="grid grid-cols-2 gap-2"
                  >
                    {[
                      { value: 'OFFICE' as const, label: 'Office Staff' },
                      { value: 'GUARD' as const, label: 'Security Guard' },
                    ].map((opt) => {
                      const selected = newCategory === opt.value;
                      return (
                        <label
                          key={opt.value}
                          className={`min-h-[44px] flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border text-sm font-semibold cursor-pointer transition ${
                            selected
                              ? 'bg-blue-50 border-blue-500 text-blue-900 dark:bg-blue-950/60 dark:border-blue-500 dark:text-blue-100 shadow-xs'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <input
                            type="radio"
                            name="staffCategory"
                            value={opt.value}
                            checked={selected}
                            onChange={() => setNewCategory(opt.value)}
                            className="w-4 h-4 accent-blue-600 shrink-0"
                          />
                          <span>{opt.label}</span>
                        </label>
                      );
                    })}
                  </div>

                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(formatTitleCaseValue(e.target.value))}
                    placeholder="Full Name *"
                    className="w-full min-h-[44px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />

                  <input
                    type="text"
                    value={newOfficeUnit}
                    onChange={(e) => setNewOfficeUnit(formatTitleCaseValue(e.target.value))}
                    placeholder={newCategory === 'GUARD' ? 'Gate / Post (Main Gate)' : 'Designation *'}
                    className="w-full min-h-[44px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />

                  <div className="space-y-1">
                    <input
                      type="email"
                      value={newEmail}
                      onChange={(e) => {
                        setNewEmail(e.target.value);
                        if (emailError) setEmailError('');
                      }}
                      placeholder="Google ID * (Gmail, Googlemail, or Google domain)"
                      aria-label="Google ID"
                      aria-invalid={Boolean(emailError)}
                      className={`w-full min-h-[44px] bg-white dark:bg-slate-900 border rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 placeholder:font-normal focus:outline-none focus:ring-2 ${
                        emailError
                          ? 'border-rose-400 focus:ring-rose-500'
                          : 'border-slate-200 dark:border-slate-700 focus:ring-blue-500'
                      }`}
                    />
                    {emailError && (
                      <p className="text-sm font-semibold text-rose-600 dark:text-rose-400 px-1">
                        {emailError}
                      </p>
                    )}
                  </div>

                  <MobileInput
                    value={newPhone}
                    onChange={(formatted) => setNewPhone(formatted)}
                    placeholder="Mobile *"
                    ariaLabel="Mobile"
                    externalError={phoneError}
                    onErrorChange={(err) => setPhoneError(err)}
                    className="w-full min-h-[44px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono-tabular placeholder:font-sans placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />

                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={savingUser}
                      className="flex-1 min-h-[46px] bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-sm py-3 px-4 rounded-xl shadow-xs transition"
                    >
                      {savingUser ? 'Registering...' : 'Register User'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddUser(false);
                        setEmailError('');
                        setPhoneError('');
                      }}
                      className="min-h-[46px] px-4 py-3 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm transition"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                    Added Users ({consolidated.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingUserKey(null);
                      setShowAddUser(true);
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold inline-flex items-center gap-1.5 shrink-0 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add User</span>
                  </button>
                </div>

                <div className="max-h-[28rem] overflow-y-auto space-y-3 pr-0.5">
                  {consolidated.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-6 bg-slate-50 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">
                      No users found.
                    </p>
                  ) : (
                    consolidated.map((item) => {
                    const categoryLabelMap: Record<ConsolidatedUser['category'], { label: string; cls: string }> = {
                      GUARD: { label: 'Security Guard', cls: 'text-amber-700 dark:text-amber-400' },
                      OFFICE_RES: { label: 'Office with Residence', cls: 'text-emerald-700 dark:text-emerald-400' },
                      OFFICE: { label: 'Office Staff', cls: 'text-blue-700 dark:text-blue-400' },
                      RESIDENT: { label: 'Resident Host', cls: 'text-emerald-700 dark:text-emerald-400' },
                      FAMILY: { label: 'Family Member', cls: 'text-blue-700 dark:text-blue-400' },
                    };
                    const cat = categoryLabelMap[item.category];
                    const officeLine = item.guardRec?.unit || item.officeRec?.unit || '';
                    const flatLine = Array.from(new Set(item.resRecs.map((r) => r.unit))).join(', ');
                    const isEditing = editingUserKey === item.userKey;

                    if (isEditing) {
                      return (
                        <div
                          key={item.userKey}
                          className="rounded-2xl px-4 py-3.5 border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/30 space-y-2.5"
                        >
                          <p className="text-sm font-bold text-blue-800 dark:text-blue-300">
                            Edit User Details
                          </p>
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(formatTitleCaseValue(e.target.value))}
                            placeholder="Full Name *"
                            className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-blue-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                          {(item.officeRec || item.guardRec) && (
                            <input
                              type="text"
                              value={editUnit}
                              onChange={(e) => setEditUnit(formatTitleCaseValue(e.target.value))}
                              placeholder={item.guardRec ? 'Gate / Post' : 'Designation'}
                              className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-blue-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          )}
                          <div className="space-y-1">
                            <input
                              type="email"
                              value={editEmail}
                              onChange={(e) => {
                                setEditEmail(e.target.value);
                                if (editEmailError) setEditEmailError('');
                              }}
                              placeholder="Google ID * (Gmail, Googlemail, or Google domain)"
                              className={`w-full min-h-[40px] bg-white dark:bg-slate-900 border rounded-xl px-3 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 ${
                                editEmailError
                                  ? 'border-rose-400 focus:ring-rose-500'
                                  : 'border-blue-200 dark:border-slate-700 focus:ring-blue-500'
                              }`}
                            />
                            {editEmailError && (
                              <p className="text-sm font-semibold text-rose-600 dark:text-rose-400 px-1">
                                {editEmailError}
                              </p>
                            )}
                          </div>
                          <MobileInput
                            value={editPhone}
                            onChange={(formatted) => setEditPhone(formatted)}
                            placeholder="Mobile"
                            ariaLabel="Mobile"
                            externalError={editPhoneError}
                            onErrorChange={(err) => setEditPhoneError(err)}
                            className="w-full min-h-[40px] bg-white dark:bg-slate-900 border border-blue-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-semibold text-slate-900 dark:text-slate-100 font-mono-tabular focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                          <div className="grid grid-cols-2 gap-2 pt-1">
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={() => handleSaveUserEdit(item)}
                              className="min-h-[40px] py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-bold transition"
                            >
                              {savingEdit ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUserKey(null);
                                setEditEmailError('');
                                setEditPhoneError('');
                              }}
                              className="min-h-[40px] py-2 px-3 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-sm font-bold transition"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={item.userKey}
                        className={`rounded-2xl px-4 py-3.5 border space-y-2.5 ${
                          !item.email
                            ? 'bg-amber-50/75 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700'
                            : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                              {item.name}
                            </p>
                            <span className={`text-sm font-semibold shrink-0 ${cat.cls}`}>
                              {cat.label}
                            </span>
                          </div>
                          {item.email ? (
                            <p className="text-sm font-medium text-blue-700 dark:text-blue-400 break-all">
                              {item.email}
                            </p>
                          ) : (
                            <p className="text-sm font-bold text-amber-800 dark:text-amber-300">
                              Google ID required — tap Edit to add
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-slate-600 dark:text-slate-300">
                            {officeLine && <span>{officeLine}</span>}
                            {officeLine && item.phone && (
                              <span className="text-slate-300 dark:text-slate-600">•</span>
                            )}
                            {item.phone && (
                              <span className="font-mono-tabular">
                                {displayIndianMobile(item.phone)}
                              </span>
                            )}
                          </div>
                        </div>

                        {flatLine && (
                          <div className="text-sm">
                            <span className="font-semibold text-emerald-800 dark:text-emerald-300 inline-flex items-center gap-1.5">
                              <Home className="w-3.5 h-3.5 shrink-0" />
                              <span>{flatLine}</span>
                            </span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-700">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingUserKey(item.userKey);
                              setEditName(item.name);
                              setEditUnit(officeLine);
                              setEditEmail(item.email);
                              setEditEmailError('');
                              setEditPhone(item.phone ? displayIndianMobile(item.phone) : '');
                              setEditPhoneError('');
                            }}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-sm font-bold transition inline-flex items-center gap-1.5"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          {item.email && (
                            <button
                              type="button"
                              onClick={() =>
                                onShareInvite(item.name, item.email, item.phone, officeLine || flatLine)
                              }
                              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition inline-flex items-center gap-1.5"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Invite</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              onRequestConfirm({
                                title: 'Delete User',
                                message: `Delete ${item.name} (${item.email || displayIndianMobile(item.phone)}) from the campus directory?`,
                                onConfirm: () =>
                                  onDeleteUser({
                                    email: item.email || undefined,
                                    phone: item.phone || undefined,
                                    id: item.primaryId,
                                  }),
                              })
                            }
                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-sm font-bold transition inline-flex items-center gap-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* 2. Housing Units Toggle */}
        <button
          type="button"
          onClick={() => setOpenSection((prev) => (prev === 'housing' ? 'none' : 'housing'))}
          className="w-full min-h-[52px] bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800/80 text-slate-900 dark:text-slate-100 font-bold text-lg py-3.5 px-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 flex items-center justify-between transition"
        >
          <span className="flex items-center gap-2.5">
            <Building className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>Housing Units</span>
            <span className="text-sm font-semibold text-slate-500 dark:text-slate-400 font-mono-tabular">
              {housingUnits.length}
            </span>
          </span>
          {openSection === 'housing' ? (
            <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400" />
          )}
        </button>

        {openSection === 'housing' && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                Manage campus flats & tag them against hosts
              </p>
              <button
                type="button"
                onClick={() => setShowAddHouseBox((prev) => !prev)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center gap-1.5 shrink-0 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add House</span>
              </button>
            </div>

            {showAddHouseBox && (
              <form
                onSubmit={handleAddHousesSubmit}
                className="bg-emerald-50/75 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 space-y-2.5"
              >
                <textarea
                  rows={3}
                  value={housingInputText}
                  onChange={(e) => setHousingInputText(e.target.value)}
                  placeholder="Enter housing units separated by commas (e.g., Flat A-101, Flat A-102, Flat B-201, Villa 04)"
                  aria-label="Comma separated housing units"
                  className="w-full bg-white dark:bg-slate-900 border border-emerald-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={savingHouses}
                    className="flex-1 min-h-[42px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold text-sm py-2.5 px-3 rounded-xl transition"
                  >
                    {savingHouses ? 'Saving...' : 'Save Housing Units'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddHouseBox(false);
                      setHousingInputText('');
                    }}
                    className="min-h-[42px] px-4 py-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm transition"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
              {/* 3 Tabs: Tag Hosts | Tagged Staff | Added Houses */}
              <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setHousingTab('tag')}
                  className={`min-h-[44px] px-2 py-1.5 rounded-lg text-sm font-bold leading-tight text-center transition ${
                    housingTab === 'tag'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Tag Staff
                </button>
                <button
                  type="button"
                  onClick={() => setHousingTab('tagged')}
                  className={`min-h-[44px] px-2 py-1.5 rounded-lg text-sm font-bold leading-tight text-center transition ${
                    housingTab === 'tagged'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Tagged Staff ({taggedStaff.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHousingTab('houses')}
                  className={`min-h-[44px] px-2 py-1.5 rounded-lg text-sm font-bold leading-tight text-center transition ${
                    housingTab === 'houses'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Added Houses ({housingUnits.length})
                </button>
              </div>

              {housingTab === 'tag' && (
                <div className="bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-2xl p-3 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {/* First Searchable Bar: Search Host Name */}
                    <div ref={hostPickerRef} className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={hostSearchQuery}
                        onFocus={() => setHostDropdownOpen(true)}
                        onChange={(e) => {
                          setHostSearchQuery(e.target.value);
                          setSelectedTagHostKey('');
                          setHostDropdownOpen(true);
                        }}
                        placeholder="Search host name..."
                        aria-label="Search host name"
                        className="w-full min-h-[44px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-8 pr-8 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                      {hostSearchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setHostSearchQuery('');
                            setSelectedTagHostKey('');
                            setHostDropdownOpen(true);
                          }}
                          aria-label="Clear host search"
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {hostDropdownOpen && (
                        <div className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredTagHosts.length === 0 ? (
                            <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-3">
                              No matching hosts found.
                            </p>
                          ) : (
                            filteredTagHosts.map((h) => {
                              const isSelected = selectedTagHostKey === h.userKey;
                              const currentFlatsList = Array.from(
                                new Set(h.resRecs.filter((r) => !r.isFamilyMember).map((r) => r.unit))
                              );
                              const hostOccupied = currentFlatsList.length > 0;
                              return (
                                <button
                                  key={h.userKey}
                                  type="button"
                                  disabled={hostOccupied}
                                  onClick={() => {
                                    setSelectedTagHostKey(h.userKey);
                                    setHostSearchQuery(h.name);
                                    setHostDropdownOpen(false);
                                  }}
                                  className={`w-full min-h-[44px] text-left px-3 py-2.5 flex items-center justify-between gap-2 transition ${
                                    hostOccupied
                                      ? 'bg-slate-50/70 dark:bg-slate-800/40 opacity-60 cursor-not-allowed'
                                      : isSelected
                                        ? 'bg-blue-50 dark:bg-blue-950/50'
                                        : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                                      {h.name}
                                    </p>
                                    <p className="text-sm text-slate-500 dark:text-slate-400 truncate">
                                      {hostOccupied
                                        ? `Tagged: ${currentFlatsList.join(', ')} · Untag first`
                                        : h.officeRec?.unit || h.email || displayIndianMobile(h.phone)}
                                    </p>
                                  </div>
                                  {isSelected && !hostOccupied && (
                                    <Check className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>

                    {/* Second Searchable Box: Search Created Housing Units */}
                    <div ref={unitPickerRef} className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={unitSearchQuery}
                        onFocus={() => setUnitDropdownOpen(true)}
                        onChange={(e) => {
                          setUnitSearchQuery(e.target.value);
                          setSelectedTagUnit('');
                          setUnitDropdownOpen(true);
                        }}
                        placeholder="Search housing units..."
                        aria-label="Search created housing units"
                        className="w-full min-h-[44px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl pl-8 pr-8 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                      {unitSearchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setUnitSearchQuery('');
                            setSelectedTagUnit('');
                            setUnitDropdownOpen(true);
                          }}
                          aria-label="Clear housing unit search"
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {unitDropdownOpen && (
                        <div className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredHousingUnits.length === 0 ? (
                            <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-3">
                              {housingUnits.length === 0
                                ? 'No housing units created yet.'
                                : 'No matching housing units.'}
                            </p>
                          ) : (
                            filteredHousingUnits.map((unit) => {
                              const isSelected = selectedTagUnit === unit;
                              const unitEntries = directory.filter(
                                (d) => d.zone === 'RESIDENTIAL' && isSameUnit(d.unit, unit)
                              );
                              const primaryEntries = unitEntries.filter((d) => !d.isFamilyMember);
                              const familyCount = unitEntries.length - primaryEntries.length;
                              const unitOccupied = primaryEntries.length > 0;
                              return (
                                <button
                                  key={unit}
                                  type="button"
                                  disabled={unitOccupied}
                                  onClick={() => {
                                    setSelectedTagUnit(unit);
                                    setUnitSearchQuery(unit);
                                    setUnitDropdownOpen(false);
                                  }}
                                  className={`w-full min-h-[44px] text-left px-3 py-2 flex items-center justify-between gap-2 transition ${
                                    unitOccupied
                                      ? 'bg-slate-50/70 dark:bg-slate-800/40 opacity-60 cursor-not-allowed'
                                      : isSelected
                                        ? 'bg-emerald-50 dark:bg-emerald-950/50'
                                        : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <p className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1 truncate">
                                      <Home className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                                      <span className="truncate">{unit}</span>
                                    </p>
                                    <p
                                      className={`text-sm truncate ${
                                        unitOccupied
                                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                          : 'text-slate-500 dark:text-slate-400'
                                      }`}
                                    >
                                      {unitOccupied
                                        ? `Tagged: ${primaryEntries.map((a) => a.name).join(', ')}${
                                            familyCount > 0 ? ` (+${familyCount} family)` : ''
                                          } · Untag first`
                                        : 'Unassigned'}
                                    </p>
                                  </div>
                                  {isSelected && !unitOccupied && (
                                    <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={
                      !selectedTagHost ||
                      !selectedTagUnitValue ||
                      isHostAlreadyTagged ||
                      isUnitAlreadyTagged ||
                      taggingHost
                    }
                    onClick={handleConfirmTagHost}
                    className="w-full min-h-[44px] bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 dark:disabled:bg-slate-700 disabled:text-slate-500 dark:disabled:text-slate-400 text-white font-bold text-sm py-2.5 px-4 rounded-xl transition"
                  >
                    {taggingHost
                      ? 'Tagging...'
                      : !selectedTagHost || !selectedTagUnitValue
                        ? 'Select a Host & a Housing Unit to Tag'
                        : isHostAlreadyTagged
                          ? `${selectedTagHost.name} already tagged to ${selectedHostExistingFlats[0].unit}`
                          : isUnitAlreadyTagged
                            ? `${selectedTagUnitValue} already tagged to ${selectedUnitExistingHosts[0].name}`
                            : `Tag ${selectedTagHost.name} → ${selectedTagUnitValue}`}
                  </button>
                </div>
              )}

              {housingTab === 'tagged' && (
                <div className="max-h-72 overflow-y-auto space-y-2 pr-0.5">
                  {taggedStaff.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-6 bg-slate-50 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">
                      No staff tagged to housing units yet.
                    </p>
                  ) : (
                    taggedStaff.map((staff) => (
                      <div
                        key={staff.userKey}
                        className="rounded-xl px-3 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1"
                      >
                        <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {staff.name}{' '}
                          <span className="font-normal text-sm text-slate-500 dark:text-slate-400">
                            · {staff.officeRec?.unit || (staff.category === 'RESIDENT' ? 'Resident Host' : 'Office Staff')}
                            {staff.email ? ` · ${staff.email}` : ''}
                          </span>
                        </p>
                        {staff.resRecs
                          .filter((r) => !r.isFamilyMember)
                          .map((resEntry) => (
                            <div
                              key={resEntry.id}
                              className="flex items-center justify-between gap-2"
                            >
                              <span className="text-sm font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1 truncate">
                                <Home className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{resEntry.unit}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onRequestConfirm({
                                    title: 'Untag Housing Unit',
                                    message: `Remove ${resEntry.unit} from ${staff.name}?`,
                                    confirmLabel: 'Untag',
                                    onConfirm: () => onDeleteDirectoryEntry(resEntry.id),
                                  })
                                }
                                className="min-h-[34px] px-3 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-sm font-bold shrink-0 transition"
                              >
                                Untag
                              </button>
                            </div>
                          ))}
                      </div>
                    ))
                  )}
                </div>
              )}

              {housingTab === 'houses' && (
                <div className="max-h-72 overflow-y-auto space-y-2 pr-0.5">
                  {housingUnits.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-6 bg-slate-50 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700">
                      No houses added yet. Tap Add House above.
                    </p>
                  ) : (
                    housingUnits.map((unit) => {
                      const unitEntries = directory.filter(
                        (d) => d.zone === 'RESIDENTIAL' && isSameUnit(d.unit, unit)
                      );
                      const primaryEntries = unitEntries.filter((d) => !d.isFamilyMember);
                      const familyCount = unitEntries.length - primaryEntries.length;
                      return (
                        <div
                          key={unit}
                          className="rounded-2xl p-3 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 truncate">
                              <Home className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                              <span className="truncate">{unit}</span>
                            </p>
                            <p
                              className={`text-sm truncate mt-0.5 ${
                                primaryEntries.length > 0
                                  ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {primaryEntries.length > 0
                                ? `Tagged: ${primaryEntries.map((a) => a.name).join(', ')}${
                                    familyCount > 0 ? ` (+${familyCount} family)` : ''
                                  }`
                                : 'Unassigned'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onRequestConfirm({
                                title: 'Remove Housing Unit',
                                message: `Remove ${unit} from Added Houses?`,
                                onConfirm: () => {
                                  if (selectedTagUnit === unit) {
                                    setSelectedTagUnit('');
                                    setUnitSearchQuery('');
                                  }
                                  return onDeleteHousingUnit(unit);
                                },
                              })
                            }
                            aria-label={`Remove ${unit}`}
                            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 shrink-0 transition"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
