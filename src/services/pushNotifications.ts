import type { User } from 'firebase/auth';
import { auth } from '../firebase';
import type { RoleType, VisitorRecord, VisitorStatus } from '../types/swagat';
import {
  fsDeletePushSubscription,
  fsGetPushSubscriptionsForGuards,
  fsGetPushSubscriptionsForHostUids,
  fsSavePushSubscription,
  type PushSubscriptionPayload,
} from './firestoreSync';

export type BackgroundPushState =
  | 'checking'
  | 'active'
  | 'idle'
  | 'denied'
  | 'vapid_missing'
  | 'unsupported';

export interface PushConfigResponse {
  configured: boolean;
  publicKey: string;
  error?: string;
}

let cachedConfig: PushConfigResponse | null = null;

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray.buffer;
}

function arrayBufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function extractSubscriptionPayload(sub: PushSubscription): PushSubscriptionPayload | null {
  const endpoint = sub.endpoint || '';
  const p256dh = arrayBufferToBase64Url(sub.getKey('p256dh'));
  const authKey = arrayBufferToBase64Url(sub.getKey('auth'));
  if (!endpoint || !p256dh || !authKey) return null;
  return { endpoint, p256dh, auth: authKey };
}

async function getOrCreateSubscription(
  reg: ServiceWorkerRegistration,
  publicKey: string
): Promise<PushSubscription> {
  const normalizedTarget = publicKey.replace(/=+$/, '');
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    const currentKey = arrayBufferToBase64Url(sub.options?.applicationServerKey ?? null).replace(
      /=+$/,
      ''
    );
    if (currentKey && currentKey !== normalizedTarget) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  return sub;
}

export async function fetchPushConfig(forceRefresh = false): Promise<PushConfigResponse> {
  if (cachedConfig && !forceRefresh) return cachedConfig;
  try {
    const res = await fetch('/api/push/config');
    if (!res.ok) {
      return { configured: false, publicKey: '' };
    }
    const data = (await res.json()) as PushConfigResponse;
    cachedConfig = {
      configured: Boolean(data.configured && data.publicKey),
      publicKey: String(data.publicKey || ''),
      error: data.error ? String(data.error) : undefined,
    };
    return cachedConfig;
  } catch {
    return { configured: false, publicKey: '' };
  }
}

export async function getCurrentPushState(): Promise<BackgroundPushState> {
  if (!isWebPushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const cfg = await fetchPushConfig();
  if (!cfg.configured || !cfg.publicKey) return 'vapid_missing';
  if (Notification.permission !== 'granted') return 'idle';
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return sub ? 'active' : 'idle';
  } catch {
    return 'idle';
  }
}

export async function enableBackgroundPush(
  user: User | null,
  role: RoleType
): Promise<{ ok: boolean; state: BackgroundPushState; message: string }> {
  if (!isWebPushSupported()) {
    return {
      ok: false,
      state: 'unsupported',
      message: 'Background push notifications are not supported in this browser.',
    };
  }

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();

  if (permission !== 'granted') {
    return {
      ok: false,
      state: permission === 'denied' ? 'denied' : 'idle',
      message:
        permission === 'denied'
          ? 'Notifications are blocked in browser settings. Enable them for this site.'
          : 'Notification permission was not granted.',
    };
  }

  const cfg = await fetchPushConfig(true);
  if (!cfg.configured || !cfg.publicKey) {
    return {
      ok: false,
      state: 'vapid_missing',
      message: cfg.error
        ? `Push key error: ${cfg.error}`
        : 'In-app Gate Bell active. Add VAPID keys in Secrets/Vercel to wake phones when locked.',
    };
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.update().catch(() => {});
    const sub = await getOrCreateSubscription(reg, cfg.publicKey);
    const payload = extractSubscriptionPayload(sub);
    if (!payload) {
      return {
        ok: false,
        state: 'idle',
        message: 'Could not read browser push keys. Please try again.',
      };
    }
    if (user) {
      await fsSavePushSubscription(user, role, payload);
    }
    return {
      ok: true,
      state: 'active',
      message: 'Lock-Screen Push & Sound Notifications active!',
    };
  } catch (err) {
    return {
      ok: false,
      state: 'idle',
      message:
        err instanceof Error ? err.message : 'Could not enable background notifications.',
    };
  }
}

