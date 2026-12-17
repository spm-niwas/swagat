import { clientsClaim } from 'workbox-core';
import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

interface SwNotificationAction {
  action: string;
  title: string;
}

interface SwNotificationOptions {
  body?: string;
  icon?: string;
  badge?: string;
  tag?: string;
  renotify?: boolean;
  requireInteraction?: boolean;
  vibrate?: number[];
  silent?: boolean;
  timestamp?: number;
  actions?: SwNotificationAction[];
  data?: Record<string, unknown>;
}

interface SwWindowClient {
  url: string;
  focus?: () => Promise<SwWindowClient>;
  navigate?: (url: string) => Promise<SwWindowClient | null>;
  postMessage: (message: unknown) => void;
}

interface SwPushEvent extends Event {
  data?: {
    json: () => unknown;
    text: () => string;
  } | null;
  waitUntil: (f: Promise<unknown>) => void;
}

interface SwNotificationClickEvent extends Event {
  notification: {
    close: () => void;
    data?: { url?: string };
  };
  waitUntil: (f: Promise<unknown>) => void;
}

interface SwGlobalScope {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
  skipWaiting: () => Promise<void>;
  registration: {
    showNotification: (title: string, options?: SwNotificationOptions) => Promise<void>;
  };
  clients: {
    matchAll: (options?: { type?: 'window' | 'worker' | 'sharedworker' | 'all'; includeUncontrolled?: boolean }) => Promise<SwWindowClient[]>;
    openWindow?: (url: string) => Promise<SwWindowClient | null>;
  };
  addEventListener: {
    (type: 'push', listener: (event: SwPushEvent) => void): void;
    (type: 'notificationclick', listener: (event: SwNotificationClickEvent) => void): void;
    (type: 'install', listener: () => void): void;
  };
}

const sw = self as unknown as SwGlobalScope;

// CRITICAL: Register push & notificationclick synchronously on initial worker evaluation
// so cold-started Service Workers (app closed & screen off) never miss incoming Web Push events.
sw.addEventListener('push', (event: SwPushEvent) => {
  const payload: {
    appName?: string;
    title: string;
    body: string;
    url: string;
    tag: string;
    requireInteraction: boolean;
    timestamp?: number;
  } = {
    appName: 'Swagat',
    title: 'Swagat Gate Alert',
    body: 'New activity at SPM NIWAS Main Gate.',
    url: '/',
    tag: `swagat-gate-${Date.now()}`,
    requireInteraction: true,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        Object.assign(payload, parsed);
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {
        // use default payload
      }
    }
  }

  const appName = String(payload.appName || 'Swagat').trim() || 'Swagat';
  const title = String(payload.title || `${appName} Gate Alert`);
  const options: SwNotificationOptions = {
    body: String(payload.body || 'New activity at SPM NIWAS Main Gate.'),
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: String(payload.tag || `swagat-gate-${Date.now()}`),
    renotify: true,
    requireInteraction: payload.requireInteraction !== false,
    vibrate: [400, 150, 400, 150, 600],
    silent: false,
    timestamp: typeof payload.timestamp === 'number' ? payload.timestamp : Date.now(),
    actions: [{ action: 'open', title: `Open ${appName}`.slice(0, 24) }],
    data: {
      url: String(payload.url || '/'),
    },
  };

  event.waitUntil(
    (async () => {
      try {
        await sw.registration.showNotification(title, options);
      } catch {
        await sw.registration.showNotification(title, {
          body: options.body,
          icon: '/pwa-192x192.png',
          tag: options.tag,
          renotify: true,
          vibrate: [400, 150, 400],
          silent: false,
          data: options.data,
        });
      }

      const clientList = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      for (const client of clientList) {
        try {
          client.postMessage({ type: 'SWAGAT_PUSH_RECEIVED', payload });
        } catch {
          // ignore client messaging errors
        }
      }
    })()
  );
});

sw.addEventListener('notificationclick', (event: SwNotificationClickEvent) => {
  event.notification.close();
  const targetUrl =
    (event.notification && event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    (async () => {
      const clientList = await sw.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of clientList) {
        if (client.focus) {
          try {
            await client.focus();
            if (client.navigate && client.url) {
              const current = new URL(client.url);
              if (current.pathname !== targetUrl && targetUrl.startsWith('/')) {
                await client.navigate(targetUrl).catch(() => {});
              }
            }
            return;
          } catch {
            // continue to openWindow fallback
          }
        }
      }

      if (sw.clients.openWindow) {
        await sw.clients.openWindow(targetUrl);
      }
    })()
  );
});

sw.addEventListener('install', () => {
  void sw.skipWaiting();
});

clientsClaim();
cleanupOutdatedCaches();

const wbManifest = (self as unknown as SwGlobalScope).__WB_MANIFEST || [];
precacheAndRoute(wbManifest);

const hasIndexHtml = wbManifest.some((entry) => {
  const url = typeof entry === 'string' ? entry : entry.url;
  return url === '/index.html' || url === 'index.html';
});

if (hasIndexHtml) {
  registerRoute(
    new NavigationRoute(createHandlerBoundToURL('/index.html'), {
      denylist: [/^\/api\//],
    })
  );
}

registerRoute(
  /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\/.*/i,
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 16,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
      new CacheableResponsePlugin({
        statuses: [0, 200],
      }),
    ],
  })
);
