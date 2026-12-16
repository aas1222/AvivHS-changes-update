import fs from 'fs';
import path from 'path';
import * as webPushNamespace from 'web-push';

const webPush =
  (webPushNamespace as unknown as { default?: typeof webPushNamespace }).default ??
  webPushNamespace;
import type {
  AutomationConfig,
  ScheduleResponse,
  StructuredChangeItem,
} from './src/types/schedule.ts';
import {
  buildChangeFingerprint,
  doesChangeAffectUser,
  doesScheduleContainDate,
  formatChangeKindLabel,
  getTargetDateInfo,
  isChangeOnDate,
} from './src/utils/matcher.ts';

export interface StoredPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  config: AutomationConfig;
  timeZone: string;
  seenFingerprints: string[];
  triggeredSlots: string[];
  lastCheckedAt: number;
  updatedAt: number;
}

interface PushStoreData {
  vapidPublicKey: string;
  vapidPrivateKey: string;
  subscribers: StoredPushSubscription[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_PATH = path.join(DATA_DIR, 'push-store.json');

let store: PushStoreData | null = null;
let vapidConfigured = false;

function isSafePushEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function loadOrInitStore(): PushStoreData {
  if (store) return store;

  let diskData: Partial<PushStoreData> = {};
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      diskData = JSON.parse(raw) as Partial<PushStoreData>;
    }
  } catch {
    diskData = {};
  }

  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();

  let vapidPublicKey = envPub || diskData.vapidPublicKey || '';
  let vapidPrivateKey = envPriv || diskData.vapidPrivateKey || '';

  if (!vapidPublicKey || !vapidPrivateKey) {
    const generated = webPush.generateVAPIDKeys();
    vapidPublicKey = generated.publicKey;
    vapidPrivateKey = generated.privateKey;
  }

  store = {
    vapidPublicKey,
    vapidPrivateKey,
    subscribers: Array.isArray(diskData.subscribers) ? diskData.subscribers : [],
  };

  persistStore();
  ensureVapidConfigured();
  return store;
}

function persistStore(): void {
  if (!store) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // Non-fatal on read-only filesystems
  }
}

function resolveVapidSubject(rawSubject?: string): string {
  const defaultSubject = 'mailto:alerts@avivbell.local';
  const cleaned = (rawSubject ?? '').trim().replace(/^["']|["']$/g, '').trim();
  if (!cleaned) return defaultSubject;

  const candidate =
    !cleaned.includes('://') && !cleaned.startsWith('mailto:') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)
      ? `mailto:${cleaned}`
      : cleaned;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'mailto:' || parsed.protocol === 'https:') {
      return candidate;
    }
  } catch {
    // Fall back to default if malformed
  }
  console.warn(`Invalid VAPID_SUBJECT "${cleaned}", falling back to ${defaultSubject}`);
  return defaultSubject;
}

function ensureVapidConfigured(): void {
  if (vapidConfigured || !store) return;
  const subject = resolveVapidSubject(process.env.VAPID_SUBJECT);
  webPush.setVapidDetails(subject, store.vapidPublicKey, store.vapidPrivateKey);
  vapidConfigured = true;
}

export function getVapidPublicKey(): string {
  const s = loadOrInitStore();
  return s.vapidPublicKey;
}

