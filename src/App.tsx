import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Smartphone } from 'lucide-react';
import { auth } from './firebase';
import type {
  AppStatePayload,
  BrandingConfig,
  ConfirmDialogConfig,
  DirectoryEntry,
  GeofenceConfig,
  GuardGeoState,
  GuardGpsPopupState,
  RoleType,
  UserSession,
  VisitorRecord,
  VisitorStatus,
} from './types/swagat';
import {
  DEFAULT_APP_NAME,
  applyDocumentBranding,
  loadCachedBranding,
  normalizeAppName,
  saveCachedBranding,
} from './utils/branding';
import {
  canHostViewVisitor,
  formatDirectoryLabel,
  haversineMeters,
  isMobileDevice,
  isSameDirectoryUser,
  isSameUnit,
  normalizeIndianMobile,
  playGateDoorbellChime,
  SUPERADMIN_EMAIL,
  unlockSharedAudioContext,
} from './utils/formatters';
import {
  addHousingUnitsApi,
  createDirectoryEntriesApi,
  createVisitor,
  deleteAllTestDataApi,
  deleteDirectoryByUserApi,
  deleteDirectoryEntryApi,
  deleteHousingUnitApi,
  deleteVisitorsApi,
  fetchAppState,
  subscribeToAppEvents,
  updateBrandingApi,
  updateDirectoryEntryApi,
  updateGeofenceApi,
  updateVisitorStatusApi,
} from './services/api';
import {
  checkGoogleRedirectResult,
  ensureAndResolveFirebaseUser,
  formatFirebaseAuthError,
  fsAddHousingUnits,
  fsBindUidToOwnDirectoryEntries,
  fsCreateDirectoryEntries,
  fsCreateVisitor,
  fsDeleteAllTestData,
  fsDeleteDirectoryByUser,
  fsDeleteDirectoryEntry,
  fsDeleteHousingUnit,
  fsDeleteVisitors,
  fsLookupPreApprovedByPassCode,
  fsUpdateCampusSettings,
  fsUpdateDirectoryEntry,
  fsUpdateVisitorStatus,
  seedInitialFirestoreIfNeeded,
  signInWithGoogleFirebase,
  signOutFirebase,
  subscribeFirestoreCampusState,
  subscribePublicBranding,
} from './services/firestoreSync';
import { HeaderBar } from './components/HeaderBar';
import { LoginView } from './components/LoginView';
import { GuardView } from './components/GuardView';
import { HostView } from './components/HostView';
import { AdminView } from './components/AdminView';
import { SuperAdminView } from './components/SuperAdminView';
import { BottomLeftRoleSwitcher } from './components/BottomLeftRoleSwitcher';
import { OfflineIndicator } from './components/OfflineIndicator';
import {
  enableBackgroundPush,
  getCurrentPushState,
  notifyGuardsForDecision,
  notifyHostsForWalkIn,
  removeCurrentDevicePushSubscription,
  sendTestBackgroundPush,
  syncExistingPushSubscription,
  type BackgroundPushState,
  type WalkInPushResult,
} from './services/pushNotifications';
import {
  ConfirmActionModal,
  GuardGpsModal,
  PassModal,
  ShareInviteModal,
} from './components/Modals';

