/* Swagat Web Push & Notification Click Handler (imported by Workbox SW) */

self.addEventListener('push', (event) => {
  let payload = {
    appName: 'Swagat',
    title: 'Swagat Gate Alert',
    body: 'New activity at SPM NIWAS Main Gate.',
    url: '/',
    tag: 'swagat-gate-alert',
    requireInteraction: true,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        ...payload,
        ...(parsed && typeof parsed === 'object' ? parsed : {}),
      };
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {
        // fallback to default payload
      }
    }
  }

  const appName = String(payload.appName || 'Swagat').trim() || 'Swagat';
  const fallbackTag = 'swagat-gate-' + Date.now();
  const options = {
    body: String(payload.body || ''),
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: String(payload.tag || fallbackTag),
    renotify: true,
    requireInteraction: payload.requireInteraction !== false,
    vibrate: [300, 150, 300, 150, 450],
    silent: false,
    timestamp: typeof payload.timestamp === 'number' ? payload.timestamp : Date.now(),
    actions: [{ action: 'open', title: ('Open ' + appName).slice(0, 24) }],
    data: {
      url: String(payload.url || '/'),
    },
  };

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(String(payload.title || (appName + ' Gate Alert')), options);
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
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

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification && event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of clientList) {
        if ('focus' in client) {
          try {
            await client.focus();
            if ('navigate' in client && client.url) {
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

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