export function validateSubscriptionPayload(body: unknown): {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  config: AutomationConfig;
  timeZone: string;
  initialFingerprints: string[];
} | null {
  if (!body || typeof body !== 'object') return null;
  const obj = body as Record<string, unknown>;
  const sub = obj.subscription as Record<string, unknown> | undefined;
  const cfg = obj.config as Partial<AutomationConfig> | undefined;

  if (!sub || typeof sub !== 'object') return null;
  const endpoint = typeof sub.endpoint === 'string' ? sub.endpoint.trim() : '';
  if (!endpoint || endpoint.length > 2000 || !isSafePushEndpoint(endpoint)) {
    return null;
  }

  const keys = sub.keys as Record<string, unknown> | undefined;
  const p256dh = typeof keys?.p256dh === 'string' ? keys.p256dh.trim() : '';
  const auth = typeof keys?.auth === 'string' ? keys.auth.trim() : '';
  if (!p256dh || !auth || p256dh.length > 512 || auth.length > 512) {
    return null;
  }

  const selectedClassIds = Array.isArray(cfg?.selectedClassIds)
    ? cfg.selectedClassIds
        .filter((id): id is string => typeof id === 'string' && /^\d{1,5}$/.test(id))
        .slice(0, 8)
    : ['5'];

  const selectedTrackKeys = Array.isArray(cfg?.selectedTrackKeys)
    ? cfg.selectedTrackKeys
        .filter((k): k is string => typeof k === 'string' && k.length <= 200)
        .slice(0, 100)
    : [];

  const scheduledTimes = Array.isArray(cfg?.scheduledTimes)
    ? cfg.scheduledTimes
        .filter((t): t is string => typeof t === 'string' && /^\d{2}:\d{2}$/.test(t))
        .slice(0, 12)
    : ['08:00', '22:00'];

  const activeDays = Array.isArray(cfg?.activeDays)
    ? cfg.activeDays
        .filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6)
        .slice(0, 7)
    : [0, 1, 2, 3, 4, 5];

  const scheduleMode =
    cfg?.scheduleMode === 'interval' || cfg?.scheduleMode === 'both'
      ? cfg.scheduleMode
      : 'scheduled';

  const intervalMinutes =
    typeof cfg?.intervalMinutes === 'number'
      ? Math.max(1, Math.min(240, Math.round(cfg.intervalMinutes)))
      : 15;

  const notifyFollowingDay = cfg?.notifyFollowingDay !== false;
  const followingDayTime =
    typeof cfg?.followingDayTime === 'string' && /^\d{2}:\d{2}$/.test(cfg.followingDayTime)
      ? cfg.followingDayTime
      : '20:00';

  const cleanConfig: AutomationConfig = {
    enabled: Boolean(cfg?.enabled),
    scheduleMode,
    scheduledTimes,
    notifyFollowingDay,
    followingDayTime,
    activeDays,
    catchUpOnResume: cfg?.catchUpOnResume !== false,
    intervalMinutes,
    notifyBrowser: cfg?.notifyBrowser !== false,
    notifySound: cfg?.notifySound !== false,
    watchAllInSelectedClasses: Boolean(cfg?.watchAllInSelectedClasses),
    selectedClassIds,
    selectedTrackKeys,
  };

  let timeZone =
    typeof obj.timeZone === 'string' && obj.timeZone.length <= 64
      ? obj.timeZone
      : 'Asia/Jerusalem';
  try {
    Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
  } catch {
    timeZone = 'Asia/Jerusalem';
  }

  const initialFingerprints = Array.isArray(obj.initialFingerprints)
    ? obj.initialFingerprints
        .filter((f): f is string => typeof f === 'string' && f.length <= 300)
        .slice(-400)
    : [];

  return {
    endpoint,
    keys: { p256dh, auth },
    config: cleanConfig,
    timeZone,
    initialFingerprints,
  };
}

export function upsertSubscriber(input: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  config: AutomationConfig;
  timeZone: string;
  initialFingerprints: string[];
}): StoredPushSubscription {
  const s = loadOrInitStore();
  const idx = s.subscribers.findIndex((item) => item.endpoint === input.endpoint);
  const now = Date.now();

  if (idx >= 0) {
    const existing = s.subscribers[idx];
    const mergedFps = Array.from(
      new Set([...existing.seenFingerprints, ...input.initialFingerprints])
    ).slice(-400);
    const updated: StoredPushSubscription = {
      ...existing,
      keys: input.keys,
      config: input.config,
      timeZone: input.timeZone,
      seenFingerprints: mergedFps,
      updatedAt: now,
    };
    s.subscribers[idx] = updated;
    persistStore();
    return updated;
  }

  const created: StoredPushSubscription = {
    endpoint: input.endpoint,
    keys: input.keys,
    config: input.config,
    timeZone: input.timeZone,
    seenFingerprints: input.initialFingerprints,
    triggeredSlots: [],
    lastCheckedAt: now,
    updatedAt: now,
  };
  s.subscribers.push(created);
  // Cap total stored subscriptions to prevent unbounded disk growth
  if (s.subscribers.length > 500) {
    s.subscribers = s.subscribers.slice(-500);
  }
  persistStore();
  return created;
}

