import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import type {
  AccessZone,
  AppStatePayload,
  BrandingConfig,
  DirectoryEntry,
  GeofenceConfig,
  RoleType,
  VisitorRecord,
  VisitorStatus,
} from '../types/swagat';
import { DEFAULT_APP_NAME, normalizeAppName } from '../utils/branding';
import {
  formatDirectoryLabel,
  formatTime,
  formatTimeLabel,
  normalizeIndianMobile,
  SUPERADMIN_EMAIL,
} from '../utils/formatters';

function sanitizeIdPart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
}

function hashString(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function makeHousingUnitDocId(unitName: string): string {
  const normalized = unitName.trim().toLowerCase();
  const slug = sanitizeIdPart(normalized).slice(0, 60) || 'unit';
  return `unit_${slug}_${hashString(normalized)}`;
}

function makeRecordId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  return Date.now();
}

function clampRadius(r: unknown): number {
  const num = typeof r === 'number' && Number.isFinite(r) ? r : 100;
  return Math.max(10, Math.min(5000, Math.round(num)));
}

export function makeEmailKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

export function formatFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';

  if (code === 'auth/unauthorized-domain' || rawMessage.includes('auth/unauthorized-domain')) {
    return `Domain "${host}" is not authorized in Firebase Authentication. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code === 'auth/popup-blocked' || rawMessage.includes('auth/popup-blocked')) {
    return 'Google Sign-In popup was blocked by your browser. Allow popups or wait for redirect sign-in.';
  }
  if (code === 'auth/popup-closed-by-user' || rawMessage.includes('auth/popup-closed-by-user')) {
    return 'Google Sign-In popup was closed before completing login. Please try again.';
  }
  if (code === 'auth/cancelled-popup-request' || rawMessage.includes('auth/cancelled-popup-request')) {
    return 'Sign-in request was interrupted. Please tap Continue with Google again.';
  }
  if (code === 'auth/network-request-failed' || rawMessage.includes('auth/network-request-failed')) {
    return 'Network error contacting Google Sign-In. Check your internet connection and retry.';
  }
  if (code === 'auth/operation-not-allowed' || rawMessage.includes('auth/operation-not-allowed')) {
    return 'Google Sign-In provider is disabled in Firebase Console → Authentication → Sign-in method.';
  }
  if (rawMessage.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMessage) as { error?: string; path?: string };
      if (parsed?.error) {
        return parsed.path ? `${parsed.error} (${parsed.path})` : parsed.error;
      }
    } catch {
      // ignore non-JSON
    }
  }
  return rawMessage || 'Google Sign-In failed. Please try again.';
}

export async function signInWithGoogleFirebase(): Promise<User | null> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/popup-blocked') {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

export async function checkGoogleRedirectResult(): Promise<User | null> {
  const result = await getRedirectResult(auth);
  return result ? result.user : null;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export interface ResolvedFirebaseUser {
  authorized: boolean;
  role: RoleType;
  availableRoles: RoleType[];
  isAdmin: boolean;
  isGuard: boolean;
  guardJoinedAt?: Timestamp;
  name: string;
  email: string;
  phone: string;
  allowedUnits: string[];
}

export async function ensureAndResolveFirebaseUser(user: User): Promise<ResolvedFirebaseUser> {
  const email = (user.email || '').trim().toLowerCase();
  const displayName = (user.displayName || email.split('@')[0] || 'SPM NIWAS Member')
    .trim()
    .slice(0, 100);
  const emailVerified = user.emailVerified !== false;
  const isSuperAdmin = emailVerified && email === SUPERADMIN_EMAIL;

  let isApprovedAdmin = false;
  let approvedAdminName = '';
  if (!isSuperAdmin && emailVerified && email) {
    try {
      const approvedSnap = await getDoc(doc(db, 'approvedAdmins', makeEmailKey(email)));
      if (approvedSnap.exists()) {
        isApprovedAdmin = true;
        approvedAdminName = String(approvedSnap.data()?.name || '').trim();
      }
    } catch {
      isApprovedAdmin = false;
    }
  }

  let matchedDirDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
  if (emailVerified && email) {
    try {
      const dirSnap = await getDocs(query(collection(db, 'directory'), where('email', '==', email)));
      matchedDirDocs = dirSnap.docs.map((d) => ({
        id: d.id,
        data: d.data() as Record<string, unknown>,
      }));
    } catch {
      matchedDirDocs = [];
    }
  }

  // Bind verified Google UID to matching Guard/Office/Residential directory entries & destinations
  for (const entry of matchedDirDocs) {
    const zone = String(entry.data.zone || '');
    if (zone !== 'GUARD' && zone !== 'OFFICE' && zone !== 'RESIDENTIAL') continue;
    if (entry.data.uid !== user.uid) {
      await updateDoc(doc(db, 'directory', entry.id), {
        uid: user.uid,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    if (zone === 'OFFICE' || zone === 'RESIDENTIAL') {
      await updateDoc(doc(db, 'destinations', `dest_${entry.id}`), {
        hostUid: user.uid,
      }).catch(() => {});
    }
  }

  const guardEntries = matchedDirDocs
    .filter((e) => e.data.zone === 'GUARD')
    .sort((a, b) => toMillis(b.data.createdAt) - toMillis(a.data.createdAt));
  const hostEntries = matchedDirDocs.filter(
    (e) => e.data.zone === 'OFFICE' || e.data.zone === 'RESIDENTIAL'
  );

  let guardJoinedAt: Timestamp | undefined;
  if (guardEntries.length > 0 && emailVerified) {
    const firstGuard = guardEntries[0];
    const guardRef = doc(db, 'guards', user.uid);
    let guardSnap = await getDocFromServer(guardRef).catch(() => getDoc(guardRef).catch(() => null));
    if (!guardSnap || !guardSnap.exists()) {
      try {
        await setDoc(guardRef, {
          uid: user.uid,
          email: (email || `${user.uid}@spmniwas.local`).slice(0, 120),
          name: String(firstGuard.data.name || displayName).slice(0, 100),
          gateUnit: String(firstGuard.data.unit || 'Main Gate').slice(0, 80),
          claimProof: firstGuard.id,
          createdAt: serverTimestamp(),
        });
        guardSnap = await getDocFromServer(guardRef).catch(() => getDoc(guardRef).catch(() => null));
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `guards/${user.uid}`);
      }
    } else {
      const guardData = guardSnap.data();
      const existingEmail = String(guardData?.email || '').trim().toLowerCase();
      const existingClaimProof = String(guardData?.claimProof || '');
      const hasActiveClaimProof =
        Boolean(existingClaimProof) && guardEntries.some((e) => e.id === existingClaimProof);
      const existingCreatedMs = toMillis(guardData?.createdAt);
      const firstGuardCreatedMs = toMillis(firstGuard.data.createdAt);
      if (
        !hasActiveClaimProof &&
        (firstGuardCreatedMs > existingCreatedMs || (email && existingEmail !== email))
      ) {
        try {
          await updateDoc(guardRef, {
            email: (email || `${user.uid}@spmniwas.local`).slice(0, 120),
            name: String(firstGuard.data.name || displayName).slice(0, 100),
            gateUnit: String(firstGuard.data.unit || 'Main Gate').slice(0, 80),
            claimProof: firstGuard.id,
            createdAt: serverTimestamp(),
          });
          guardSnap = await getDocFromServer(guardRef).catch(() => getDoc(guardRef).catch(() => null));
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `guards/${user.uid}`);
        }
      }
    }
    let rawCreatedAt = guardSnap?.data()?.createdAt;
    if (!(rawCreatedAt instanceof Timestamp)) {
      await new Promise((r) => setTimeout(r, 250));
      guardSnap = await getDocFromServer(guardRef).catch(() => getDoc(guardRef).catch(() => null));
      rawCreatedAt = guardSnap?.data()?.createdAt;
    }
    guardJoinedAt = rawCreatedAt instanceof Timestamp ? rawCreatedAt : Timestamp.now();
  }

  const availableRoles: RoleType[] = [];
  if (isSuperAdmin) availableRoles.push('superadmin');
  else if (isApprovedAdmin) availableRoles.push('admin');
  if (guardEntries.length > 0) availableRoles.push('guard');
  if (hostEntries.length > 0) availableRoles.push('host');

  if (availableRoles.length === 0) {
    return {
      authorized: false,
      role: 'host',
      availableRoles: [],
      isAdmin: false,
      isGuard: false,
      name: displayName,
      email,
      phone: '',
      allowedUnits: [],
    };
  }

  const role = availableRoles[0];
  const isAdmin = isSuperAdmin || isApprovedAdmin;
  const isGuard = guardEntries.length > 0;

  const firstStaffOrGuard = guardEntries[0] || hostEntries[0];
  const resolvedPhone = normalizeIndianMobile(String(firstStaffOrGuard?.data.phone || ''));
  const resolvedName = (
    isSuperAdmin
      ? 'Director SPM NIWAS'
      : approvedAdminName ||
        String(firstStaffOrGuard?.data.name || '') ||
        displayName
  ).slice(0, 100);

  const allowedUnits = hostEntries.map((e) =>
    formatDirectoryLabel({
      id: e.id,
      zone: e.data.zone === 'RESIDENTIAL' ? 'RESIDENTIAL' : 'OFFICE',
      unit: String(e.data.unit || ''),
      name: String(e.data.name || resolvedName),
      phone: String(e.data.phone || ''),
    })
  );

  const userRef = doc(db, 'users', user.uid);
  let profileData: Record<string, unknown> | null = null;
  try {
    const snap = await getDoc(userRef);
    profileData = snap.exists() ? snap.data() : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
  }

  if (!profileData) {
    try {
      await setDoc(userRef, {
        uid: user.uid,
        email: (email || `${user.uid}@spmniwas.local`).slice(0, 120),
        displayName: resolvedName,
        role,
        ...(resolvedPhone ? { phone: resolvedPhone } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}`);
    }
  }

  return {
    authorized: true,
    role,
    availableRoles,
    isAdmin,
    isGuard,
    guardJoinedAt,
    name: resolvedName,
    email,
    phone: resolvedPhone,
    allowedUnits,
  };
}