export async function syncExistingPushSubscription(
  user: User | null,
  role: RoleType
): Promise<BackgroundPushState> {
  if (!user || !isWebPushSupported()) return isWebPushSupported() ? 'idle' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';

  const cfg = await fetchPushConfig();
  if (!cfg.configured || !cfg.publicKey) return 'vapid_missing';
  if (Notification.permission !== 'granted') return 'idle';

  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await getOrCreateSubscription(reg, cfg.publicKey);
    const payload = extractSubscriptionPayload(sub);
    if (!payload) return 'idle';
    await fsSavePushSubscription(user, role, payload);
    return 'active';
  } catch {
    return 'idle';
  }
}

export async function removeCurrentDevicePushSubscription(user: User | null): Promise<void> {
  if (!user || !isWebPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub?.endpoint) {
      await fsDeletePushSubscription(user, sub.endpoint);
    }
  } catch {
    // ignore cleanup failure on logout
  }
}

async function dispatchWebPush(
  subscriptions: PushSubscriptionPayload[],
  notification: { title: string; body: string; url?: string; tag?: string; appName?: string }
): Promise<{ ok: boolean; sent: number; failed: number; error?: string }> {
  if (subscriptions.length === 0) {
    return { ok: false, sent: 0, failed: 0, error: 'No active device subscriptions found.' };
  }
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { ok: false, sent: 0, failed: 0, error: 'Not signed in.' };
  }
  const cfg = await fetchPushConfig();
  if (!cfg.configured) {
    return { ok: false, sent: 0, failed: 0, error: 'VAPID keys not configured on server.' };
  }

  try {
    const token = await currentUser.getIdToken();
    const res = await fetch('/api/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        subscriptions,
        ...notification,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      configured?: boolean;
      sent?: number;
      failed?: number;
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        sent: 0,
        failed: subscriptions.length,
        error: data.error || `Push server error (${res.status})`,
      };
    }
    return {
      ok: Boolean(data.ok && (data.sent ?? 0) > 0),
      sent: Number(data.sent || 0),
      failed: Number(data.failed || 0),
      error: data.configured === false ? 'VAPID keys missing on server.' : data.error,
    };
  } catch (err) {
    return {
      ok: false,
      sent: 0,
      failed: subscriptions.length,
      error: err instanceof Error ? err.message : 'Push request failed.',
    };
  }
}

export async function sendTestBackgroundPush(
  user: User | null,
  role: RoleType,
  appName = 'Swagat'
): Promise<{ ok: boolean; message: string }> {
  const cleanName = appName.trim() || 'Swagat';
  if (!user || !isWebPushSupported()) {
    return { ok: false, message: 'Chime played! Background push requires mobile browser login.' };
  }
  if (Notification.permission !== 'granted') {
    return { ok: false, message: 'Tap Enable to grant background notification permission.' };
  }
  const cfg = await fetchPushConfig(true);
  if (!cfg.configured || !cfg.publicKey) {
    return {
      ok: false,
      message: cfg.error
        ? `Chime played! Push key error: ${cfg.error}`
        : 'Chime played! Add VAPID keys on server for off-screen push.',
    };
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.update().catch(() => {});
    let sub = await getOrCreateSubscription(reg, cfg.publicKey);
    let payload = extractSubscriptionPayload(sub);
    if (!payload) {
      return { ok: false, message: 'Could not read device push key.' };
    }
    await fsSavePushSubscription(user, role, payload);
    let result = await dispatchWebPush([payload], {
      appName: cleanName,
      title: `${cleanName} Test Alert`,
      body: 'Background push connected. Set Chrome notification sound in Android Settings if quiet.',
      url: '/',
      tag: `swagat-test-${Date.now()}`,
    });

    if (!result.ok && result.error && /\b(401|403|404|410)\b|vapid|expired|unsubscribed/i.test(result.error)) {
      await sub.unsubscribe().catch(() => {});
      sub = await getOrCreateSubscription(reg, cfg.publicKey);
      const renewedPayload = extractSubscriptionPayload(sub);
      if (renewedPayload) {
        payload = renewedPayload;
        await fsSavePushSubscription(user, role, payload);
        result = await dispatchWebPush([payload], {
          appName: cleanName,
          title: `${cleanName} Test Alert`,
          body: 'Background push re-synced. Set Chrome notification sound in Android Settings if quiet.',
          url: '/',
          tag: `swagat-test-${Date.now()}`,
        });
      }
    }

    if (result.ok) {
      return { ok: true, message: 'Test chime & background push sent!' };
    }
    return {
      ok: false,
      message: result.error || 'Chime played, but background push delivery failed.',
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Background push test failed.',
    };
  }
}