export function removeSubscriber(endpoint: string): boolean {
  const s = loadOrInitStore();
  const before = s.subscribers.length;
  s.subscribers = s.subscribers.filter((item) => item.endpoint !== endpoint);
  if (s.subscribers.length !== before) {
    persistStore();
    return true;
  }
  return false;
}

export async function sendPushNotification(
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: { title: string; body: string; url?: string; tag?: string }
): Promise<{ ok: boolean; gone?: boolean; error?: string }> {
  loadOrInitStore();
  ensureVapidConfigured();
  try {
    await webPush.sendNotification(
      subscription,
      JSON.stringify({
        title: payload.title,
        body: payload.body,
        url: payload.url ?? '/',
        tag: payload.tag ?? `avivbell-${Date.now()}`,
      })
    );
    return { ok: true };
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: number }).statusCode)
        : 0;
    if (statusCode === 404 || statusCode === 410) {
      removeSubscriber(subscription.endpoint);
      return { ok: false, gone: true, error: 'Push subscription expired' };
    }
    const message = err instanceof Error ? err.message : 'Push delivery failed';
    return { ok: false, error: message };
  }
}

function getLocalClockInZone(now: Date, timeZone: string): {
  hhmm: string;
  dayOfWeek: number;
  dateKey: string;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const map = new Map(parts.map((p) => [p.type, p.value]));
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const hour = (map.get('hour') ?? '00').replace('24', '00');
  const minute = map.get('minute') ?? '00';
  const y = map.get('year') ?? '2026';
  const m = map.get('month') ?? '01';
  const d = map.get('day') ?? '01';
  const wd = weekdayMap[map.get('weekday') ?? 'Sun'] ?? 0;

  return {
    hhmm: `${hour}:${minute}`,
    dayOfWeek: wd,
    dateKey: `${y}-${m}-${d}@${hour}:${minute}`,
  };
}