export async function fsBindUidToOwnDirectoryEntries(
  user: User,
  entries: DirectoryEntry[]
): Promise<void> {
  const userEmail = (user.email || '').trim().toLowerCase();
  if (!userEmail || user.emailVerified === false) return;
  for (const entry of entries) {
    if (entry.zone !== 'GUARD' && entry.zone !== 'OFFICE' && entry.zone !== 'RESIDENTIAL') {
      continue;
    }
    const entryEmail = (entry.email || '').trim().toLowerCase();
    if (entryEmail !== userEmail) continue;
    if (entry.uid !== user.uid) {
      await updateDoc(doc(db, 'directory', entry.id), {
        uid: user.uid,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    if (entry.zone === 'OFFICE' || entry.zone === 'RESIDENTIAL') {
      await updateDoc(doc(db, 'destinations', `dest_${entry.id}`), {
        hostUid: user.uid,
      }).catch(() => {});
    }
  }
}

export async function seedInitialFirestoreIfNeeded(user: User): Promise<void> {
  const settingsSnap = await getDoc(doc(db, 'settings', 'campus')).catch(() => null);
  if (settingsSnap?.exists()) return;

  const dirSnap = await getDocs(collection(db, 'directory')).catch((err) =>
    handleFirestoreError(err, OperationType.LIST, 'directory')
  );
  if (!dirSnap.empty) return;

  const batch = writeBatch(db);
  const seedDirectory: Array<{ id: string } & Omit<DirectoryEntry, 'id'>> = [
    {
      id: 'dir_guard_1',
      zone: 'GUARD',
      unit: 'Main Gate',
      name: 'Ramesh Singh',
      email: 'ramesh.guard@spmniwas.in',
      phone: '9000000001',
    },
    {
      id: 'dir_1',
      zone: 'OFFICE',
      unit: 'IT Dept (Floor 2)',
      name: 'Rahul Sharma',
      email: 'rahul.sharma@spmniwas.in',
      phone: '9876543210',
    },
    {
      id: 'dir_5',
      zone: 'RESIDENTIAL',
      unit: 'Flat A-402',
      name: 'Rahul Sharma',
      email: 'rahul.sharma@spmniwas.in',
      phone: '9876543210',
      isPrimaryHost: true,
    },
    {
      id: 'dir_2',
      zone: 'OFFICE',
      unit: 'HR & Admin (Floor 1)',
      name: 'Priya Nair',
      email: 'priya.nair@spmniwas.in',
      phone: '9822233344',
    },
    {
      id: 'dir_3',
      zone: 'OFFICE',
      unit: 'Finance Wing (Floor 3)',
      name: 'Amitabh Roy',
      email: 'amitabh.roy@spmniwas.in',
      phone: '9833344455',
    },
    {
      id: 'dir_4',
      zone: 'OFFICE',
      unit: 'Executive Lounge',
      name: 'Reception',
      email: 'reception@spmniwas.in',
      phone: '9844455566',
    },
    {
      id: 'dir_6',
      zone: 'RESIDENTIAL',
      unit: 'Flat B-105',
      name: 'Dr. Anita Sen',
      email: 'anita.sen@spmniwas.in',
      phone: '9811122233',
      isPrimaryHost: true,
    },
    {
      id: 'dir_7',
      zone: 'RESIDENTIAL',
      unit: 'Flat A-201',
      name: 'K. Subramanian',
      email: 'k.subramanian@spmniwas.in',
      phone: '9855566677',
      isPrimaryHost: true,
    },
    {
      id: 'dir_8',
      zone: 'RESIDENTIAL',
      unit: 'Flat B-304',
      name: 'Neha Kapoor',
      email: 'neha.kapoor@spmniwas.in',
      phone: '9866677788',
      isPrimaryHost: true,
    },
  ];

  for (const entry of seedDirectory) {
    const { id, ...rest } = entry;
    batch.set(doc(db, 'directory', id), {
      ...rest,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (entry.zone === 'OFFICE' || entry.zone === 'RESIDENTIAL') {
      batch.set(doc(db, 'destinations', `dest_${id}`), {
        zone: entry.zone,
        unit: entry.unit,
        hostName: entry.name,
        label: formatDirectoryLabel(entry),
        ...(entry.email ? { hostEmail: entry.email } : {}),
        createdAt: serverTimestamp(),
      });
    }
  }

  for (const unit of ['Flat A-201', 'Flat A-402', 'Flat B-105', 'Flat B-304']) {
    batch.set(doc(db, 'housingUnits', makeHousingUnitDocId(unit)), {
      name: unit,
      createdAt: serverTimestamp(),
    });
  }

  const now = Date.now();
  const seedVisitors = [
    {
      id: 'vis_1',
      visitorName: 'Arjun Malhotra',
      visitorPhone: '98765 43210',
      visitorType: 'Official Visitor',
      zone: 'OFFICE',
      destination: 'IT Dept (Floor 2) - Rahul Sharma',
      hostPhone: '9876543210',
      hostEmails: ['rahul.sharma@spmniwas.in'],
      createdByUid: user.uid,
      vehicleNumber: 'WB 02 AN 4512',
      passCode: '7391',
      status: 'PENDING',
      timeLabel: formatTime(now - 120000),
    },
    {
      id: 'vis_2',
      visitorName: 'Zomato Delivery',
      visitorPhone: '91234 56789',
      visitorType: 'Delivery',
      zone: 'RESIDENTIAL',
      destination: 'Flat A-402 - Rahul Sharma',
      hostPhone: '9876543210',
      hostEmails: ['rahul.sharma@spmniwas.in'],
      createdByUid: user.uid,
      vehicleNumber: 'WB 06 K 8821',
      passCode: '****',
      status: 'PRE_APPROVED',
      timeLabel: formatTime(now - 300000),
    },
    {
      id: 'vis_3',
      visitorName: 'Meera Krishnan',
      visitorPhone: '99887 76655',
      visitorType: 'Personal Guest',
      zone: 'RESIDENTIAL',
      destination: 'Flat B-105 - Dr. Anita Sen',
      hostPhone: '9811122233',
      hostEmails: ['anita.sen@spmniwas.in'],
      createdByUid: user.uid,
      vehicleNumber: '',
      passCode: '5140',
      status: 'APPROVED',
      timeLabel: formatTime(now - 900000),
    },
  ];

  for (const v of seedVisitors) {
    const { id, ...rest } = v;
    batch.set(doc(db, 'visitors', id), {
      ...rest,
      ...(rest.status === 'APPROVED' ? { checkedInAt: serverTimestamp() } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'visitorSecrets', 'vis_2'), {
    visitorId: 'vis_2',
    passCode: '2050',
    hostEmails: ['rahul.sharma@spmniwas.in'],
    createdByUid: user.uid,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'passChecks', 'vis_2_2050'), {
    visitorId: 'vis_2',
    createdByUid: user.uid,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'otpLookups', 'pin_2050'), {
    visitorId: 'vis_2',
    createdByUid: user.uid,
    createdAt: serverTimestamp(),
  });

  batch.set(doc(db, 'settings', 'campus'), {
    enabled: false,
    lat: null,
    lng: null,
    radiusMeters: 100,
    appName: DEFAULT_APP_NAME,
    logoDataUrl: '',
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'settings', 'branding'), {
    appName: DEFAULT_APP_NAME,
    logoDataUrl: '',
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'seedInitialFirestore');
  }
}

export function subscribePublicBranding(
  onBranding: (branding: BrandingConfig) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'settings', 'branding'),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        onBranding({
          appName: normalizeAppName(data.appName ? String(data.appName) : DEFAULT_APP_NAME),
          logoDataUrl: String(data.logoDataUrl || ''),
        });
      }
    },
    () => {
      // ignore offline or unconfigured branding doc errors on startup
    }
  );
}

export function subscribeFirestoreCampusState(
  user: User,
  resolved: ResolvedFirebaseUser,
  onState: (partial: Partial<AppStatePayload>) => void
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  const userEmail = (resolved.email || user.email || '').trim().toLowerCase();
  let backfilledBranding = false;

  // 1. Settings
  unsubs.push(
    onSnapshot(
      doc(db, 'settings', 'campus'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const nextBranding: BrandingConfig = {
            appName: normalizeAppName(data.appName ? String(data.appName) : DEFAULT_APP_NAME),
            logoDataUrl: String(data.logoDataUrl || ''),
          };
          onState({
            geofence: {
              enabled: Boolean(data.enabled),
              lat: typeof data.lat === 'number' ? data.lat : null,
              lng: typeof data.lng === 'number' ? data.lng : null,
              radiusMeters: typeof data.radiusMeters === 'number' ? data.radiusMeters : 100,
            },
            branding: nextBranding,
          });
          if (resolved.isAdmin && !backfilledBranding) {
            backfilledBranding = true;
            getDoc(doc(db, 'settings', 'branding'))
              .then((brandSnap) => {
                const brandData = brandSnap.exists() ? brandSnap.data() : null;
                const brandLogo = String(brandData?.logoDataUrl || '');
                const brandName = normalizeAppName(
                  brandData?.appName ? String(brandData.appName) : DEFAULT_APP_NAME
                );
                if (
                  !brandSnap.exists() ||
                  brandLogo !== nextBranding.logoDataUrl ||
                  brandName !== nextBranding.appName
                ) {
                  return setDoc(doc(db, 'settings', 'branding'), {
                    appName: nextBranding.appName,
                    logoDataUrl: nextBranding.logoDataUrl,
                    updatedAt: serverTimestamp(),
                  });
                }
                return undefined;
              })
              .catch(() => {});
          }
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'settings/campus')
    )
  );

  // 2. Housing Units
  unsubs.push(
    onSnapshot(
      collection(db, 'housingUnits'),
      (snap) => {
        const units = snap.docs
          .map((d) => String(d.data().name || '').trim())
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
        onState({ housingUnits: units });
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'housingUnits')
    )
  );

  // 3. Directory (or Destinations + own Directory for Guard)
  if (resolved.isAdmin) {
    unsubs.push(
      onSnapshot(
        collection(db, 'directory'),
        (snap) => {
          const entries: DirectoryEntry[] = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<DirectoryEntry, 'id'>) }))
            .filter((d) => !(d.zone === 'ADMIN' && !d.email))
            .sort((a, b) => a.unit.localeCompare(b.unit));
          onState({ directory: entries });
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'directory')
      )
    );
  } else if (resolved.isGuard) {
    let destEntries: DirectoryEntry[] = [];
    let ownDocs: DirectoryEntry[] = [];
    const emitGuardMerged = () => {
      const merged = new Map<string, DirectoryEntry>();
      for (const d of [...destEntries, ...ownDocs]) merged.set(d.id, d);
      onState({ directory: Array.from(merged.values()) });
    };

    unsubs.push(
      onSnapshot(
        collection(db, 'destinations'),
        (snap) => {
          destEntries = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              zone: data.zone === 'RESIDENTIAL' ? 'RESIDENTIAL' : 'OFFICE',
              unit: String(data.unit || ''),
              name: String(data.hostName || ''),
              uid: data.hostUid ? String(data.hostUid) : '',
              email: data.hostEmail ? String(data.hostEmail) : '',
              primaryHostUid: data.primaryHostUid ? String(data.primaryHostUid) : '',
              phone: '',
            };
          });
          emitGuardMerged();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'destinations')
      )
    );

    if (userEmail) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'directory'), where('email', '==', userEmail)),
          (snap) => {
            ownDocs = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<DirectoryEntry, 'id'>),
            }));
            emitGuardMerged();
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'directory')
        )
      );
    }
  } else {
    let ownUidDocs: DirectoryEntry[] = [];
    let ownEmailDocs: DirectoryEntry[] = [];
    let familyDocs: DirectoryEntry[] = [];
    const emitDirMerged = () => {
      const merged = new Map<string, DirectoryEntry>();
      for (const d of [...ownUidDocs, ...ownEmailDocs, ...familyDocs]) merged.set(d.id, d);
      onState({ directory: Array.from(merged.values()) });
    };

    unsubs.push(
      onSnapshot(
        query(collection(db, 'directory'), where('uid', '==', user.uid)),
        (snap) => {
          ownUidDocs = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<DirectoryEntry, 'id'>),
          }));
          emitDirMerged();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'directory')
      )
    );
    if (userEmail) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'directory'), where('email', '==', userEmail)),
          (snap) => {
            ownEmailDocs = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<DirectoryEntry, 'id'>),
            }));
            emitDirMerged();
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'directory')
        )
      );
    }
    unsubs.push(
      onSnapshot(
        query(collection(db, 'directory'), where('primaryHostUid', '==', user.uid)),
        (snap) => {
          familyDocs = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<DirectoryEntry, 'id'>),
          }));
          emitDirMerged();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'directory')
      )
    );
  }

  // 4. Visitors
  const mapVisitorDocs = (docs: Array<{ id: string; data: () => Record<string, unknown> }>) =>
    docs.map((d) => {
      const data = d.data();
      const createdAtMs = toMillis(data.createdAt);
      return {
        id: d.id,
        visitorName: String(data.visitorName || ''),
        visitorPhone: String(data.visitorPhone || ''),
        visitorType: String(data.visitorType || 'Personal Guest'),
        zone: (data.zone === 'RESIDENTIAL' ? 'RESIDENTIAL' : 'OFFICE') as AccessZone,
        destination: String(data.destination || ''),
        hostPhone: data.hostPhone ? String(data.hostPhone) : '',
        hostUid: data.hostUid ? String(data.hostUid) : '',
        hostUids: Array.isArray(data.hostUids) ? data.hostUids.map(String) : undefined,
        hostEmails: Array.isArray(data.hostEmails) ? data.hostEmails.map(String) : undefined,
        createdByUid: data.createdByUid ? String(data.createdByUid) : '',
        vehicleNumber: String(data.vehicleNumber || ''),
        idProof: data.idProof ? String(data.idProof) : '',
        ...(data.entrySource === 'WALK_IN' || data.entrySource === 'PRE_APPROVED'
          ? { entrySource: data.entrySource as 'WALK_IN' | 'PRE_APPROVED' }
          : {}),
        passCode: String(data.passCode || ''),
        status: (data.status || 'PENDING') as VisitorStatus,
        createdAt: createdAtMs,
        updatedAt: data.updatedAt ? toMillis(data.updatedAt) : createdAtMs,
        ...(data.checkedInAt ? { checkedInAt: toMillis(data.checkedInAt) } : {}),
        ...(data.checkedOutAt ? { checkedOutAt: toMillis(data.checkedOutAt) } : {}),
        timeLabel: formatTimeLabel(String(data.timeLabel || ''), createdAtMs),
      };
    });

  if (resolved.isAdmin) {
    let adminVisitors: VisitorRecord[] = [];
    const adminSecrets = new Map<string, string>();
    const emitAdminVisitors = () => {
      const merged = adminVisitors
        .map((v) => {
          const secretPin = adminSecrets.get(v.id);
          return secretPin && (v.passCode === '****' || !v.passCode)
            ? { ...v, passCode: secretPin }
            : v;
        })
        .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
      onState({ visitors: merged });
    };

    unsubs.push(
      onSnapshot(
        collection(db, 'visitors'),
        (snap) => {
          adminVisitors = mapVisitorDocs(snap.docs);
          emitAdminVisitors();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'visitors')
      )
    );
    unsubs.push(
      onSnapshot(
        collection(db, 'visitorSecrets'),
        (snap) => {
          adminSecrets.clear();
          for (const d of snap.docs) {
            const data = d.data();
            const vId = String(data.visitorId || d.id || '');
            const pin = String(data.passCode || '').trim();
            if (vId && pin) adminSecrets.set(vId, pin);
          }
          emitAdminVisitors();
        },
        () => {
          // ignore if visitorSecrets is temporarily empty or unavailable
        }
      )
    );
  } else {
    let guardJoinedList: VisitorRecord[] = [];
    let hosted: VisitorRecord[] = [];
    let created: VisitorRecord[] = [];
    let unitHosted: VisitorRecord[] = [];
    let emailHosted: VisitorRecord[] = [];

    let secretsHosted = new Map<string, string>();
    let secretsCreated = new Map<string, string>();
    let secretsUnitHosted = new Map<string, string>();
    let secretsEmailHosted = new Map<string, string>();

    const extractSecretMap = (docs: Array<{ id: string; data: () => Record<string, unknown> }>) => {
      const map = new Map<string, string>();
      for (const d of docs) {
        const data = d.data();
        const vId = String(data.visitorId || d.id || '');
        const pin = String(data.passCode || '').trim();
        if (vId && pin) map.set(vId, pin);
      }
      return map;
    };

    const emitMerged = () => {
      const mergedSecrets = new Map<string, string>();
      for (const [k, val] of [
        ...secretsHosted.entries(),
        ...secretsCreated.entries(),
        ...secretsUnitHosted.entries(),
        ...secretsEmailHosted.entries(),
      ]) {
        mergedSecrets.set(k, val);
      }

      const merged = new Map<string, VisitorRecord>();
      for (const v of [...guardJoinedList, ...hosted, ...created, ...unitHosted, ...emailHosted]) {
        const secretPin = mergedSecrets.get(v.id);
        merged.set(
          v.id,
          secretPin && (v.passCode === '****' || !v.passCode)
            ? { ...v, passCode: secretPin }
            : v
        );
      }
      onState({
        visitors: Array.from(merged.values()).sort(
          (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)
        ),
      });
    };

    if (resolved.isGuard) {
      const minJoinedTs = resolved.guardJoinedAt || Timestamp.now();
      unsubs.push(
        onSnapshot(
          query(collection(db, 'visitors'), where('updatedAt', '>=', minJoinedTs)),
          (snap) => {
            guardJoinedList = mapVisitorDocs(snap.docs);
            emitMerged();
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'visitors')
        )
      );
    }

    if (!resolved.isGuard || resolved.availableRoles.includes('host')) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'visitors'), where('hostUid', '==', user.uid)),
          (snap) => {
            hosted = mapVisitorDocs(snap.docs);
            emitMerged();
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'visitors')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'visitors'), where('createdByUid', '==', user.uid)),
          (snap) => {
            created = mapVisitorDocs(snap.docs);
            emitMerged();
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'visitors')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'visitors'), where('hostUids', 'array-contains', user.uid)),
          (snap) => {
            unitHosted = mapVisitorDocs(snap.docs);
            emitMerged();
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'visitors')
        )
      );
      if (userEmail) {
        unsubs.push(
          onSnapshot(
            query(collection(db, 'visitors'), where('hostEmails', 'array-contains', userEmail)),
            (snap) => {
              emailHosted = mapVisitorDocs(snap.docs);
              emitMerged();
            },
            (err) => handleFirestoreError(err, OperationType.LIST, 'visitors')
          )
        );
      }

      // Host-only secret PIN subscriptions (never attached for Guard-only accounts)
      unsubs.push(
        onSnapshot(
          query(collection(db, 'visitorSecrets'), where('hostUid', '==', user.uid)),
          (snap) => {
            secretsHosted = extractSecretMap(snap.docs);
            emitMerged();
          },
          () => {}
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'visitorSecrets'), where('createdByUid', '==', user.uid)),
          (snap) => {
            secretsCreated = extractSecretMap(snap.docs);
            emitMerged();
          },
          () => {}
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'visitorSecrets'), where('hostUids', 'array-contains', user.uid)),
          (snap) => {
            secretsUnitHosted = extractSecretMap(snap.docs);
            emitMerged();
          },
          () => {}
        )
      );
      if (userEmail) {
        unsubs.push(
          onSnapshot(
            query(collection(db, 'visitorSecrets'), where('hostEmails', 'array-contains', userEmail)),
            (snap) => {
              secretsEmailHosted = extractSecretMap(snap.docs);
              emitMerged();
            },
            () => {}
          )
        );
      }
    }
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