const isDevConsole =
  import.meta.env.DEV ||
  (typeof window !== 'undefined' &&
    (window.location.hostname.startsWith('ais-dev-') ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1'));

export default function App() {
  const [visitors, setVisitors] = useState<VisitorRecord[]>([]);
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [housingUnits, setHousingUnits] = useState<string[]>([]);
  const [geofence, setGeofence] = useState<GeofenceConfig>({
    enabled: false,
    lat: null,
    lng: null,
    radiusMeters: 100,
  });
  const [branding, setBranding] = useState<BrandingConfig>(() => loadCachedBranding());
  const appName = normalizeAppName(branding.appName);
  const logoDataUrl = branding.logoDataUrl || '';
  const [loading, setLoading] = useState(true);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [isMobile, setIsMobile] = useState<boolean>(() => isMobileDevice());
  const [devPreviewOverride, setDevPreviewOverride] = useState(false);
  const [session, setSession] = useState<UserSession | null>(null);
  const [currentRole, setCurrentRole] = useState<RoleType>('guard');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('swagat_theme_v1') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.style.colorScheme = theme;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0f172a' : '#ffffff');
    }
    try {
      localStorage.setItem('swagat_theme_v1', theme);
    } catch {
      // ignore storage failure
    }
  }, [theme]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  useEffect(() => {
    const syncDevice = () => setIsMobile(isMobileDevice());
    window.addEventListener('resize', syncDevice);
    window.addEventListener('orientationchange', syncDevice);
    return () => {
      window.removeEventListener('resize', syncDevice);
      window.removeEventListener('orientationchange', syncDevice);
    };
  }, []);

  // Alerts & Doorbell
  const [hostAlertsEnabled, setHostAlertsEnabled] = useState(
    () => localStorage.getItem('swagat_host_alerts_v1') === '1'
  );
  const [backgroundPushState, setBackgroundPushState] =
    useState<BackgroundPushState>('checking');
  const knownPendingIdsRef = useRef<Set<string> | null>(null);
  const doorbellTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Geofence guard state
  const guardGeoRef = useRef<GuardGeoState>({
    status: 'CHECKING',
    distanceMeters: null,
    simulatedInside: true,
  });
  const [gpsPopup, setGpsPopup] = useState<GuardGpsPopupState>({
    open: false,
    reason: 'DENIED',
    distanceMeters: null,
  });

  // Modals & Toasts
  const [activePassVisitor, setActivePassVisitor] = useState<VisitorRecord | null>(null);
  const fsUnsubRef = useRef<(() => void) | null>(null);
  const syncedOwnDestIdsRef = useRef<Set<string>>(new Set());
  const promotedGuardRoleRef = useRef<string | null>(null);
  const [confirmConfig, setConfirmConfig] = useState<ConfirmDialogConfig | null>(null);
  const [sharePayload, setSharePayload] = useState<{
    name: string;
    email: string;
    phone?: string;
    message: string;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 3400);
  }, []);

  useEffect(() => {
    applyDocumentBranding({ appName, logoDataUrl });
  }, [appName, logoDataUrl, theme]);

  useEffect(() => {
    const unsub = subscribePublicBranding((nextBranding) => {
      const normalized: BrandingConfig = {
        appName: normalizeAppName(nextBranding.appName),
        logoDataUrl: nextBranding.logoDataUrl || '',
      };
      setBranding(normalized);
      saveCachedBranding(normalized);
    });
    return () => unsub();
  }, []);

  const applyServerState = useCallback((data: Partial<AppStatePayload>) => {
    if (Array.isArray(data.visitors)) setVisitors(data.visitors);
    if (Array.isArray(data.directory)) setDirectory(data.directory);
    if (Array.isArray(data.housingUnits)) setHousingUnits(data.housingUnits);
    if (data.geofence) setGeofence(data.geofence);
    if (data.branding) {
      const normalized: BrandingConfig = {
        appName: normalizeAppName(data.branding.appName),
        logoDataUrl: data.branding.logoDataUrl || '',
      };
      setBranding(normalized);
      saveCachedBranding(normalized);
    }
    setLoading(false);
  }, []);

  // Track Firebase Google Auth + attach Cloud Firestore listeners when authorized
  useEffect(() => {
    let active = true;
    let sseUnsub: (() => void) | null = null;

    const cleanupSubs = () => {
      if (fsUnsubRef.current) {
        fsUnsubRef.current();
        fsUnsubRef.current = null;
      }
      if (sseUnsub) {
        sseUnsub();
        sseUnsub = null;
      }
    };

    checkGoogleRedirectResult().catch((err) => {
      if (active) {
        const msg = formatFirebaseAuthError(err);
        setAuthError(msg);
        showToast(msg);
      }
    });

    const authUnsub = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      cleanupSubs();
      setFirebaseUser(user);
      setVisitors([]);
      setDirectory([]);
      setHousingUnits([]);
      knownPendingIdsRef.current = null;

      if (user) {
        setAuthError(null);
        setLoading(true);
        try {
          const resolved = await ensureAndResolveFirebaseUser(user);
          if (!active) return;

          if (!resolved.authorized) {
            setSession(null);
            setLoading(false);
            setAuthError(
              `Access denied for "${resolved.email || 'this Google ID'}". Ask your SPM NIWAS Admin or Primary Host to register this Google ID first.`
            );
            return;
          }

          if (resolved.role === 'superadmin') {
            await seedInitialFirestoreIfNeeded(user);
            if (!active) return;
          }

          fsUnsubRef.current = subscribeFirestoreCampusState(user, resolved, (partial) => {
            if (active) applyServerState(partial);
          });

          setDevPreviewOverride(false);
          const cloudSession: UserSession = {
            uid: user.uid,
            name: resolved.name,
            phone: resolved.phone,
            email: resolved.email,
            photoUrl: user.photoURL || undefined,
            role: resolved.role,
            availableRoles: resolved.availableRoles,
            allowedUnits: resolved.allowedUnits,
            guardJoinedAtMs: resolved.guardJoinedAt ? resolved.guardJoinedAt.toMillis() : undefined,
            loggedInAt: Date.now(),
          };
          setSession(cloudSession);
          setCurrentRole(resolved.role);
          setLoading(false);
        } catch (err) {
          if (active) {
            setLoading(false);
            const msg = formatFirebaseAuthError(err);
            setAuthError(msg);
            showToast(msg);
          }
        }
      } else {
        setSession(null);
        setAuthError(null);
        knownPendingIdsRef.current = null;
        fetchAppState()
          .then((data) => {
            if (!active) return;
            applyServerState(data);
            sseUnsub = subscribeToAppEvents((evtData) => {
              if (active) applyServerState(evtData);
            });
          })
          .catch(() => {
            if (active) setLoading(false);
          });
      }
    });

    return () => {
      active = false;
      authUnsub();
      cleanupSubs();
    };
  }, [applyServerState, showToast]);

  // Keep session allowedUnits & availableRoles synced if directory updates
  useEffect(() => {
    if (!session || directory.length === 0) return;
    const matches = directory.filter((d) => isSameDirectoryUser(d, session));
    const nextUnits = matches
      .filter((m) => m.zone === 'OFFICE' || m.zone === 'RESIDENTIAL')
      .map(formatDirectoryLabel);

    const nextRoles: RoleType[] = [];
    if (session.role === 'superadmin' || session.availableRoles?.includes('superadmin')) {
      nextRoles.push('superadmin');
    } else if (session.role === 'admin' || session.availableRoles?.includes('admin')) {
      nextRoles.push('admin');
    }
    if (matches.some((m) => m.zone === 'GUARD')) nextRoles.push('guard');
    if (matches.some((m) => m.zone === 'OFFICE' || m.zone === 'RESIDENTIAL')) {
      nextRoles.push('host');
    }
    const resolvedRoles = nextRoles.length > 0 ? nextRoles : session.availableRoles || [session.role];

    const unitsChanged = JSON.stringify(nextUnits) !== JSON.stringify(session.allowedUnits);
    const rolesChanged =
      JSON.stringify(resolvedRoles) !== JSON.stringify(session.availableRoles || [session.role]);

    if (unitsChanged || rolesChanged) {
      setSession((prev) =>
        prev
          ? {
              ...prev,
              allowedUnits: nextUnits,
              availableRoles: resolvedRoles,
            }
          : prev
      );
    }
  }, [directory, session]);

  useEffect(() => {
    syncedOwnDestIdsRef.current.clear();
    promotedGuardRoleRef.current = null;
  }, [firebaseUser?.uid]);

  // If an already signed-in user is granted GUARD access live, claim /guards/{uid} and re-subscribe
  useEffect(() => {
    if (
      !firebaseUser ||
      !session ||
      !session.availableRoles?.includes('guard') ||
      session.availableRoles?.includes('admin') ||
      session.availableRoles?.includes('superadmin') ||
      typeof session.guardJoinedAtMs === 'number' ||
      promotedGuardRoleRef.current === firebaseUser.uid
    ) {
      return;
    }
    promotedGuardRoleRef.current = firebaseUser.uid;
    let active = true;
    ensureAndResolveFirebaseUser(firebaseUser)
      .then((resolved) => {
        if (!active || !resolved.isGuard) return;
        if (fsUnsubRef.current) {
          fsUnsubRef.current();
          fsUnsubRef.current = null;
        }
        fsUnsubRef.current = subscribeFirestoreCampusState(firebaseUser, resolved, (partial) => {
          if (active) applyServerState(partial);
        });
        const joinedMs = resolved.guardJoinedAt ? resolved.guardJoinedAt.toMillis() : undefined;
        if (typeof joinedMs === 'number') {
          setSession((prev) => (prev ? { ...prev, guardJoinedAtMs: joinedMs } : prev));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [firebaseUser, session, applyServerState]);

  // Ensure any newly synced directory entries & destinations for the signed-in user get their UID bound
  useEffect(() => {
    if (!firebaseUser || firebaseUser.emailVerified === false || directory.length === 0) return;
    const email = (firebaseUser.email || '').trim().toLowerCase();
    if (!email) return;
    const toSync = directory.filter(
      (d) =>
        (d.zone === 'GUARD' || d.zone === 'OFFICE' || d.zone === 'RESIDENTIAL') &&
        (d.email || '').trim().toLowerCase() === email &&
        (d.uid !== firebaseUser.uid || !syncedOwnDestIdsRef.current.has(d.id))
    );
    if (toSync.length > 0) {
      toSync.forEach((d) => syncedOwnDestIdsRef.current.add(d.id));
      fsBindUidToOwnDirectoryEntries(firebaseUser, toSync).catch(() => {});
    }
  }, [firebaseUser, directory]);

  // Unlock WebAudio on first user gesture when alerts enabled
  useEffect(() => {
    const unlock = () => {
      if (hostAlertsEnabled) unlockSharedAudioContext();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [hostAlertsEnabled]);

  // Sync existing Web Push subscription for current signed-in user & role
  useEffect(() => {
    let active = true;
    if (!firebaseUser || !session) {
      getCurrentPushState().then((st) => {
        if (active) setBackgroundPushState(st);
      });
      return () => {
        active = false;
      };
    }
    syncExistingPushSubscription(firebaseUser, currentRole).then((st) => {
      if (active) setBackgroundPushState(st);
    });
    return () => {
      active = false;
    };
  }, [firebaseUser, session, currentRole]);

  // Play chime when a background push arrives while app window is open
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'SWAGAT_PUSH_RECEIVED') {
        playGateDoorbellChime();
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, []);

  const stopDoorbellLoop = useCallback(() => {
    if (doorbellTimerRef.current) {
      clearInterval(doorbellTimerRef.current);
      doorbellTimerRef.current = null;
    }
  }, []);

  const startDoorbellLoop = useCallback(() => {
    stopDoorbellLoop();
    playGateDoorbellChime();
    let rings = 1;
    doorbellTimerRef.current = setInterval(() => {
      const stillPending = visitors.some(
        (v) => v.status === 'PENDING' && canHostViewVisitor(v, session, directory)
      );
      if (!stillPending || rings >= 5) {
        stopDoorbellLoop();
        return;
      }
      rings++;
      playGateDoorbellChime();
    }, 3500);
  }, [visitors, session, directory, stopDoorbellLoop]);

  useEffect(() => {
    return () => stopDoorbellLoop();
  }, [stopDoorbellLoop]);

  // Monitor pending arrivals for logged-in Host
  useEffect(() => {
    if (!session || (session.role !== 'host' && currentRole !== 'host')) return;
    const pendingForHost = visitors.filter(
      (v) => v.status === 'PENDING' && canHostViewVisitor(v, session, directory)
    );
    const currentIds = new Set(pendingForHost.map((v) => v.id));

    if (knownPendingIdsRef.current === null) {
      knownPendingIdsRef.current = currentIds;
      if (pendingForHost.length > 0 && hostAlertsEnabled) {
        startDoorbellLoop();
      }
      return;
    }

    const brandNew = pendingForHost.filter((v) => !knownPendingIdsRef.current!.has(v.id));
    knownPendingIdsRef.current = currentIds;

    if (pendingForHost.length === 0) {
      stopDoorbellLoop();
    }
    if (brandNew.length > 0) {
      const latest = brandNew[0];
      if (hostAlertsEnabled) {
        startDoorbellLoop();
        if ('Notification' in window && Notification.permission === 'granted') {
          try {
            new Notification(`Guest at Main Gate — ${latest.visitorName}`, {
              body: `${latest.visitorType} for ${latest.destination}. Tap to Approve or Deny.`,
              tag: 'swagat-gate-arrival',
              ...(logoDataUrl ? { icon: logoDataUrl } : {}),
            });
          } catch {
            // ignore Notification failure
          }
        }
      }
      showToast(`New guest at Main Gate: ${latest.visitorName} (${latest.destination})`);
    }
  }, [
    visitors,
    session,
    currentRole,
    directory,
    hostAlertsEnabled,
    logoDataUrl,
    startDoorbellLoop,
    stopDoorbellLoop,
    showToast,
  ]);

  // Geofencing verification for Guard
  const refreshGuardLocation = useCallback(
    (manual = false) => {
      if (!geofence.enabled || geofence.lat === null || geofence.lng === null) return;
      if (currentRole !== 'guard') return;
      if (!navigator.geolocation) {
        guardGeoRef.current.status = 'DENIED';
        if (manual) setGpsPopup({ open: true, reason: 'DENIED', distanceMeters: null });
        return;
      }
      guardGeoRef.current.status = 'CHECKING';
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const dist = haversineMeters(
            pos.coords.latitude,
            pos.coords.longitude,
            geofence.lat!,
            geofence.lng!
          );
          guardGeoRef.current.distanceMeters = dist;
          guardGeoRef.current.status = dist <= geofence.radiusMeters ? 'INSIDE' : 'OUTSIDE';
          if (guardGeoRef.current.status === 'OUTSIDE') {
            setGpsPopup({ open: true, reason: 'OUTSIDE', distanceMeters: dist });
          } else if (manual) {
            setGpsPopup({ open: false, reason: 'DENIED', distanceMeters: dist });
            showToast('Location verified at Main Gate.');
          }
        },
        () => {
          guardGeoRef.current.status = 'DENIED';
          if (manual || currentRole === 'guard') {
            setGpsPopup({ open: true, reason: 'DENIED', distanceMeters: null });
          }
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
      );
    },
    [geofence, currentRole, showToast]
  );

  useEffect(() => {
    if (currentRole === 'guard' && geofence.enabled) {
      refreshGuardLocation(false);
    }
  }, [currentRole, geofence.enabled, refreshGuardLocation]);

  const enforceGuardGeofence = useCallback(() => {
    if (currentRole !== 'guard') return true;
    if (!geofence.enabled || geofence.lat === null || geofence.lng === null) return true;
    if (guardGeoRef.current.status === 'INSIDE') return true;
    refreshGuardLocation(false);
    if (guardGeoRef.current.status === 'OUTSIDE') {
      setGpsPopup({
        open: true,
        reason: 'OUTSIDE',
        distanceMeters: guardGeoRef.current.distanceMeters,
      });
    } else {
      setGpsPopup({ open: true, reason: 'DENIED', distanceMeters: null });
    }
    return false;
  }, [currentRole, geofence, refreshGuardLocation]);

  // Google Sign-In
  const handleGoogleLogin = async () => {
    setAuthError(null);
    setGoogleLoading(true);
    try {
      const user = await signInWithGoogleFirebase();
      if (user) {
        showToast(`Signed in as ${user.email || user.displayName || 'Google ID'}`);
      } else {
        showToast('Redirecting to Google Sign-In...');
      }
    } catch (err) {
      const msg = formatFirebaseAuthError(err);
      setAuthError(msg);
      showToast(msg);
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSwitchGoogleAccount = async () => {
    setDevPreviewOverride(false);
    setAuthError(null);
    setVisitors([]);
    setDirectory([]);
    setHousingUnits([]);
    stopDoorbellLoop();
    knownPendingIdsRef.current = null;
    setGoogleLoading(true);
    try {
      await signOutFirebase().catch(() => {});
      const user = await signInWithGoogleFirebase();
      if (user) {
        showToast(`Signed in as ${user.email || user.displayName || 'Google ID'}`);
      } else {
        showToast('Redirecting to Google Sign-In...');
      }
    } catch (err) {
      const msg = formatFirebaseAuthError(err);
      setAuthError(msg);
      showToast(msg);
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSwitchRole = (role: RoleType) => {
    if (
      (role === 'guard' || role === 'host') &&
      !isMobileDevice() &&
      !(isDevConsole && devPreviewOverride)
    ) {
      showToast('Guard and Host views can only be opened on a mobile device.');
      return;
    }
    if (session) {
      const allowed = session.availableRoles || [session.role];
      if (!allowed.includes(role)) return;
    }
    setCurrentRole(role);
  };

  const handleDevSelectLogin = () => {
    if (!isDevConsole) return;
    setDevPreviewOverride(false);
    setSession(null);
    setCurrentRole('guard');
  };

  const handleDevSelectRole = (role: RoleType) => {
    if (!isDevConsole) return;
    setDevPreviewOverride(true);
    setCurrentRole(role);
    if (role === 'guard') {
      const guardRec = directory.find((d) => d.zone === 'GUARD');
      setSession({
        uid: guardRec?.uid || 'dev_guard_uid',
        name: guardRec?.name || 'Ramesh Singh',
        phone: guardRec?.phone || '9000000001',
        email: guardRec?.email || 'ramesh.guard@spmniwas.in',
        role: 'guard',
        availableRoles: ['guard'],
        allowedUnits: [],
      });
    } else if (role === 'host') {
      const firstHost = directory.find((d) => d.zone === 'OFFICE' || d.zone === 'RESIDENTIAL');
      const hostEmail = (firstHost?.email || 'rahul.sharma@spmniwas.in').toLowerCase();
      const hostPhone = firstHost?.phone || '9876543210';
      const hostUnits = directory
        .filter(
          (d) =>
            (d.zone === 'OFFICE' || d.zone === 'RESIDENTIAL') &&
            ((hostEmail && (d.email || '').toLowerCase() === hostEmail) ||
              (hostPhone && normalizeIndianMobile(d.phone) === normalizeIndianMobile(hostPhone)))
        )
        .map(formatDirectoryLabel);
      setSession({
        uid: firstHost?.uid || 'dev_host_uid',
        name: firstHost?.name || 'Rahul Sharma',
        phone: hostPhone,
        email: hostEmail,
        role: 'host',
        availableRoles: ['host'],
        allowedUnits:
          hostUnits.length > 0
            ? hostUnits
            : ['IT Dept (Floor 2) - Rahul Sharma', 'Flat A-402 - Rahul Sharma'],
      });
    } else if (role === 'admin') {
      const adminRec = directory.find((d) => d.zone === 'ADMIN' && Boolean(d.email));
      const adminEmail = (adminRec?.email || 'admin@spmniwas.in').toLowerCase();
      const hostUnits = directory
        .filter(
          (d) =>
            (d.zone === 'OFFICE' || d.zone === 'RESIDENTIAL') &&
            (d.email || '').toLowerCase() === adminEmail
        )
        .map(formatDirectoryLabel);
      setSession({
        uid: adminRec?.uid || 'dev_admin_uid',
        name: adminRec?.name || 'SPM NIWAS Admin',
        phone: adminRec?.phone || '',
        email: adminEmail,
        role: 'admin',
        availableRoles: hostUnits.length > 0 ? ['admin', 'host'] : ['admin'],
        allowedUnits: hostUnits,
      });
    } else {
      const hostUnits = directory
        .filter(
          (d) =>
            (d.zone === 'OFFICE' || d.zone === 'RESIDENTIAL') &&
            (d.email || '').toLowerCase() === SUPERADMIN_EMAIL
        )
        .map(formatDirectoryLabel);
      setSession({
        uid: 'dev_superadmin_uid',
        name: 'Director SPM NIWAS',
        phone: '',
        email: SUPERADMIN_EMAIL,
        role: 'superadmin',
        availableRoles: hostUnits.length > 0 ? ['superadmin', 'host'] : ['superadmin'],
        allowedUnits: hostUnits,
      });
    }
  };

  const handleLogout = async () => {
    setDevPreviewOverride(false);
    setSession(null);
    setVisitors([]);
    setDirectory([]);
    setHousingUnits([]);
    setAuthError(null);
    stopDoorbellLoop();
    knownPendingIdsRef.current = null;
    if (firebaseUser) {
      await removeCurrentDevicePushSubscription(firebaseUser).catch(() => {});
      await signOutFirebase().catch(() => {});
    }
    showToast('Signed out.');
  };

  const handleEnableHostAlerts = async (): Promise<{ ok: boolean; message: string }> => {
    unlockSharedAudioContext();
    setHostAlertsEnabled(true);
    try {
      localStorage.setItem('swagat_host_alerts_v1', '1');
    } catch {
      // ignore
    }
    if (firebaseUser && firebaseUser.emailVerified !== false) {
      const myEmail = (firebaseUser.email || '').trim().toLowerCase();
      const ownEntries = directory.filter(
        (d) =>
          (d.zone === 'GUARD' || d.zone === 'OFFICE' || d.zone === 'RESIDENTIAL') &&
          (d.email || '').trim().toLowerCase() === myEmail
      );
      if (ownEntries.length > 0) {
        fsBindUidToOwnDirectoryEntries(firebaseUser, ownEntries).catch(() => {});
      }
    }
    const pushRes = await enableBackgroundPush(firebaseUser, currentRole);
    setBackgroundPushState(pushRes.state);
    playGateDoorbellChime();
    const message = pushRes.ok ? pushRes.message : 'Gate Bell active! ' + pushRes.message;
    showToast(message);
    return { ok: pushRes.ok, message };
  };

  const handleEnableBackgroundPush = async () => {
    unlockSharedAudioContext();
    const pushRes = await enableBackgroundPush(firebaseUser, currentRole);
    setBackgroundPushState(pushRes.state);
    if (pushRes.ok) {
      playGateDoorbellChime();
    }
    showToast(pushRes.message);
  };

  const handleTestHostAlerts = async (): Promise<{ ok: boolean; message: string }> => {
    unlockSharedAudioContext();
    playGateDoorbellChime();
    const res = await sendTestBackgroundPush(firebaseUser, currentRole, appName);
    showToast(res.message);
    return res;
  };

  const handleShareInvite = useCallback(
    (name: string, email: string, phone?: string, unit?: string) => {
      const targetEmail = email.trim().toLowerCase();
      const myEmail = (session?.email || '').trim().toLowerCase();
      const targetPhone = normalizeIndianMobile(phone || '');
      const myPhone = normalizeIndianMobile(session?.phone || '');
      if (
        (myEmail && targetEmail && targetEmail === myEmail) ||
        (myPhone && targetPhone && targetPhone === myPhone)
      ) {
        showToast('You cannot send an invite to yourself.');
        return;
      }
      const appUrl = window.location.href.split('?')[0];
      const unitLine = unit ? `\nAssigned: ${unit}` : '';
      const msg = `Namaste ${name}! Your ${appName} access for *SPM NIWAS* is active.\n\nLink: ${appUrl}\nGoogle ID: ${email}${unitLine}\n\nOpen the link and tap *Continue with Google* using ${email}.`;
      setSharePayload({ name, email, phone, message: msg });
    },
    [appName, session?.email, session?.phone, showToast]
  );

  const isCloudMode = Boolean(firebaseUser);

  const saveCreateVisitor = async (rec: Omit<VisitorRecord, 'id'>): Promise<WalkInPushResult | void> => {
    const created = isCloudMode ? await fsCreateVisitor(rec) : await createVisitor(rec);
    if (created.status === 'PENDING' && isCloudMode) {
      return notifyHostsForWalkIn(created, appName).catch((err) => ({
        ok: false,
        sent: 0,
        failed: 0,
        targetCount: 0,
        subCount: 0,
        error: err instanceof Error ? err.message : 'Push dispatch failed.',
      }));
    }
  };

  const saveUpdateVisitorStatus = async (
    id: string,
    status: VisitorStatus,
    verifiedPassCode?: string
  ) => {
    const targetVisitor = visitors.find((v) => v.id === id);
    if (isCloudMode) {
      await fsUpdateVisitorStatus(id, status, verifiedPassCode);
    } else {
      await updateVisitorStatusApi(id, status, verifiedPassCode);
    }
    if (
      isCloudMode &&
      targetVisitor &&
      targetVisitor.status === 'PENDING' &&
      (status === 'APPROVED' || status === 'DENIED')
    ) {
      notifyGuardsForDecision(targetVisitor, status, appName).catch(() => {});
    }
  };

  const saveDeleteVisitors = async (ids: string[]) => {
    if (ids.length === 0) return;
    if (isCloudMode) {
      await fsDeleteVisitors(ids);
    } else {
      await deleteVisitorsApi(ids);
    }
  };

  const saveCreateDirectoryEntries = async (
    entries: Array<Omit<DirectoryEntry, 'id'> & { id?: string }>
  ) => {
    const enriched = entries.map((entry) => {
      if (entry.uid) return entry;
      const entryEmail = (entry.email || '').trim().toLowerCase();
      if (!entryEmail) return entry;
      const knownUid =
        (firebaseUser?.email && firebaseUser.email.trim().toLowerCase() === entryEmail
          ? firebaseUser.uid
          : '') ||
        directory.find(
          (d) => Boolean(d.uid) && (d.email || '').trim().toLowerCase() === entryEmail
        )?.uid;
      return knownUid ? { ...entry, uid: knownUid } : entry;
    });
    return isCloudMode ? fsCreateDirectoryEntries(enriched) : createDirectoryEntriesApi(enriched);
  };

  const saveUpdateDirectoryEntry = async (id: string, patch: Partial<DirectoryEntry>) => {
    if (isCloudMode) {
      await fsUpdateDirectoryEntry(id, patch);
    } else {
      await updateDirectoryEntryApi(id, patch);
    }
  };

  const saveDeleteDirectoryEntry = async (id: string) => {
    if (isCloudMode) {
      await fsDeleteDirectoryEntry(id);
    } else {
      await deleteDirectoryEntryApi(id);
    }
  };

  const saveDeleteDirectoryByUser = async (opts: {
    email?: string;
    phone?: string;
    id?: string;
  }) => {
    if (isCloudMode) {
      await fsDeleteDirectoryByUser(opts);
    } else {
      await deleteDirectoryByUserApi(opts);
    }
  };

  const saveAddHousingUnits = async (unitsText: string) => {
    if (isCloudMode) {
      return fsAddHousingUnits(unitsText, housingUnits);
    }
    const res = await addHousingUnitsApi(unitsText);
    return { added: res.added };
  };

  const saveDeleteHousingUnit = async (unit: string) => {
    if (isCloudMode) {
      await fsDeleteHousingUnit(unit);
    } else {
      await deleteHousingUnitApi(unit);
    }
  };

  const saveUpdateBranding = async (patch: Partial<BrandingConfig>) => {
    const nextBranding: BrandingConfig = {
      appName: normalizeAppName(patch.appName !== undefined ? patch.appName : appName),
      logoDataUrl: patch.logoDataUrl !== undefined ? patch.logoDataUrl : logoDataUrl,
    };
    if (isCloudMode) {
      await fsUpdateCampusSettings(geofence, { appName, logoDataUrl }, patch);
    } else {
      await updateBrandingApi(patch);
    }
    setBranding(nextBranding);
    saveCachedBranding(nextBranding);
  };

  const saveUpdateGeofence = async (geo: GeofenceConfig) => {
    if (isCloudMode) {
      await fsUpdateCampusSettings(geofence, { appName, logoDataUrl }, { geofence: geo });
    } else {
      await updateGeofenceApi(geo);
    }
  };

  const handleDeleteAllData = async () => {
    if (isCloudMode) {
      await fsDeleteAllTestData(firebaseUser?.uid);
    } else {
      await deleteAllTestDataApi();
    }
    const defaultBrand: BrandingConfig = { appName: DEFAULT_APP_NAME, logoDataUrl: '' };
    setVisitors([]);
    setDirectory([]);
    setHousingUnits([]);
    setBranding(defaultBrand);
    saveCachedBranding(defaultBrand);
    setGeofence({ enabled: false, lat: null, lng: null, radiusMeters: 100 });
    knownPendingIdsRef.current = null;
    setSession((prev) =>
      prev
        ? {
            ...prev,
            allowedUnits: [],
            availableRoles: prev.role === 'superadmin' ? ['superadmin'] : prev.availableRoles,
          }
        : prev
    );
    showToast('All test data deleted. Campus is ready for production!');
  };

  const handleTagHostToHousingUnit = async (hostEmail: string, unit: string) => {
    const cleanEmail = hostEmail.trim().toLowerCase();
    if (!cleanEmail || !unit) return;
    const hostRec =
      directory.find(
        (d) => (d.email || '').trim().toLowerCase() === cleanEmail && d.zone === 'OFFICE'
      ) ||
      directory.find(
        (d) =>
          (d.email || '').trim().toLowerCase() === cleanEmail &&
          d.zone === 'RESIDENTIAL' &&
          !d.isFamilyMember
      );
    if (!hostRec) {
      showToast('Select a valid host with a Google ID.');
      return;
    }

    const hostResRecs = directory.filter(
      (d) =>
        d.zone === 'RESIDENTIAL' &&
        !d.isFamilyMember &&
        ((d.email || '').trim().toLowerCase() === cleanEmail ||
          (hostRec.uid && d.uid === hostRec.uid))
    );
    if (hostResRecs.length > 0) {
      showToast(
        `${hostRec.name} is already tagged to ${hostResRecs[0].unit}. Untag it first to assign another flat.`
      );
      return;
    }

    const existingUnitPrimary = directory.find(
      (d) => d.zone === 'RESIDENTIAL' && !d.isFamilyMember && isSameUnit(d.unit, unit)
    );
    if (existingUnitPrimary) {
      showToast(
        `${unit} is already tagged to ${existingUnitPrimary.name}. Untag it first before assigning another host.`
      );
      return;
    }

    const hostResIds = new Set(hostResRecs.map((r) => r.id));
    const hostResUnits = new Set(hostResRecs.map((r) => r.unit.trim().toLowerCase()));
    const hostUid = hostRec.uid || hostResRecs.find((r) => r.uid)?.uid;

    const rawFamilyMembers = directory.filter((d) => {
      if (d.zone !== 'RESIDENTIAL' || d.isFamilyMember !== true) return false;
      if (hostUid && d.primaryHostUid) {
        return d.primaryHostUid === hostUid;
      }
      if (d.primaryHostDirectoryId) {
        return hostResIds.has(d.primaryHostDirectoryId);
      }
      return hostResUnits.has(d.unit.trim().toLowerCase());
    });

    const uniqueFamilyMap = new Map<string, DirectoryEntry>();
    for (const fam of rawFamilyMembers) {
      const famEmail = (fam.email || '').trim().toLowerCase();
      const famPhone = normalizeIndianMobile(fam.phone);
      const key = famEmail
        ? `E_${famEmail}`
        : famPhone
          ? `P_${famPhone}`
          : `N_${fam.name.trim().toLowerCase()}`;
      if (!uniqueFamilyMap.has(key)) {
        uniqueFamilyMap.set(key, fam);
      }
    }

    const { created } = await saveCreateDirectoryEntries([
      {
        zone: 'RESIDENTIAL',
        unit,
        name: hostRec.name,
        email: cleanEmail,
        phone: hostRec.phone,
        ...(hostUid ? { uid: hostUid } : {}),
        isPrimaryHost: true,
      },
    ]);
    const createdPrimaryId = created[0]?.id;

    const existingInTargetUnit = directory.filter(
      (d) => d.zone === 'RESIDENTIAL' && isSameUnit(d.unit, unit)
    );
    const inheritedFamilyEntries: Array<Omit<DirectoryEntry, 'id'> & { id?: string }> = [];
    for (const fam of Array.from(uniqueFamilyMap.values()).slice(0, 2)) {
      const famEmail = (fam.email || '').trim().toLowerCase();
      const famPhone = normalizeIndianMobile(fam.phone);
      const alreadyInUnit = existingInTargetUnit.some(
        (ex) =>
          (famEmail && (ex.email || '').trim().toLowerCase() === famEmail) ||
          (!famEmail && famPhone && normalizeIndianMobile(ex.phone) === famPhone)
      );
      if (alreadyInUnit) continue;
      const slotNum = inheritedFamilyEntries.length + 1;
      inheritedFamilyEntries.push({
        ...(createdPrimaryId && slotNum <= 2 ? { id: `fam_${createdPrimaryId}_${slotNum}` } : {}),
        zone: 'RESIDENTIAL',
        unit,
        name: fam.name,
        ...(famEmail ? { email: famEmail } : {}),
        phone: fam.phone || '',
        ...(fam.uid ? { uid: fam.uid } : {}),
        ...(hostUid ? { primaryHostUid: hostUid } : {}),
        ...(createdPrimaryId ? { primaryHostDirectoryId: createdPrimaryId } : {}),
        isFamilyMember: true,
        isPrimaryHost: false,
      });
    }

    if (inheritedFamilyEntries.length > 0) {
      await saveCreateDirectoryEntries(inheritedFamilyEntries);
    }

    showToast(
      inheritedFamilyEntries.length > 0
        ? `Tagged ${hostRec.name} (+${inheritedFamilyEntries.length} family) to ${unit}`
        : `Tagged ${hostRec.name} to ${unit}`
    );
  };

  // Pure mobile shell
  const shellClass =
    'w-full sm:max-w-[430px] h-[100dvh] sm:h-[850px] bg-slate-50 dark:bg-slate-950 sm:rounded-[2.5rem] sm:shadow-xl sm:border sm:border-slate-200 dark:sm:border-slate-800 flex flex-col overflow-hidden relative transition-colors duration-200';

  return (
    <div className="bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 min-h-screen flex flex-col items-center justify-center sm:p-4 transition-colors duration-200">
      <div className={shellClass}>
        <HeaderBar
          session={session}
          currentRole={currentRole}
          directory={directory}
          appName={appName}
          logoDataUrl={logoDataUrl}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onSwitchRole={handleSwitchRole}
          onRequestLogout={() =>
            setConfirmConfig({
              title: 'Confirm Logout',
              message: `Are you sure you want to log out of ${session?.name || 'your account'}?`,
              confirmLabel: 'Logout',
              onConfirm: handleLogout,
            })
          }
        />

        <OfflineIndicator />

        {loading ? (
          <div className="flex-1 flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
            <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
              Connecting to {appName}...
            </p>
          </div>
        ) : !session ? (
          <LoginView
            appName={appName}
            logoDataUrl={logoDataUrl}
            googleLoading={googleLoading}
            firebaseEmail={firebaseUser?.email || null}
            authError={authError}
            onGoogleLogin={handleGoogleLogin}
            onSwitchGoogleAccount={handleSwitchGoogleAccount}
          />
        ) : (
          <main className="flex-1 overflow-y-auto no-scrollbar p-4 space-y-4 pb-20">
            {(currentRole === 'guard' || currentRole === 'host') &&
            !isMobile &&
            !(isDevConsole && devPreviewOverride) ? (
              <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 shadow-sm border border-slate-200 dark:border-slate-800 text-center space-y-4 my-8">
                <div className="w-14 h-14 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto">
                  <Smartphone className="w-7 h-7" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50">
                    Mobile Device Required
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {currentRole === 'guard' ? 'Guard Gate Console' : 'Host'} can only be
                    opened on a mobile phone. Please open {appName} on your mobile device.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (session.role === 'admin' || session.role === 'superadmin') {
                      setCurrentRole(session.role);
                    } else {
                      handleLogout();
                    }
                  }}
                  className="w-full min-h-[44px] bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm py-3 rounded-xl transition"
                >
                  {session.role === 'admin' || session.role === 'superadmin'
                    ? 'Back to Admin Dashboard'
                    : 'Return to Login'}
                </button>
              </div>
            ) : (
              <>
                {currentRole === 'guard' && (
                  <GuardView
                    visitors={visitors}
                    directory={directory}
                    appName={appName}
                    guardJoinedAtMs={
                      devPreviewOverride ||
                      session.role === 'admin' ||
                      session.role === 'superadmin'
                        ? undefined
                        : (session.guardJoinedAtMs ?? session.loggedInAt ?? Date.now())
                    }
                    backgroundPushState={backgroundPushState}
                    onEnableBackgroundPush={handleEnableBackgroundPush}
                    onEnforceGeofence={enforceGuardGeofence}
                    onLookupPreApprovedPass={async (code, visitorId) => {
                      if (isCloudMode) {
                        return fsLookupPreApprovedByPassCode(code, visitorId);
                      }
                      return (
                        visitors.find(
                          (v) =>
                            v.passCode === code &&
                            v.status === 'PRE_APPROVED' &&
                            (!visitorId || v.id === visitorId)
                        ) || null
                      );
                    }}
                    onCreateVisitor={saveCreateVisitor}
                    onUpdateVisitorStatus={async (id, st, verifiedPassCode) => {
                      await saveUpdateVisitorStatus(id, st, verifiedPassCode);
                      const labels: Record<VisitorStatus, string> = {
                        PENDING: 'Pending approval',
                        PRE_APPROVED: 'Pre-approved',
                        APPROVED: 'Entry Approved!',
                        DENIED: 'Entry Denied.',
                        CHECKED_OUT: 'Visitor Checked Out.',
                      };
                      showToast(labels[st]);
                    }}
                    onOpenPassModal={setActivePassVisitor}
                    onShowToast={showToast}
                  />
                )}

                {currentRole === 'host' && (
                  <HostView
                    session={session}
                    visitors={visitors}
                    directory={directory}
                    appName={appName}
                    logoDataUrl={logoDataUrl}
                    hostAlertsEnabled={hostAlertsEnabled}
                    backgroundPushState={backgroundPushState}
                    onEnableHostAlerts={handleEnableHostAlerts}
                    onTestHostAlerts={handleTestHostAlerts}
                    onRefreshVisitors={async () => {
                      if (!isCloudMode) {
                        const data = await fetchAppState();
                        applyServerState(data);
                      }
                      showToast('Synced latest Main Gate requests!');
                    }}
                    onCreateVisitor={async (rec) => {
                      return isCloudMode ? fsCreateVisitor(rec) : createVisitor(rec);
                    }}
                    onUpdateVisitorStatus={async (id, st) => {
                      await saveUpdateVisitorStatus(id, st);
                    }}
                    onAddFamilyMember={async (entryBase, units) => {
                      const ownerUid = firebaseUser?.uid || session.uid;
                      const unitKeys = new Set(units.map((u) => u.trim().toLowerCase()));
                      const existingHostFamily = directory.filter(
                        (d) =>
                          d.zone === 'RESIDENTIAL' &&
                          d.isFamilyMember === true &&
                          (unitKeys.has(d.unit.trim().toLowerCase()) ||
                            (ownerUid && d.primaryHostUid === ownerUid))
                      );
                      const distinctFamilyKeys = new Set(
                        existingHostFamily.map((d) =>
                          ((d.email || '').trim().toLowerCase() ||
                            normalizeIndianMobile(d.phone) ||
                            d.id)
                        )
                      );
                      if (distinctFamilyKeys.size >= 2) {
                        throw new Error('One host can add only up to 2 family members.');
                      }

                      const matchedPrimaries = units
                        .map((unitName) => ({
                          unitName,
                          primaryRec: directory.find(
                            (d) =>
                              d.zone === 'RESIDENTIAL' &&
                              !d.isFamilyMember &&
                              isSameDirectoryUser(d, session) &&
                              d.unit.trim().toLowerCase() === unitName.trim().toLowerCase()
                          ),
                        }))
                        .filter((item): item is { unitName: string; primaryRec: DirectoryEntry } =>
                          Boolean(item.primaryRec)
                        );

                      if (isCloudMode && firebaseUser) {
                        const unbound = matchedPrimaries
                          .map((item) => item.primaryRec)
                          .filter((rec) => rec.uid !== firebaseUser.uid);
                        if (unbound.length > 0) {
                          await fsBindUidToOwnDirectoryEntries(firebaseUser, unbound);
                        }
                      }

                      const existingIds = new Set(directory.map((d) => d.id));
                      const entriesToCreate =
                        matchedPrimaries.length > 0
                          ? matchedPrimaries.map(({ unitName, primaryRec }) => {
                              const slot1 = `fam_${primaryRec.id}_1`;
                              const slot2 = `fam_${primaryRec.id}_2`;
                              const chosenSlotId = !existingIds.has(slot1)
                                ? slot1
                                : !existingIds.has(slot2)
                                  ? slot2
                                  : null;
                              if (!chosenSlotId) {
                                throw new Error('One host can add only up to 2 family members.');
                              }
                              return {
                                id: chosenSlotId,
                                ...entryBase,
                                unit: primaryRec.unit || unitName,
                                ...(ownerUid ? { primaryHostUid: ownerUid } : {}),
                                primaryHostDirectoryId: primaryRec.id,
                              };
                            })
                          : units.map((unitName) => ({
                              ...entryBase,
                              unit: unitName,
                              ...(ownerUid ? { primaryHostUid: ownerUid } : {}),
                            }));

                      await saveCreateDirectoryEntries(entriesToCreate);
                    }}
                    onDeleteDirectoryEntry={async (idOrIds) => {
                      const ids = Array.isArray(idOrIds) ? idOrIds : [idOrIds];
                      for (const targetId of ids) {
                        await saveDeleteDirectoryEntry(targetId);
                      }
                      showToast('Family member removed.');
                    }}
                    onShareInvite={handleShareInvite}
                    onRequestConfirm={setConfirmConfig}
                    onShowToast={showToast}
                  />
                )}
              </>
            )}

            {currentRole === 'admin' && (
              <AdminView
                visitors={visitors}
                directory={directory}
                housingUnits={housingUnits}
                onDeleteVisitors={saveDeleteVisitors}
                onAddDirectoryEntries={async (entries) => {
                  const resUnits = entries
                    .filter((e) => e.zone === 'RESIDENTIAL' && e.unit.trim())
                    .map((e) => e.unit.trim())
                    .join(', ');
                  if (resUnits) await saveAddHousingUnits(resUnits);
                  await saveCreateDirectoryEntries(entries);
                }}
                onUpdateDirectoryEntries={async (updates) => {
                  for (const item of updates) {
                    await saveUpdateDirectoryEntry(item.id, item.patch);
                  }
                }}
                onAddHousingUnits={saveAddHousingUnits}
                onDeleteHousingUnit={async (unit) => {
                  await saveDeleteHousingUnit(unit);
                  showToast(`Removed ${unit} from Housing Units.`);
                }}
                onTagHostToHousingUnit={handleTagHostToHousingUnit}
                onDeleteDirectoryEntry={async (id) => {
                  const target = directory.find((d) => d.id === id);
                  await saveDeleteDirectoryEntry(id);
                  if (target && target.zone === 'RESIDENTIAL' && !target.isFamilyMember) {
                    const otherPrimariesOnUnit = directory.some(
                      (d) =>
                        d.id !== id &&
                        d.zone === 'RESIDENTIAL' &&
                        !d.isFamilyMember &&
                        isSameUnit(d.unit, target.unit)
                    );
                    const linkedFamily = directory.filter((d) => {
                      if (d.zone !== 'RESIDENTIAL' || !d.isFamilyMember) return false;
                      if (!isSameUnit(d.unit, target.unit)) return false;
                      if (d.primaryHostDirectoryId === target.id) return true;
                      if (target.uid && d.primaryHostUid === target.uid) return true;
                      return !otherPrimariesOnUnit;
                    });
                    for (const fam of linkedFamily) {
                      await saveDeleteDirectoryEntry(fam.id);
                    }
                  }
                  showToast('Directory entry removed.');
                }}
                onDeleteUser={async (opts) => {
                  await saveDeleteDirectoryByUser(opts);
                  showToast('User deleted from directory.');
                }}
                onShareInvite={handleShareInvite}
                onRequestConfirm={setConfirmConfig}
                onShowToast={showToast}
              />
            )}

            {currentRole === 'superadmin' && (
              <SuperAdminView
                directory={directory}
                appName={appName}
                logoDataUrl={logoDataUrl}
                geofence={geofence}
                onAddAdmin={async (entry) => {
                  await saveCreateDirectoryEntries([entry]);
                }}
                onUpdateAdmin={async (id, name, email) => {
                  await saveUpdateDirectoryEntry(id, { name, email });
                }}
                onDeleteAdmin={async (id) => {
                  await saveDeleteDirectoryEntry(id);
                  showToast('Deleted from Approved Admins.');
                }}
                onUpdateBranding={saveUpdateBranding}
                onUpdateGeofence={saveUpdateGeofence}
                onDeleteAllData={handleDeleteAllData}
                onRequestConfirm={setConfirmConfig}
                onShowToast={showToast}
              />
            )}
          </main>
        )}
      </div>

      {/* Global Toast Notification Banner (always above modals) */}
      {toastMessage && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] max-w-[398px] bg-slate-900 dark:bg-slate-800 text-white text-sm font-semibold px-4 py-3 rounded-2xl shadow-xl border border-slate-700 z-[70] flex items-center justify-between">
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Modals */}
      <PassModal
        visitor={activePassVisitor}
        appName={appName}
        logoDataUrl={logoDataUrl}
        onClose={() => setActivePassVisitor(null)}
      />

      <ConfirmActionModal config={confirmConfig} onClose={() => setConfirmConfig(null)} />

      <GuardGpsModal
        popup={gpsPopup}
        radiusMeters={geofence.radiusMeters}
        onClose={() => setGpsPopup((prev) => ({ ...prev, open: false }))}
        onRetry={() => refreshGuardLocation(true)}
      />

      <ShareInviteModal
        payload={sharePayload}
        appName={appName}
        onClose={() => setSharePayload(null)}
        onCopy={async () => {
          if (!sharePayload) return;
          try {
            await navigator.clipboard.writeText(sharePayload.message);
            showToast('Invite copied to clipboard!');
          } catch {
            showToast('Could not copy automatically.');
          }
        }}
      />

      {isDevConsole && (
        <BottomLeftRoleSwitcher
          hasSession={Boolean(session)}
          currentRole={currentRole}
          onSelectLogin={handleDevSelectLogin}
          onSelectRole={handleDevSelectRole}
        />
      )}
    </div>
  );
}