export async function runServerPushTick(
  fetchScheduleForClasses: (classIds: string[], weekOffset?: number) => Promise<ScheduleResponse>
): Promise<void> {
  const s = loadOrInitStore();
  if (s.subscribers.length === 0) return;

  const now = new Date();
  const nowMs = now.getTime();
  const dueTasks: Array<{
    sub: StoredPushSubscription;
    runRegularCheck: boolean;
    runFollowingDayCheck: boolean;
    tomorrowInfo: ReturnType<typeof getTargetDateInfo>;
  }> = [];

  for (const sub of s.subscribers) {
    if (!sub.config.enabled || sub.config.selectedClassIds.length === 0) {
      continue;
    }

    let runRegularCheck = false;
    let runFollowingDayCheck = false;
    const { hhmm, dayOfWeek, dateKey } = getLocalClockInZone(now, sub.timeZone);
    const tomorrowInfo = getTargetDateInfo(now, 1, sub.timeZone);

    if (
      (sub.config.scheduleMode === 'scheduled' ||
        sub.config.scheduleMode === 'both') &&
      sub.config.activeDays.includes(dayOfWeek) &&
      sub.config.scheduledTimes.includes(hhmm) &&
      !sub.triggeredSlots.includes(dateKey)
    ) {
      sub.triggeredSlots = [...sub.triggeredSlots.slice(-60), dateKey];
      runRegularCheck = true;
    }

    if (
      sub.config.scheduleMode === 'interval' ||
      sub.config.scheduleMode === 'both'
    ) {
      const intervalMs = Math.max(1, sub.config.intervalMinutes) * 60 * 1000;
      if (nowMs - sub.lastCheckedAt >= intervalMs) {
        runRegularCheck = true;
      }
    }

    const followingDayTime = sub.config.followingDayTime || '20:00';
    const tomorrowSlotKey = `tomorrow::${dateKey}`;
    if (
      sub.config.notifyFollowingDay !== false &&
      sub.config.activeDays.includes(tomorrowInfo.dayOfWeek) &&
      followingDayTime === hhmm &&
      !sub.triggeredSlots.includes(tomorrowSlotKey)
    ) {
      sub.triggeredSlots = [...sub.triggeredSlots.slice(-60), tomorrowSlotKey];
      runFollowingDayCheck = true;
    }

    if (runRegularCheck || runFollowingDayCheck) {
      dueTasks.push({ sub, runRegularCheck, runFollowingDayCheck, tomorrowInfo });
    }
  }

  if (dueTasks.length === 0) return;

  const scheduleCache = new Map<string, ScheduleResponse>();
  let storeChanged = false;

  const getCachedWeek = async (
    classIds: string[],
    weekOffset: number
  ): Promise<ScheduleResponse> => {
    const cacheKey = `${[...classIds].sort().join(',')}::w${weekOffset}`;
    const existing = scheduleCache.get(cacheKey);
    if (existing) return existing;
    const fetched = await fetchScheduleForClasses(classIds, weekOffset);
    scheduleCache.set(cacheKey, fetched);
    return fetched;
  };

  for (const task of dueTasks) {
    const { sub, runRegularCheck, runFollowingDayCheck, tomorrowInfo } = task;
    try {
      const week0 = await getCachedWeek(sub.config.selectedClassIds, 0);
      const schedules: ScheduleResponse[] = [week0];

      // If tomorrow falls outside week 0 (e.g., Saturday evening checking Sunday), also fetch week 1
      if (!doesScheduleContainDate(week0, tomorrowInfo.day, tomorrowInfo.month)) {
        try {
          const week1 = await getCachedWeek(sub.config.selectedClassIds, 1);
          schedules.push(week1);
        } catch {
          // Proceed with week0 if week1 fails
        }
      }

      const combinedTracksMap = new Map(
        schedules.flatMap((sc) => sc.uniqueLessons.map((t) => [t.key, t] as const))
      );
      const combinedTracks = Array.from(combinedTracksMap.values());

      const combinedChangesMap = new Map<string, StructuredChangeItem>();
      for (const sc of schedules) {
        for (const ch of sc.allChanges) {
          const fp = buildChangeFingerprint(ch);
          if (!combinedChangesMap.has(fp)) {
            combinedChangesMap.set(fp, ch);
          }
        }
      }
      const allChanges = Array.from(combinedChangesMap.values());

      sub.lastCheckedAt = nowMs;
      storeChanged = true;

      const matchingChanges: StructuredChangeItem[] = allChanges.filter((ch) =>
        doesChangeAffectUser(ch, combinedTracks, sub.config)
      );

      const seenSet = new Set(sub.seenFingerprints);
      const isBaseline = seenSet.size === 0;
      const newChanges: StructuredChangeItem[] = [];

      for (const ch of matchingChanges) {
        const fp = buildChangeFingerprint(ch);
        if (!seenSet.has(fp)) {
          seenSet.add(fp);
          if (!isBaseline) {
            newChanges.push(ch);
          }
        }
      }

      sub.seenFingerprints = Array.from(seenSet).slice(-400);

      const tomorrowChanges = runFollowingDayCheck
        ? matchingChanges.filter((ch) =>
            isChangeOnDate(ch, tomorrowInfo.day, tomorrowInfo.month)
          )
        : [];

      if (runFollowingDayCheck && tomorrowChanges.length > 0) {
        const first = tomorrowChanges[0];
        const meta = formatChangeKindLabel(first.kind);
        const title =
          tomorrowChanges.length === 1
            ? `Tomorrow · ${meta.label} (${first.className})`
            : `Tomorrow: ${tomorrowChanges.length} Changes (${first.className})`;
        const body =
          tomorrowChanges.length === 1
            ? `${first.text} (${first.date} · ${first.hour})`
            : `${first.text} and ${tomorrowChanges.length - 1} more for tomorrow`;

        await sendPushNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          { title, body, url: '/' }
        );
      } else if (runRegularCheck && newChanges.length > 0) {
        const first = newChanges[0];
        const meta = formatChangeKindLabel(first.kind);
        const title =
          newChanges.length === 1
            ? `${meta.label} · ${first.className}`
            : `${newChanges.length} Schedule Updates (${first.className})`;
        const body =
          newChanges.length === 1
            ? `${first.text} (${first.date} · ${first.hour})`
            : `${first.text} and ${newChanges.length - 1} more change(s)`;

        await sendPushNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          { title, body, url: '/' }
        );
      }
    } catch {
      // Skip failing fetch on this tick; retry on next tick
    }
  }

  if (storeChanged) {
    persistStore();
  }
}