function mapSingleVisitorDoc(id: string, data: Record<string, unknown>, resolvedPassCode?: string): VisitorRecord {
  const createdAtMs = toMillis(data.createdAt);
  return {
    id,
    visitorName: String(data.visitorName || ''),
    visitorPhone: String(data.visitorPhone || ''),
    visitorType: String(data.visitorType || 'Personal Guest'),
    zone: (data.zone === 'RESIDENTIAL' ? 'RESIDENTIAL' : 'OFFICE') as AccessZone,
    destination: String(data.destination || ''),
    hostPhone: data.hostPhone ? String(data.hostPhone) : '',
    hostUid: data.hostUid ? String(data.hostUid) : '',
    hostUids: Array.isArray(data.hostUids) ? data.hostUids.map(String) : undefined,
    hostEmails: Array.isArray(data.hostEmails) ? data.hostEmails.map(String) : undefined,
    createdByUid: data.createdByUid ? String(data.createdByUid) : '',
    vehicleNumber: String(data.vehicleNumber || ''),
    idProof: data.idProof ? String(data.idProof) : '',
    ...(data.entrySource === 'WALK_IN' || data.entrySource === 'PRE_APPROVED'
      ? { entrySource: data.entrySource as 'WALK_IN' | 'PRE_APPROVED' }
      : {}),
    passCode: resolvedPassCode || String(data.passCode || ''),
    status: (data.status || 'PRE_APPROVED') as VisitorStatus,
    createdAt: createdAtMs,
    updatedAt: data.updatedAt ? toMillis(data.updatedAt) : createdAtMs,
    ...(data.checkedInAt ? { checkedInAt: toMillis(data.checkedInAt) } : {}),
    ...(data.checkedOutAt ? { checkedOutAt: toMillis(data.checkedOutAt) } : {}),
    timeLabel: formatTimeLabel(String(data.timeLabel || ''), createdAtMs),
  };
}