export interface WalkInPushResult {
  ok: boolean;
  sent: number;
  failed: number;
  targetCount: number;
  subCount: number;
  error?: string;
}

export async function notifyHostsForWalkIn(
  visitor: VisitorRecord,
  appName = 'Swagat'
): Promise<WalkInPushResult> {
  const cleanName = appName.trim() || 'Swagat';
  const targetUids = Array.from(
    new Set(
      [visitor.hostUid || '', ...(Array.isArray(visitor.hostUids) ? visitor.hostUids : [])]
        .map((u) => String(u || '').trim())
        .filter((u) => Boolean(u) && u !== 'undefined' && u !== 'null')
    )
  );
  if (targetUids.length === 0) {
    return {
      ok: false,
      sent: 0,
      failed: 0,
      targetCount: 0,
      subCount: 0,
      error: 'Host has not signed in to link their device yet.',
    };
  }
  const subs = await fsGetPushSubscriptionsForHostUids(targetUids);
  if (subs.length === 0) {
    return {
      ok: false,
      sent: 0,
      failed: 0,
      targetCount: targetUids.length,
      subCount: 0,
      error: 'Host has not enabled Lock-Screen Alerts on their phone yet.',
    };
  }
  const res = await dispatchWebPush(subs, {
    appName: cleanName,
    title: `Guest at Main Gate — ${visitor.visitorName}`,
    body: `${visitor.visitorType} for ${visitor.destination}. Tap to Approve or Deny.`,
    url: '/',
    tag: `walkin-${visitor.id}`,
  });
  return {
    ok: res.ok,
    sent: res.sent,
    failed: res.failed,
    targetCount: targetUids.length,
    subCount: subs.length,
    error: res.error,
  };
}

export async function notifyGuardsForDecision(
  visitor: VisitorRecord | undefined,
  status: VisitorStatus,
  appName = 'Swagat'
): Promise<void> {
  if (!visitor || (status !== 'APPROVED' && status !== 'DENIED')) return;
  const cleanName = appName.trim() || 'Swagat';
  const currentUid = auth.currentUser?.uid || '';
  let currentEndpoint = '';
  if (isWebPushSupported()) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      currentEndpoint = sub?.endpoint || '';
    } catch {
      currentEndpoint = '';
    }
  }
  const subs = await fsGetPushSubscriptionsForGuards({
    uid: currentUid,
    endpoint: currentEndpoint,
  });
  if (subs.length === 0) return;
  await dispatchWebPush(subs, {
    appName: cleanName,
    title:
      status === 'APPROVED'
        ? `Entry Approved — ${visitor.visitorName}`
        : `Entry Denied — ${visitor.visitorName}`,
    body: `${visitor.destination} ${
      status === 'APPROVED' ? 'approved gate entry.' : 'denied gate entry.'
    }`,
    url: '/',
    tag: `decision-${visitor.id}`,
  });
}
