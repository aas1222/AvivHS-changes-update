import type {
  AutomationConfig,
  ChangeAlert,
  ScheduleResponse,
  SchoolClass,
} from '../types/schedule';
import {
  DEFAULT_FOLLOWING_DAY_TIMES,
  DEFAULT_LESSON_REMINDER_MINUTES,
  clampLessonReminderMinutes,
  resolveFollowingDayTimes,
} from './reminders';

const KEYS = {
  CONFIG: 'avivbell_config_v1',
  CLASSES: 'avivbell_classes_v1',
  SCHEDULE: 'avivbell_schedule_v1',
  ALERTS: 'avivbell_alerts_v1',
  SEEN_FINGERPRINTS: 'avivbell_seen_fp_v1',
  LAST_CHECK: 'avivbell_last_check_v1',
  TRIGGERED_SLOTS: 'avivbell_triggered_slots_v1',
} as const;

export const DEFAULT_CONFIG: AutomationConfig = {
  enabled: false,
  scheduleMode: 'scheduled',
  scheduledTimes: ['08:00', '22:00'],
  notifyFollowingDay: true,
  followingDayTimes: DEFAULT_FOLLOWING_DAY_TIMES,
  notifyBeforeLesson: true,
  beforeLessonMinutes: DEFAULT_LESSON_REMINDER_MINUTES,
  activeDays: [0, 1, 2, 3, 4, 5], // Sunday - Friday
  catchUpOnResume: true,
  intervalMinutes: 15,
  notifyBrowser: true,
  notifySound: true,
  watchAllInSelectedClasses: false,
  selectedClassIds: ['5'],
  selectedTrackKeys: [],
};

function safeGet<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeSet(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage quota full or restricted
  }
}

export function loadConfig(): AutomationConfig {
  const parsed = safeGet<Partial<AutomationConfig>>(KEYS.CONFIG, {});
  return {
    ...DEFAULT_CONFIG,
    ...parsed,
    scheduledTimes:
      Array.isArray(parsed.scheduledTimes) && parsed.scheduledTimes.length > 0
        ? parsed.scheduledTimes
        : DEFAULT_CONFIG.scheduledTimes,
    notifyFollowingDay:
      typeof parsed.notifyFollowingDay === 'boolean'
        ? parsed.notifyFollowingDay
        : DEFAULT_CONFIG.notifyFollowingDay,
    followingDayTimes: resolveFollowingDayTimes(parsed),
    notifyBeforeLesson: parsed.notifyBeforeLesson !== false,
    beforeLessonMinutes: clampLessonReminderMinutes(parsed.beforeLessonMinutes),
    activeDays:
      Array.isArray(parsed.activeDays) && parsed.activeDays.length > 0
        ? parsed.activeDays
        : DEFAULT_CONFIG.activeDays,
  };
}

export function saveConfig(config: AutomationConfig): void {
  safeSet(KEYS.CONFIG, config);
}

export function loadCachedClasses(): SchoolClass[] {
  return safeGet<SchoolClass[]>(KEYS.CLASSES, []);
}

export function saveCachedClasses(classes: SchoolClass[]): void {
  safeSet(KEYS.CLASSES, classes);
}

export function loadCachedSchedule(): ScheduleResponse | null {
  return safeGet<ScheduleResponse | null>(KEYS.SCHEDULE, null);
}

export function saveCachedSchedule(schedule: ScheduleResponse): void {
  safeSet(KEYS.SCHEDULE, schedule);
}

export function loadAlerts(): ChangeAlert[] {
  return safeGet<ChangeAlert[]>(KEYS.ALERTS, []);
}

export function saveAlerts(alerts: ChangeAlert[]): void {
  // Keep latest 150 alerts on device
  safeSet(KEYS.ALERTS, alerts.slice(0, 150));
}

export function loadSeenFingerprints(): string[] {
  return safeGet<string[]>(KEYS.SEEN_FINGERPRINTS, []);
}

export function saveSeenFingerprints(fps: string[]): void {
  safeSet(KEYS.SEEN_FINGERPRINTS, fps.slice(-400));
}

export function loadLastCheckedAt(): string | null {
  return safeGet<string | null>(KEYS.LAST_CHECK, null);
}

export function saveLastCheckedAt(iso: string): void {
  safeSet(KEYS.LAST_CHECK, iso);
}

export function loadTriggeredSlots(): string[] {
  return safeGet<string[]>(KEYS.TRIGGERED_SLOTS, []);
}

export function saveTriggeredSlots(slots: string[]): void {
  safeSet(KEYS.TRIGGERED_SLOTS, slots.slice(-300));
}
