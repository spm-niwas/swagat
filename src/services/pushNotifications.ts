import type { User } from 'firebase/auth';
import { auth } from '../firebase';
import type { RoleType, VisitorRecord, VisitorStatus } from '../types/swagat';
import {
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
      message:
        'In-app Gate Bell active. Add VAPID keys in Secrets/Vercel to wake phones when locked.',
    };
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }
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
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
      });
    }
    const payload = extractSubscriptionPayload(sub);
    if (!payload) return 'idle';
    await fsSavePushSubscription(user, role, payload);
    return 'active';
  } catch {
    return 'idle';
  }
}

async function dispatchWebPush(
  subscriptions: PushSubscriptionPayload[],
  notification: { title: string; body: string; url?: string; tag?: string }
): Promise<void> {
  if (subscriptions.length === 0) return;
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  const cfg = await fetchPushConfig();
  if (!cfg.configured) return;

  try {
    const token = await currentUser.getIdToken();
    await fetch('/api/push/send', {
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
  } catch {
    // non-blocking notification dispatch
  }
}

export async function notifyHostsForWalkIn(visitor: VisitorRecord): Promise<void> {
  const targetUids = Array.from(
    new Set(
      [visitor.hostUid || '', ...(Array.isArray(visitor.hostUids) ? visitor.hostUids : [])]
        .map((u) => String(u || '').trim())
        .filter(Boolean)
    )
  );
  if (targetUids.length === 0) return;
  const subs = await fsGetPushSubscriptionsForHostUids(targetUids);
  if (subs.length === 0) return;
  await dispatchWebPush(subs, {
    title: `Guest at Main Gate — ${visitor.visitorName}`,
    body: `${visitor.visitorType} for ${visitor.destination}. Tap to Approve or Deny.`,
    url: '/',
    tag: `walkin-${visitor.id}`,
  });
}

export async function notifyGuardsForDecision(
  visitor: VisitorRecord | undefined,
  status: VisitorStatus
): Promise<void> {
  if (!visitor || (status !== 'APPROVED' && status !== 'DENIED')) return;
  const subs = await fsGetPushSubscriptionsForGuards();
  if (subs.length === 0) return;
  await dispatchWebPush(subs, {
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