export async function fsLookupPreApprovedByPassCode(
  code: string,
  targetVisitorId?: string
): Promise<VisitorRecord | null> {
  const cleanCode = code.trim();
  if (!/^\d{4}$/.test(cleanCode)) return null;

  try {
    if (targetVisitorId) {
      const cleanVisitorId = targetVisitorId.trim();
      if (!cleanVisitorId) return null;

      const checkSnap = await getDoc(doc(db, 'passChecks', `${cleanVisitorId}_${cleanCode}`)).catch(
        () => null
      );
      const visSnap = await getDoc(doc(db, 'visitors', cleanVisitorId)).catch(() => null);
      if (!visSnap?.exists()) return null;

      const data = visSnap.data() as Record<string, unknown>;
      if (data.status !== 'PRE_APPROVED') return null;

      if (checkSnap?.exists()) {
        return mapSingleVisitorDoc(visSnap.id, data, cleanCode);
      }
      if (String(data.passCode || '').trim() === cleanCode) {
        return mapSingleVisitorDoc(visSnap.id, data, cleanCode);
      }
      return null;
    }

    // Fast-track lookup without targetVisitorId: use non-listable otpLookups/pin_{code}
    const lookupSnap = await getDoc(doc(db, 'otpLookups', `pin_${cleanCode}`)).catch(() => null);
    if (lookupSnap?.exists()) {
      const matchedVisitorId = String(lookupSnap.data()?.visitorId || '').trim();
      if (matchedVisitorId) {
        const [visSnap, checkSnap] = await Promise.all([
          getDoc(doc(db, 'visitors', matchedVisitorId)).catch(() => null),
          getDoc(doc(db, 'passChecks', `${matchedVisitorId}_${cleanCode}`)).catch(() => null),
        ]);
        if (visSnap?.exists()) {
          const data = visSnap.data() as Record<string, unknown>;
          if (
            data.status === 'PRE_APPROVED' &&
            (checkSnap?.exists() || String(data.passCode || '').trim() === cleanCode)
          ) {
            return mapSingleVisitorDoc(visSnap.id, data, cleanCode);
          }
        }
      }
    }

    // Legacy fallback for any pre-migration PRE_APPROVED records that stored plaintext passCode
    const snap = await getDocs(
      query(collection(db, 'visitors'), where('status', '==', 'PRE_APPROVED'))
    );
    const matches = snap.docs
      .filter((d) => String(d.data().passCode || '').trim() === cleanCode)
      .map((d) => mapSingleVisitorDoc(d.id, d.data() as Record<string, unknown>, cleanCode))
      .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
    return matches[0] || null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'passChecks');
  }
}

