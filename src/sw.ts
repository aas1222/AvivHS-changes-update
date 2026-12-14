import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';

interface PrecacheEntry {
  url: string;
  revision: string | null;
}

interface SWNotificationActionEvent extends Event {
  notification: Notification & { data?: { url?: string } };
  waitUntil(f: Promise<unknown>): void;
}

interface SWPushEvent extends Event {
  data: {
    text(): string;
    json(): unknown;
  } | null;
  waitUntil(f: Promise<unknown>): void;
}

interface SWGlobalScope {
  __WB_MANIFEST: Array<string | PrecacheEntry>;
  registration: ServiceWorkerRegistration;
  clients: {
    matchAll(options?: { type?: string; includeUncontrolled?: boolean }): Promise<
      Array<{ url: string; focus?: () => Promise<unknown> }>
    >;
    openWindow(url: string): Promise<unknown>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'push', listener: (event: SWPushEvent) => void): void;
  addEventListener(
    type: 'notificationclick',
    listener: (event: SWNotificationActionEvent) => void
  ): void;
  addEventListener(type: 'activate', listener: (event: { waitUntil(f: Promise<unknown>): void }) => void): void;
}

declare const self: SWGlobalScope;

// Precache app shell and assets
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Activate immediately on update
self.skipWaiting();

// Cache Google Fonts
registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com',
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
    ],
  })
);

registerRoute(
  ({ url }) => url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
    ],
  })
);

// Cache live Shahaf API responses offline
registerRoute(
  ({ url }) => /^\/api\/(classes|schedule)/.test(url.pathname),
  new NetworkFirst({
    cacheName: 'shahaf-api-cache',
    networkTimeoutSeconds: 6,
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 7 }),
    ],
  })
);

// Handle incoming Web Push notifications (iOS 16.4+ PWA, Android Chrome, Desktop)
self.addEventListener('push', (event) => {
  let title = 'AvivBell Schedule Update';
  let body = 'A lesson in your schedule has changed.';
  let url = '/';
  let tag = `avivbell-push-${Date.now()}`;

  if (event.data) {
    try {
      const payload = event.data.json() as {
        title?: string;
        body?: string;
        url?: string;
        tag?: string;
      };
      if (payload.title) title = payload.title;
      if (payload.body) body = payload.body;
      if (payload.url) url = payload.url;
      if (payload.tag) tag = payload.tag;
    } catch {
      const raw = event.data.text();
      if (raw) body = raw;
    }
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag,
      data: { url },
    })
  );
});

// Focus or open AvivBell when user taps the push notification
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client && typeof client.focus === 'function') {
            return client.focus();
          }
        }
        return self.clients.openWindow(targetUrl);
      })
  );
});