export async function testSubscriberWatcher(
  endpoint: string,
  fetchScheduleForClasses: (classIds: string[]) => Promise<ScheduleResponse>,
  delayMs = 5000
): Promise<{
  ok: boolean;
  status: number;
  delaySeconds?: number;
  className?: string;
  matchedSubject?: string;
  scheduledTimes?: string[];
  error?: string;
}> {
  const s = loadOrInitStore();
  const sub = s.subscribers.find((item) => item.endpoint === endpoint);
  if (!sub) {
    return {
      ok: false,
      status: 404,
      error: 'Device is not registered on the server yet. Tap Enable Push again.',
    };
  }

  if (!sub.config.enabled) {
    return {
      ok: false,
      status: 400,
      error: 'Automation is paused. Tap Start Automation so the background server watches your schedule.',
    };
  }

  if (sub.config.selectedClassIds.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'Select at least one class before testing the background watcher.',
    };
  }

  let schedule: ScheduleResponse;
  try {
    schedule = await fetchScheduleForClasses(sub.config.selectedClassIds);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch Shahaf schedule';
    return { ok: false, status: 502, error: message };
  }

  const targetClass = schedule.classesData[0];
  const classId = targetClass?.classId ?? sub.config.selectedClassIds[0];
  const className = targetClass?.className ?? `כיתה ${classId}`;

  const matchedTrack =
    schedule.uniqueLessons.find((t) => sub.config.selectedTrackKeys.includes(t.key)) ??
    schedule.uniqueLessons.find((t) => t.classId === classId);

  if (!sub.config.watchAllInSelectedClasses && !matchedTrack) {
    return {
      ok: false,
      status: 400,
      error: 'No watched lessons selected. Pick at least one lesson or enable Watch All.',
    };
  }

  const subject = matchedTrack?.subject ?? 'שיעור לדוגמה';
  const teacher = matchedTrack?.teacher ?? '';
  const syntheticChange: StructuredChangeItem = {
    id: `watcher-test-${Date.now()}`,
    classId,
    className,
    date: 'בדיקת שרת',
    hour: 'שיעור 2',
    text: `[Server Test] ביטול ${subject}${teacher ? `, ${teacher}` : ''}`,
    kind: 'cancel',
  };

  const didMatch = doesChangeAffectUser(syntheticChange, schedule.uniqueLessons, sub.config);
  if (!didMatch) {
    return {
      ok: false,
      status: 400,
      error: 'Server watcher could not match your selected lessons. Check your selected tracks in My Classes.',
    };
  }

  const safeDelayMs = Math.max(0, Math.min(10000, Math.round(delayMs)));
  const meta = formatChangeKindLabel(syntheticChange.kind);
  const title = `${meta.label} · ${className}`;
  const body = `${syntheticChange.text} (${syntheticChange.hour})`;

  setTimeout(() => {
    void sendPushNotification(
      { endpoint: sub.endpoint, keys: sub.keys },
      { title, body, url: '/' }
    );
  }, safeDelayMs);

  return {
    ok: true,
    status: 200,
    delaySeconds: Math.round(safeDelayMs / 1000),
    className,
    matchedSubject: subject,
    scheduledTimes: sub.config.scheduledTimes,
  };
}