export async function fsCreateVisitor(record: Omit<VisitorRecord, 'id'>): Promise<VisitorRecord> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in with Google first.');
  const id = makeRecordId('vis');
  const now = Date.now();
  const hostUidsList = Array.isArray(record.hostUids)
    ? Array.from(new Set(record.hostUids.filter(Boolean))).slice(0, 20)
    : undefined;
  const hostEmailsList = Array.isArray(record.hostEmails)
    ? Array.from(
        new Set(record.hostEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))
      ).slice(0, 20)
    : undefined;

  const cleanIdProof = String(record.idProof || '').trim().slice(0, 60);
  const cleanEntrySource =
    record.entrySource === 'WALK_IN' || record.entrySource === 'PRE_APPROVED'
      ? record.entrySource
      : undefined;
  const cleanHostUid = String(record.hostUid || '').trim().slice(0, 128);
  const status = (record.status || 'PENDING') as VisitorStatus;
  const initialDigits = String(record.passCode || '').replace(/\D/g, '').slice(0, 4);
  let resolvedOtp = /^\d{4}$/.test(initialDigits)
    ? initialDigits
    : String(Math.floor(1000 + Math.random() * 9000));

  const basePayload: Record<string, unknown> = {
    visitorName: String(record.visitorName).trim().slice(0, 100),
    visitorPhone: String(record.visitorPhone || 'Pre-Approved').trim().slice(0, 30),
    visitorType: String(record.visitorType || 'Personal Guest').trim().slice(0, 60),
    zone: (record.zone === 'RESIDENTIAL' ? 'RESIDENTIAL' : 'OFFICE') as AccessZone,
    destination: String(record.destination).trim().slice(0, 200),
    hostPhone: String(record.hostPhone || '').slice(0, 30),
    ...(cleanHostUid ? { hostUid: cleanHostUid } : {}),
    createdByUid: uid,
    vehicleNumber: String(record.vehicleNumber || '').trim().toUpperCase().slice(0, 30),
    ...(cleanIdProof ? { idProof: cleanIdProof } : {}),
    ...(cleanEntrySource ? { entrySource: cleanEntrySource } : {}),
    passCode: status === 'PRE_APPROVED' ? '****' : resolvedOtp,
    status,
    timeLabel: formatTimeLabel(record.timeLabel, now).slice(0, 30),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (hostUidsList && hostUidsList.length > 0) {
    basePayload.hostUids = hostUidsList;
  }
  if (hostEmailsList && hostEmailsList.length > 0) {
    basePayload.hostEmails = hostEmailsList;
  }

  if (status === 'PRE_APPROVED') {
    const MAX_ATTEMPTS = 6;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const batch = writeBatch(db);
      batch.set(doc(db, 'visitors', id), basePayload);
      batch.set(doc(db, 'visitorSecrets', id), {
        visitorId: id,
        passCode: resolvedOtp,
        ...(cleanHostUid ? { hostUid: cleanHostUid } : {}),
        ...(hostUidsList && hostUidsList.length > 0 ? { hostUids: hostUidsList } : {}),
        ...(hostEmailsList && hostEmailsList.length > 0 ? { hostEmails: hostEmailsList } : {}),
        createdByUid: uid,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'passChecks', `${id}_${resolvedOtp}`), {
        visitorId: id,
        createdByUid: uid,
        createdAt: serverTimestamp(),
      });
      batch.set(doc(db, 'otpLookups', `pin_${resolvedOtp}`), {
        visitorId: id,
        createdByUid: uid,
        createdAt: serverTimestamp(),
      });

      try {
        await batch.commit();
        break;
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code || '';
        const msg = err instanceof Error ? err.message : '';
        const isCollision =
          code === 'permission-denied' || msg.includes('PERMISSION_DENIED') || msg.includes('Missing or insufficient permissions');
        if (isCollision && attempt < MAX_ATTEMPTS - 1) {
          resolvedOtp = String(Math.floor(1000 + Math.random() * 9000));
          continue;
        }
        handleFirestoreError(err, OperationType.CREATE, `visitors/${id}`);
      }
    }
  } else {
    try {
      await setDoc(doc(db, 'visitors', id), basePayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `visitors/${id}`);
    }
  }

  return {
    id,
    visitorName: String(basePayload.visitorName),
    visitorPhone: String(basePayload.visitorPhone),
    visitorType: String(basePayload.visitorType),
    zone: basePayload.zone as AccessZone,
    destination: String(basePayload.destination),
    hostPhone: String(basePayload.hostPhone),
    hostUid: cleanHostUid,
    hostUids: hostUidsList,
    hostEmails: hostEmailsList,
    createdByUid: uid,
    vehicleNumber: String(basePayload.vehicleNumber),
    ...(cleanIdProof ? { idProof: cleanIdProof } : {}),
    ...(cleanEntrySource ? { entrySource: cleanEntrySource } : {}),
    passCode: resolvedOtp,
    status,
    createdAt: now,
    updatedAt: now,
    timeLabel: String(basePayload.timeLabel),
  };
}

