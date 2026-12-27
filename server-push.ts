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
import {
  buildLessonReminderMessage,
  buildTomorrowMessage,
  clampLessonReminderMinutes,
  getDueLessonReminders,
  getLessonStartMinutes,
  isInReminderWindow,
  lessonCheckKey,
  lessonReminderKey,
  parseTimeToMinutes,
  resolveFollowingDayTimes,
  withoutLessonChecks,
} from './src/utils/reminders.ts';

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
    // Fill in reminder settings missing from subscriptions saved by older versions
    subscribers: (Array.isArray(diskData.subscribers) ? diskData.subscribers : []).map(
      (sub) => ({ ...sub, config: { ...sub.config, ...parseReminderSettings(sub.config) } })
    ),
  };

  persistStore();
  ensureVapidConfigured();
  return store;
}

function parseReminderSettings(
  cfg: Partial<AutomationConfig> | undefined
): Pick<
  AutomationConfig,
  'notifyFollowingDay' | 'followingDayTimes' | 'notifyBeforeLesson' | 'beforeLessonMinutes'
> {
  return {
    notifyFollowingDay: cfg?.notifyFollowingDay !== false,
    followingDayTimes: resolveFollowingDayTimes(cfg),
    notifyBeforeLesson: cfg?.notifyBeforeLesson !== false,
    beforeLessonMinutes: clampLessonReminderMinutes(cfg?.beforeLessonMinutes),
  };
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

  const cleanConfig: AutomationConfig = {
    enabled: Boolean(cfg?.enabled),
    scheduleMode,
    scheduledTimes,
    ...parseReminderSettings(cfg),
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
    if (JSON.stringify(existing.config) !== JSON.stringify(input.config)) {
      existing.triggeredSlots = withoutLessonChecks(existing.triggeredSlots);
    }
    // Update in place: a running tick may be holding this object, and would
    // otherwise record the reminders it sent on a stale copy.
    Object.assign(existing, {
      keys: input.keys,
      config: input.config,
      timeZone: input.timeZone,
      seenFingerprints: mergedFps,
      updatedAt: now,
    });
    persistStore();
    return existing;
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

/** Minutes since midnight in the subscriber's time zone. */
function getMinutesInZone(now: Date, timeZone: string): number {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return parseTimeToMinutes(time) ?? 0;
}

// Slots stay due for a few minutes so a delayed tick or a failed Shahaf request is retried
const SLOT_GRACE_MINUTES = 10;

function findDueSlotKeys(
  times: string[],
  nowMinutes: number,
  sentSlots: string[],
  keyFor: (hhmm: string) => string
): string[] {
  return times
    .filter((hhmm) => {
      const late = nowMinutes - (parseTimeToMinutes(hhmm) ?? Infinity);
      return late >= 0 && late < SLOT_GRACE_MINUTES;
    })
    .map(keyFor)
    .filter((key) => !sentSlots.includes(key));
}

// Lesson start times per class selection, learned from the last fetched timetable
const lessonStartsByClasses = new Map<string, number[]>();

const classesKey = (classIds: string[]) => [...classIds].sort().join(',');

type FetchSchedule = (classIds: string[], weekOffset?: number) => Promise<ScheduleResponse>;

let tickRunning = false;

export async function runServerPushTick(
  fetchScheduleForClasses: FetchSchedule,
  now = new Date()
): Promise<void> {
  // A slow Shahaf response must not let two ticks send the same reminder
  if (tickRunning) return;
  tickRunning = true;
  try {
    await runTick(fetchScheduleForClasses, now);
  } finally {
    tickRunning = false;
  }
}

async function runTick(fetchScheduleForClasses: FetchSchedule, now: Date): Promise<void> {
  const s = loadOrInitStore();
  const nowMs = now.getTime();
  const scheduleCache = new Map<string, Promise<ScheduleResponse>>();
  let storeChanged = false;

  const getCachedWeek = (
    classIds: string[],
    weekOffset: number
  ): Promise<ScheduleResponse> => {
    const cacheKey = `${classesKey(classIds)}::w${weekOffset}`;
    let pending = scheduleCache.get(cacheKey);
    if (!pending) {
      pending = fetchScheduleForClasses(classIds, weekOffset);
      scheduleCache.set(cacheKey, pending);
    }
    return pending;
  };

  for (const sub of [...s.subscribers]) {
    const { config } = sub;
    if (!config.enabled || config.selectedClassIds.length === 0) continue;

    const nowMinutes = getMinutesInZone(now, sub.timeZone);
    const todayInfo = getTargetDateInfo(now, 0, sub.timeZone);
    const tomorrowInfo = getTargetDateInfo(now, 1, sub.timeZone);

    const regularSlots =
      config.scheduleMode !== 'interval' && config.activeDays.includes(todayInfo.dayOfWeek)
        ? findDueSlotKeys(
            config.scheduledTimes,
            nowMinutes,
            sub.triggeredSlots,
            (hhmm) => `${todayInfo.dateStamp}@${hhmm}`
          )
        : [];
    const intervalDue =
      config.scheduleMode !== 'scheduled' &&
      nowMs - sub.lastCheckedAt >= Math.max(1, config.intervalMinutes) * 60 * 1000;
    const runRegularCheck = regularSlots.length > 0 || intervalDue;

    const tomorrowSlots =
      config.notifyFollowingDay && config.activeDays.includes(tomorrowInfo.dayOfWeek)
        ? findDueSlotKeys(
            config.followingDayTimes,
            nowMinutes,
            sub.triggeredSlots,
            (hhmm) => `tomorrow::${todayInfo.dateStamp}@${hhmm}`
          )
        : [];

    // Re-read the timetable once per lesson hour, when its reminder time arrives,
    // so reminders are based on up-to-date cancellations.
    const watchLessons =
      config.notifyBeforeLesson && config.activeDays.includes(todayInfo.dayOfWeek);
    const openLessonChecks = (starts: number[]): string[] =>
      starts
        .filter((start) => isInReminderWindow(start, nowMinutes, config.beforeLessonMinutes))
        .map((start) => lessonCheckKey(todayInfo.dateStamp, start))
        .filter((key) => !sub.triggeredSlots.includes(key));
    const knownStarts = lessonStartsByClasses.get(classesKey(config.selectedClassIds));
    const lessonCheckDue =
      watchLessons && (!knownStarts || openLessonChecks(knownStarts).length > 0);

    if (!runRegularCheck && tomorrowSlots.length === 0 && !lessonCheckDue) continue;

    try {
      const week0 = await getCachedWeek(config.selectedClassIds, 0);
      const lessonStarts = getLessonStartMinutes(week0);
      lessonStartsByClasses.set(classesKey(config.selectedClassIds), lessonStarts);
      const schedules: ScheduleResponse[] = [week0];

      // If tomorrow falls outside week 0 (e.g., Saturday evening checking Sunday), also fetch week 1
      if (
        (runRegularCheck || tomorrowSlots.length > 0) &&
        !doesScheduleContainDate(week0, tomorrowInfo.day, tomorrowInfo.month)
      ) {
        try {
          schedules.push(await getCachedWeek(config.selectedClassIds, 1));
        } catch (err) {
          // The next-day reminder needs week 1, so retry it on the next tick
          if (tomorrowSlots.length > 0) throw err;
        }
      }

      const combinedTracks = Array.from(
        new Map(
          schedules.flatMap((sc) => sc.uniqueLessons.map((t) => [t.key, t] as const))
        ).values()
      );
      const allChanges = Array.from(
        new Map(
          schedules.flatMap((sc) =>
            sc.allChanges.map((ch) => [buildChangeFingerprint(ch), ch] as const)
          )
        ).values()
      );
      const matchingChanges = allChanges.filter((ch) =>
        doesChangeAffectUser(ch, combinedTracks, config)
      );

      storeChanged = true;
      const markSent = (keys: string[]) => {
        sub.triggeredSlots = [...sub.triggeredSlots, ...keys].slice(-200);
      };
      const deliver = async (message: { title: string; body: string; tag?: string }) => {
        const result = await sendPushNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          { ...message, url: '/' }
        );
        if (!result.ok) console.warn(`Push delivery failed: ${result.error}`);
        return result.ok || Boolean(result.gone);
      };
      // Changes the user was just reminded about need no separate "new change" alert
      const reminded = new Set<string>();

      if (watchLessons) {
        const dueLessons = getDueLessonReminders(
          week0,
          config,
          todayInfo,
          nowMinutes,
          new Set(sub.triggeredSlots)
        );
        let allDelivered = true;
        for (const slot of dueLessons) {
          if (await deliver(buildLessonReminderMessage(slot, todayInfo.dateStamp))) {
            markSent([lessonReminderKey(todayInfo.dateStamp, slot.startTime)]);
            slot.changes.forEach((ch) => reminded.add(buildChangeFingerprint(ch)));
          } else {
            allDelivered = false;
          }
        }
        if (allDelivered) markSent(openLessonChecks(lessonStarts));
      }

      if (tomorrowSlots.length > 0) {
        const tomorrowChanges = matchingChanges.filter((ch) =>
          isChangeOnDate(ch, tomorrowInfo.day, tomorrowInfo.month)
        );
        if (
          tomorrowChanges.length === 0 ||
          (await deliver(buildTomorrowMessage(tomorrowChanges, tomorrowInfo.dateStamp)))
        ) {
          markSent(tomorrowSlots);
          tomorrowChanges.forEach((ch) => reminded.add(buildChangeFingerprint(ch)));
        }
      }

      // Only regular checks announce new changes, so only they may mark the rest as seen.
      // Otherwise a reminder check would silently swallow changes for later days.
      const seenSet = new Set(sub.seenFingerprints);
      const isBaseline = seenSet.size === 0;
      reminded.forEach((fp) => seenSet.add(fp));

      if (runRegularCheck) {
        const newChanges = matchingChanges.filter(
          (ch) => !seenSet.has(buildChangeFingerprint(ch))
        );
        let announced = true;
        if (!isBaseline && newChanges.length > 0) {
          const first = newChanges[0];
          const meta = formatChangeKindLabel(first.kind);
          announced = await deliver(
            newChanges.length === 1
              ? {
                  title: `${meta.label} · ${first.className}`,
                  body: `${first.text} (${first.date} · ${first.hour})`,
                }
              : {
                  title: `${newChanges.length} Schedule Updates (${first.className})`,
                  body: `${first.text} and ${newChanges.length - 1} more change(s)`,
                }
          );
        }
        if (announced) {
          newChanges.forEach((ch) => seenSet.add(buildChangeFingerprint(ch)));
          sub.lastCheckedAt = nowMs;
          markSent(regularSlots);
        }
      }

      // Keep a non-empty marker only once a baseline exists
      if (!isBaseline || runRegularCheck) {
        sub.seenFingerprints = Array.from(seenSet).slice(-400);
      }
    } catch (err) {
      // Nothing was marked as sent, so whatever is still due is retried on the next tick
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`Reminder check failed, will retry: ${message}`);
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

