import type { AutomationConfig } from '../types/schedule';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

async function fetchVapidKey(): Promise<string> {
  const res = await fetch('/api/push/vapid-public-key');
  if (!res.ok) throw new Error('Failed to retrieve VAPID public key');
  const data = (await res.json()) as { publicKey?: string };
  if (!data.publicKey) throw new Error('Empty VAPID public key');
  return data.publicKey;
}

export async function subscribeDeviceToPush(
  config: AutomationConfig,
  seenFingerprints: string[]
): Promise<{ ok: boolean; permission: NotificationPermission | 'unsupported'; error?: string }> {
  if (!isPushSupported()) {
    return {
      ok: false,
      permission: 'unsupported',
      error: 'On iPhone/iPad, install AvivBell to your Home Screen first to enable Push Notifications.',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      error: 'Notification permission was denied.',
    };
  }

  try {
    const publicKey = await fetchVapidKey();
    const applicationServerKey = urlBase64ToUint8Array(publicKey);
    const reg = await navigator.serviceWorker.ready;

    let sub = await reg.pushManager.getSubscription();
    if (sub) {
      // Verify whether the existing subscription's server key still matches
      const existingKey = sub.options?.applicationServerKey;
      if (existingKey) {
        const existingBytes = new Uint8Array(existingKey);
        const mismatch =
          existingBytes.length !== applicationServerKey.length ||
          existingBytes.some((b, i) => b !== applicationServerKey[i]);
        if (mismatch) {
          await sub.unsubscribe();
          sub = null;
        }
      }
    }

    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    }

    const timeZone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jerusalem';

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        config,
        timeZone,
        initialFingerprints: seenFingerprints,
      }),
    });

    if (!res.ok) {
      throw new Error('Failed to register push subscription on server');
    }

    return { ok: true, permission: 'granted' };
  } catch (err) {
    return {
      ok: false,
      permission,
      error: err instanceof Error ? err.message : 'Could not enable push notifications',
    };
  }
}

export async function syncPushSubscription(
  config: AutomationConfig,
  seenFingerprints: string[]
): Promise<boolean> {
  const sub = await getExistingPushSubscription();
  if (!sub) return false;

  try {
    const timeZone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jerusalem';
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        config,
        timeZone,
        initialFingerprints: seenFingerprints,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function unsubscribeDeviceFromPush(): Promise<void> {
  const sub = await getExistingPushSubscription();
  if (!sub) return;
  try {
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
  } catch {
    // Ignore network errors on unsubscribe
  }
  await sub.unsubscribe().catch(() => {});
}

export async function sendServerTestPush(
  title: string,
  body: string
): Promise<{ ok: boolean; error?: string }> {
  const sub = await getExistingPushSubscription();
  if (!sub) {
    return { ok: false, error: 'Device is not subscribed to push notifications yet.' };
  }

  try {
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        title,
        body,
      }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: data.error || 'Push server rejected test notification' };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error sending test push',
    };
  }
}

export async function testServerBackgroundWatcher(
  delaySeconds = 5
): Promise<{
  ok: boolean;
  delaySeconds?: number;
  className?: string;
  matchedSubject?: string;
  error?: string;
}> {
  const sub = await getExistingPushSubscription();
  if (!sub) {
    return { ok: false, error: 'Device is not subscribed to push notifications yet.' };
  }

  try {
    const res = await fetch('/api/push/test-watcher', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: sub.endpoint,
        delaySeconds,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      delaySeconds?: number;
      className?: string;
      matchedSubject?: string;
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        error: data.error || 'Server background watcher check failed',
      };
    }
    return {
      ok: true,
      delaySeconds: data.delaySeconds ?? delaySeconds,
      className: data.className,
      matchedSubject: data.matchedSubject,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error testing server watcher',
    };
  }
}