export async function fsUpdateVisitorStatus(
  id: string,
  status: VisitorStatus,
  verifiedPassCode?: string
): Promise<void> {
  const cleanCode = verifiedPassCode ? verifiedPassCode.trim() : '';
  const patch: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (status === 'APPROVED') {
    patch.checkedInAt = serverTimestamp();
    if (/^\d{4}$/.test(cleanCode)) {
      patch.passCode = cleanCode;
    }
  } else if (status === 'CHECKED_OUT') {
    patch.checkedOutAt = serverTimestamp();
  }
  try {
    await updateDoc(doc(db, 'visitors', id), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `visitors/${id}`);
  }
}

export async function fsDeleteVisitors(ids: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(ids.map((id) => String(id || '').trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return;

  const CHUNK_SIZE = 200;
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const id of uniqueIds.slice(i, i + CHUNK_SIZE)) {
      batch.delete(doc(db, 'visitors', id));
      batch.delete(doc(db, 'visitorSecrets', id));
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'visitors');
    }
  }
}

export async function fsCreateDirectoryEntries(
  entries: Array<Omit<DirectoryEntry, 'id'> & { id?: string }>
): Promise<{ created: DirectoryEntry[] }> {
  const batch = writeBatch(db);
  const created: DirectoryEntry[] = [];

  for (const item of entries) {
    if (item.zone === 'SUPERADMIN') continue;
    const requestedId = typeof item.id === 'string' ? item.id.trim() : '';
    const id =
      requestedId && /^[a-zA-Z0-9_-]{1,128}$/.test(requestedId)
        ? requestedId
        : makeRecordId('dir');
    const isAdminEntry = item.zone === 'ADMIN';
    const cleanPhone = isAdminEntry
      ? ''
      : (normalizeIndianMobile(item.phone) || String(item.phone || '')).slice(0, 120);
    const cleanEmail = String(item.email || '').trim().toLowerCase().slice(0, 120);

    const docData: Record<string, unknown> = {
      zone: item.zone,
      unit: String(item.unit || '').trim().slice(0, 100),
      name: String(item.name).trim().slice(0, 100),
      email: cleanEmail,
      phone: cleanPhone,
      isFamilyMember: Boolean(item.isFamilyMember),
      isPrimaryHost: Boolean(item.isPrimaryHost),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (item.primaryHostUid) docData.primaryHostUid = String(item.primaryHostUid).slice(0, 128);
    if (item.primaryHostDirectoryId) {
      docData.primaryHostDirectoryId = String(item.primaryHostDirectoryId).slice(0, 128);
    }
    if (isAdminEntry && cleanEmail) {
      batch.set(doc(db, 'approvedAdmins', makeEmailKey(cleanEmail)), {
        email: cleanEmail,
        name: String(docData.name),
        directoryId: id,
        createdAt: serverTimestamp(),
      });
    }
    if (item.uid) docData.uid = item.uid.slice(0, 128);

    batch.set(doc(db, 'directory', id), docData);

    if ((item.zone === 'OFFICE' || item.zone === 'RESIDENTIAL') && String(docData.unit)) {
      const destData: Record<string, unknown> = {
        zone: item.zone,
        unit: docData.unit,
        hostName: docData.name,
        label: `${docData.unit} - ${docData.name}`,
        createdAt: serverTimestamp(),
      };
      if (cleanEmail) destData.hostEmail = cleanEmail;
      if (item.uid) destData.hostUid = item.uid.slice(0, 128);
      if (item.primaryHostUid) destData.primaryHostUid = String(item.primaryHostUid).slice(0, 128);
      batch.set(doc(db, 'destinations', `dest_${id}`), destData);
    }

    created.push({
      id,
      zone: item.zone,
      unit: String(docData.unit),
      name: String(docData.name),
      email: cleanEmail,
      uid: item.uid,
      phone: cleanPhone,
      primaryHostUid: item.primaryHostUid,
      primaryHostDirectoryId: item.primaryHostDirectoryId,
      isFamilyMember: Boolean(item.isFamilyMember),
      isPrimaryHost: Boolean(item.isPrimaryHost),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'directory');
  }
  return { created };
}

export async function fsUpdateDirectoryEntry(
  id: string,
  patch: Partial<DirectoryEntry>
): Promise<void> {
  const safePatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (patch.name !== undefined) safePatch.name = String(patch.name).trim().slice(0, 100);
  if (patch.phone !== undefined) safePatch.phone = (normalizeIndianMobile(patch.phone) || patch.phone).slice(0, 120);
  if (patch.unit !== undefined) safePatch.unit = String(patch.unit).trim().slice(0, 100);
  if (patch.email !== undefined) safePatch.email = String(patch.email).trim().toLowerCase().slice(0, 120);

  try {
    const dirRef = doc(db, 'directory', id);
    const existingSnap = await getDoc(dirRef);
    const existingData = existingSnap.exists() ? existingSnap.data() : null;

    if (existingData && existingData.zone === 'ADMIN' && (patch.email !== undefined || patch.name !== undefined)) {
      const oldEmail = String(existingData.email || '').trim().toLowerCase();
      const nextEmail =
        patch.email !== undefined
          ? String(patch.email).trim().toLowerCase().slice(0, 120)
          : oldEmail;
      const nextName =
        patch.name !== undefined
          ? String(patch.name).trim().slice(0, 100)
          : String(existingData.name || 'Campus Admin').slice(0, 100);

      const batch = writeBatch(db);
      batch.update(dirRef, safePatch);
      if (oldEmail && oldEmail !== nextEmail) {
        batch.delete(doc(db, 'approvedAdmins', makeEmailKey(oldEmail)));
      }
      if (nextEmail) {
        const nextRef = doc(db, 'approvedAdmins', makeEmailKey(nextEmail));
        const nextSnap = await getDoc(nextRef);
        if (nextSnap.exists()) {
          batch.update(nextRef, {
            name: nextName,
            directoryId: id,
          });
        } else {
          batch.set(nextRef, {
            email: nextEmail,
            name: nextName,
            directoryId: id,
            createdAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
      return;
    }

    if (existingData && existingData.zone === 'GUARD' && patch.email !== undefined) {
      const oldEmail = String(existingData.email || '').trim().toLowerCase();
      const nextEmail = String(patch.email).trim().toLowerCase().slice(0, 120);
      if (oldEmail !== nextEmail) {
        const oldUid = String(existingData.uid || '').trim();
        const otherGuardsSnap = await getDocs(
          query(collection(db, 'directory'), where('zone', '==', 'GUARD'))
        ).catch(() => null);
        const otherDocs = otherGuardsSnap ? otherGuardsSnap.docs.filter((d) => d.id !== id) : [];

        const batch = writeBatch(db);
        batch.delete(dirRef);
        if (oldUid) {
          const stillHasOldUid = otherDocs.some((d) => String(d.data().uid || '').trim() === oldUid);
          if (!stillHasOldUid) {
            batch.delete(doc(db, 'guards', oldUid));
          }
        } else if (oldEmail) {
          const stillHasOldEmail = otherDocs.some(
            (d) => String(d.data().email || '').trim().toLowerCase() === oldEmail
          );
          if (!stillHasOldEmail) {
            const oldGuardDocs = await getDocs(
              query(collection(db, 'guards'), where('email', '==', oldEmail))
            ).catch(() => null);
            if (oldGuardDocs) {
              for (const gd of oldGuardDocs.docs) {
                batch.delete(gd.ref);
              }
            }
          }
        }
        if (nextEmail) {
          const nextName = String(patch.name ?? existingData.name ?? 'Security Guard')
            .trim()
            .slice(0, 100);
          const nextUnit = String(patch.unit ?? existingData.unit ?? 'Main Gate')
            .trim()
            .slice(0, 100);
          const nextPhone =
            patch.phone !== undefined
              ? (normalizeIndianMobile(patch.phone) || patch.phone).slice(0, 120)
              : String(existingData.phone || '').slice(0, 120);
          batch.set(doc(db, 'directory', makeRecordId('dir')), {
            zone: 'GUARD',
            unit: nextUnit,
            name: nextName,
            email: nextEmail,
            phone: nextPhone,
            isFamilyMember: false,
            isPrimaryHost: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        return;
      }
    }

    await updateDoc(dirRef, safePatch);

    if (
      existingData &&
      (existingData.zone === 'OFFICE' || existingData.zone === 'RESIDENTIAL')
    ) {
      const nextUnit = String(patch.unit ?? existingData.unit ?? '').trim().slice(0, 100);
      const nextName = String(patch.name ?? existingData.name ?? '').trim().slice(0, 100);
      const nextEmail = String(patch.email ?? existingData.email ?? '').trim().toLowerCase().slice(0, 120);
      if (nextUnit && nextName) {
        const destRef = doc(db, 'destinations', `dest_${id}`);
        const destSnap = await getDoc(destRef).catch(() => null);
        if (destSnap?.exists()) {
          await updateDoc(destRef, {
            unit: nextUnit,
            hostName: nextName,
            label: `${nextUnit} - ${nextName}`,
            ...(nextEmail ? { hostEmail: nextEmail } : {}),
          }).catch(() => {});
        } else {
          await setDoc(destRef, {
            zone: existingData.zone,
            unit: nextUnit,
            hostName: nextName,
            label: `${nextUnit} - ${nextName}`,
            ...(nextEmail ? { hostEmail: nextEmail } : {}),
            ...(existingData.uid ? { hostUid: String(existingData.uid) } : {}),
            createdAt: serverTimestamp(),
          }).catch(() => {});
        }
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `directory/${id}`);
  }
}

export async function fsDeleteDirectoryEntry(id: string): Promise<void> {
  const dirRef = doc(db, 'directory', id);
  try {
    const existingSnap = await getDoc(dirRef);
    const data = existingSnap.exists() ? existingSnap.data() : null;

    const batch = writeBatch(db);
    batch.delete(dirRef);
    batch.delete(doc(db, 'destinations', `dest_${id}`));
    if (data && data.zone === 'ADMIN' && data.email) {
      batch.delete(doc(db, 'approvedAdmins', makeEmailKey(String(data.email))));
    }
    if (data && data.zone === 'GUARD') {
      const guardUid = String(data.uid || '').trim();
      const guardEmail = String(data.email || '').trim().toLowerCase();
      let hasOtherGuard = false;
      if (guardUid || guardEmail) {
        const otherSnap = await getDocs(
          query(collection(db, 'directory'), where('zone', '==', 'GUARD'))
        ).catch(() => null);
        if (otherSnap) {
          hasOtherGuard = otherSnap.docs.some((d) => {
            if (d.id === id) return false;
            const od = d.data();
            const oUid = String(od.uid || '').trim();
            const oEmail = String(od.email || '').trim().toLowerCase();
            return (guardUid && oUid === guardUid) || (guardEmail && oEmail === guardEmail);
          });
        }
      }
      if (!hasOtherGuard) {
        if (guardUid) {
          batch.delete(doc(db, 'guards', guardUid));
        } else if (guardEmail) {
          const guardDocsSnap = await getDocs(
            query(collection(db, 'guards'), where('email', '==', guardEmail))
          ).catch(() => null);
          if (guardDocsSnap) {
            for (const gd of guardDocsSnap.docs) {
              batch.delete(gd.ref);
            }
          }
        }
      }
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `directory/${id}`);
  }
}

export async function fsDeleteDirectoryByUser(opts: {
  email?: string;
  phone?: string;
  id?: string;
}): Promise<void> {
  const cleanEmail = (opts.email || '').trim().toLowerCase();
  const cleanPhone = normalizeIndianMobile(opts.phone);
  try {
    const snap = await getDocs(collection(db, 'directory'));
    const batch = writeBatch(db);
    const deletedIds = new Set<string>();
    const deletedGuardUids = new Set<string>();
    const deletedGuardEmails = new Set<string>();

    for (const d of snap.docs) {
      const data = d.data();
      if (data.zone === 'SUPERADMIN' || data.zone === 'ADMIN') continue;
      const docEmail = String(data.email || '').trim().toLowerCase();
      const docPhone = normalizeIndianMobile(String(data.phone || ''));
      const matched =
        (cleanEmail && docEmail === cleanEmail) ||
        (!cleanEmail && cleanPhone && docPhone === cleanPhone) ||
        (opts.id && d.id === opts.id);
      if (!matched) continue;
      deletedIds.add(d.id);
      if (data.zone === 'GUARD') {
        const gUid = String(data.uid || '').trim();
        if (gUid) deletedGuardUids.add(gUid);
        if (docEmail) deletedGuardEmails.add(docEmail);
      }
      batch.delete(d.ref);
      batch.delete(doc(db, 'destinations', `dest_${d.id}`));
    }

    const remainingGuards = snap.docs.filter(
      (d) => !deletedIds.has(d.id) && d.data().zone === 'GUARD'
    );
    for (const gUid of deletedGuardUids) {
      const stillGuard = remainingGuards.some((d) => String(d.data().uid || '').trim() === gUid);
      if (!stillGuard) {
        batch.delete(doc(db, 'guards', gUid));
      }
    }
    for (const gEmail of deletedGuardEmails) {
      const stillGuard = remainingGuards.some(
        (d) => String(d.data().email || '').trim().toLowerCase() === gEmail
      );
      if (!stillGuard) {
        const guardDocsSnap = await getDocs(
          query(collection(db, 'guards'), where('email', '==', gEmail))
        ).catch(() => null);
        if (guardDocsSnap) {
          for (const gd of guardDocsSnap.docs) {
            if (!deletedGuardUids.has(gd.id)) {
              batch.delete(gd.ref);
            }
          }
        }
      }
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'directory');
  }
}

export async function fsAddHousingUnits(
  unitsText: string,
  existingUnits: string[]
): Promise<{ added: string[] }> {
  const rawItems = unitsText.split(',');
  const existingKeys = new Set(existingUnits.map((u) => u.trim().toLowerCase()));
  const added: string[] = [];
  const batch = writeBatch(db);

  for (const raw of rawItems) {
    const cleaned = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 100);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    added.push(cleaned);
    batch.set(doc(db, 'housingUnits', makeHousingUnitDocId(cleaned)), {
      name: cleaned,
      createdAt: serverTimestamp(),
    });
  }

  if (added.length > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'housingUnits');
    }
  }
  return { added };
}

export async function fsDeleteHousingUnit(unit: string): Promise<void> {
  const id = makeHousingUnitDocId(unit);
  try {
    await deleteDoc(doc(db, 'housingUnits', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `housingUnits/${id}`);
  }
}

export async function fsUpdateCampusSettings(
  currentGeofence: GeofenceConfig,
  currentBranding: BrandingConfig,
  patch: { geofence?: GeofenceConfig; logoDataUrl?: string; appName?: string }
): Promise<void> {
  const nextGeo = patch.geofence || currentGeofence;
  const nextLogo =
    patch.logoDataUrl !== undefined ? patch.logoDataUrl : currentBranding.logoDataUrl;
  const nextAppName = normalizeAppName(
    patch.appName !== undefined ? patch.appName : currentBranding.appName
  );
  if (nextLogo.length > 500000) {
    throw new Error('Logo image is too large (max ~350KB).');
  }
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'settings', 'campus'), {
      enabled: Boolean(nextGeo.enabled),
      lat: typeof nextGeo.lat === 'number' ? nextGeo.lat : null,
      lng: typeof nextGeo.lng === 'number' ? nextGeo.lng : null,
      radiusMeters: clampRadius(nextGeo.radiusMeters),
      appName: nextAppName,
      logoDataUrl: nextLogo,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'settings', 'branding'), {
      appName: nextAppName,
      logoDataUrl: nextLogo,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/campus');
  }
}

export async function fsDeleteAllTestData(currentSuperAdminUid?: string): Promise<number> {
  const email = (auth.currentUser?.email || '').trim().toLowerCase();
  if (email !== SUPERADMIN_EMAIL) {
    throw new Error(`Only Super Admin (${SUPERADMIN_EMAIL}) can delete all campus data.`);
  }

  const collectionsToWipe = [
    'visitors',
    'visitorSecrets',
    'passChecks',
    'otpLookups',
    'directory',
    'destinations',
    'housingUnits',
    'approvedAdmins',
    'guards',
    'admins',
    'users',
    'pushSubscriptions',
  ] as const;

  const refsToDelete: Array<ReturnType<typeof doc>> = [];

  for (const colName of collectionsToWipe) {
    const snap = await getDocs(collection(db, colName)).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, colName)
    );
    for (const d of snap.docs) {
      if (colName === 'directory' && d.data().zone === 'SUPERADMIN') continue;
      if (colName === 'users' && currentSuperAdminUid && d.id === currentSuperAdminUid) continue;
      refsToDelete.push(d.ref);
    }
  }

  // Commit deletions in safe Firestore batch chunks (max 500 ops per batch)
  const CHUNK_SIZE = 400;
  for (let i = 0; i < refsToDelete.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const ref of refsToDelete.slice(i, i + CHUNK_SIZE)) {
      batch.delete(ref);
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'resetAllTestData');
    }
  }

  // Keep settings/campus & settings/branding present with clean defaults so demo data is not re-seeded
  try {
    const resetBatch = writeBatch(db);
    resetBatch.set(doc(db, 'settings', 'campus'), {
      enabled: false,
      lat: null,
      lng: null,
      radiusMeters: 100,
      appName: DEFAULT_APP_NAME,
      logoDataUrl: '',
      updatedAt: serverTimestamp(),
    });
    resetBatch.set(doc(db, 'settings', 'branding'), {
      appName: DEFAULT_APP_NAME,
      logoDataUrl: '',
      updatedAt: serverTimestamp(),
    });
    await resetBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/campus');
  }

  return refsToDelete.length;
}

export interface PushSubscriptionPayload {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function makePushSubDocId(endpoint: string, uid = ''): string {
  const key = uid ? `${uid}|${endpoint}` : endpoint;
  return `sub_${hashString(key)}_${endpoint.length}`;
}

export async function fsSavePushSubscription(
  user: User,
  role: RoleType,
  sub: PushSubscriptionPayload
): Promise<void> {
  if (!user.uid || !sub.endpoint || !sub.p256dh || !sub.auth) return;
  const subId = makePushSubDocId(sub.endpoint, user.uid);
  const ref = doc(db, 'pushSubscriptions', subId);
  try {
    const snap = await getDoc(ref).catch(() => null);
    if (snap && snap.exists() && snap.data()?.uid === user.uid) {
      await updateDoc(ref, {
        role,
        endpoint: sub.endpoint.slice(0, 1000),
        p256dh: sub.p256dh.slice(0, 300),
        auth: sub.auth.slice(0, 200),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: user.uid,
        role,
        endpoint: sub.endpoint.slice(0, 1000),
        p256dh: sub.p256dh.slice(0, 300),
        auth: sub.auth.slice(0, 200),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `pushSubscriptions/${subId}`);
  }
}

export async function fsGetPushSubscriptionsForHostUids(
  uids: string[]
): Promise<PushSubscriptionPayload[]> {
  const unique = Array.from(new Set(uids.map((u) => String(u || '').trim()).filter(Boolean)));
  if (unique.length === 0) return [];
  const results: PushSubscriptionPayload[] = [];
  const seenEndpoints = new Set<string>();

  for (let i = 0; i < unique.length; i += 10) {
    const chunk = unique.slice(i, i + 10);
    try {
      const snap = await getDocs(
        query(collection(db, 'pushSubscriptions'), where('uid', 'in', chunk))
      );
      for (const d of snap.docs) {
        const data = d.data();
        const endpoint = String(data.endpoint || '');
        const p256dh = String(data.p256dh || '');
        const authKey = String(data.auth || '');
        if (!endpoint || !p256dh || !authKey || seenEndpoints.has(endpoint)) continue;
        seenEndpoints.add(endpoint);
        results.push({ endpoint, p256dh, auth: authKey });
      }
    } catch {
      // ignore query failure so check-in flow stays resilient
    }
  }
  return results;
}

export async function fsDeletePushSubscription(user: User, endpoint: string): Promise<void> {
  if (!user.uid || !endpoint) return;
  const subId = makePushSubDocId(endpoint, user.uid);
  try {
    await deleteDoc(doc(db, 'pushSubscriptions', subId));
  } catch {
    // ignore cleanup failure on logout
  }
}

export async function fsGetPushSubscriptionsForGuards(exclude?: {
  uid?: string;
  endpoint?: string;
}): Promise<PushSubscriptionPayload[]> {
  const results: PushSubscriptionPayload[] = [];
  const seenEndpoints = new Set<string>();
  const excludeUid = String(exclude?.uid || '').trim();
  const excludeEndpoint = String(exclude?.endpoint || '').trim();
  try {
    const snap = await getDocs(
      query(collection(db, 'pushSubscriptions'), where('role', '==', 'guard'))
    );
    for (const d of snap.docs) {
      const data = d.data();
      const docUid = String(data.uid || '').trim();
      const endpoint = String(data.endpoint || '').trim();
      const p256dh = String(data.p256dh || '');
      const authKey = String(data.auth || '');
      if (!endpoint || !p256dh || !authKey || seenEndpoints.has(endpoint)) continue;
      if (excludeUid && docUid === excludeUid) continue;
      if (excludeEndpoint && endpoint === excludeEndpoint) continue;
      seenEndpoints.add(endpoint);
      results.push({ endpoint, p256dh, auth: authKey });
    }
  } catch {
    // ignore query failure so approval flow stays resilient
  }
  return results;
}


