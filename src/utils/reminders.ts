import type {
  AutomationConfig,
  ScheduleResponse,
  StructuredChangeItem,
} from '../types/schedule';
// Explicit extension: this module is also loaded directly by the Node server.
import {
  doesChangeAffectUser,
  formatChangeKindLabel,
  isChangeOnDate,
  type TargetDateInfo,
} from './matcher.ts';

export const DEFAULT_FOLLOWING_DAY_TIMES = ['20:00'];
export const DEFAULT_LESSON_REMINDER_MINUTES = 60;
export const MIN_LESSON_REMINDER_MINUTES = 1;
export const MAX_LESSON_REMINDER_MINUTES = 240;
const MAX_FOLLOWING_DAY_TIMES = 12;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Lessons sharing a start time that were cancelled, reminded about together. */
export interface CancelledLessonSlot {
  startTime: string;
  startMinutes: number;
  changes: StructuredChangeItem[];
}

export interface ReminderMessage {
  title: string;
  body: string;
  tag: string;
}

/**
 * Reads the next-day reminder times, falling back to the single
 * `followingDayTime` value saved by older versions of the app.
 */
export function resolveFollowingDayTimes(raw: unknown): string[] {
  const cfg = (raw ?? {}) as { followingDayTimes?: unknown; followingDayTime?: unknown };
  if (Array.isArray(cfg.followingDayTimes)) {
    const valid = cfg.followingDayTimes.filter(
      (t): t is string => typeof t === 'string' && HHMM.test(t)
    );
    return Array.from(new Set(valid)).sort().slice(0, MAX_FOLLOWING_DAY_TIMES);
  }
  if (typeof cfg.followingDayTime === 'string' && HHMM.test(cfg.followingDayTime)) {
    return [cfg.followingDayTime];
  }
  return [...DEFAULT_FOLLOWING_DAY_TIMES];
}

export function clampLessonReminderMinutes(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_LESSON_REMINDER_MINUTES;
  }
  return Math.max(
    MIN_LESSON_REMINDER_MINUTES,
    Math.min(MAX_LESSON_REMINDER_MINUTES, Math.round(raw))
  );
}

export function parseTimeToMinutes(time: string): number | null {
  const match = time.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** Start time of every lesson hour in the timetable, in minutes after midnight. */
export function getLessonStartMinutes(schedule: ScheduleResponse): number[] {
  const starts = new Set<number>();
  for (const cls of schedule.classesData) {
    for (const row of cls.rows) {
      const start = parseTimeToMinutes(row.startTime);
      if (start !== null) starts.add(start);
    }
  }
  return Array.from(starts).sort((a, b) => a - b);
}

/** True from the reminder time until the lesson would have started. */
export function isInReminderWindow(
  startMinutes: number,
  nowMinutes: number,
  leadMinutes: number
): boolean {
  return nowMinutes >= startMinutes - leadMinutes && nowMinutes < startMinutes;
}

const LESSON_CHECK_PREFIX = 'lesson-check::';

export function lessonCheckKey(dateStamp: string, startMinutes: number): string {
  return `${LESSON_CHECK_PREFIX}${dateStamp}::${startMinutes}`;
}

/**
 * Forgets which lesson hours were checked, so they are checked again with changed
 * settings. Reminders already sent are kept and will not repeat.
 */
export function withoutLessonChecks(keys: Iterable<string>): string[] {
  return Array.from(keys).filter((key) => !key.startsWith(LESSON_CHECK_PREFIX));
}

export function lessonReminderKey(dateStamp: string, startTime: string): string {
  return `lesson::${dateStamp}::${startTime}`;
}

function resolveStartTime(
  change: StructuredChangeItem,
  schedule: ScheduleResponse
): string | null {
  if (change.timeRange) return change.timeRange.split('–')[0].trim();
  // Entries that only appear in Shahaf's text list have no times: look the hour up.
  const hour = change.hour.replace(/\D/g, '');
  const row = schedule.classesData
    .find((cls) => cls.classId === change.classId)
    ?.rows.find((r) => r.hourLabel === hour);
  return row?.startTime || null;
}

export function getCancelledLessonsOn(
  schedule: ScheduleResponse,
  config: AutomationConfig,
  date: TargetDateInfo
): CancelledLessonSlot[] {
  const slots = new Map<string, CancelledLessonSlot>();
  for (const change of schedule.allChanges) {
    if (change.kind !== 'cancel') continue;
    if (!isChangeOnDate(change, date.day, date.month)) continue;
    if (!doesChangeAffectUser(change, schedule.uniqueLessons, config)) continue;

    const startTime = resolveStartTime(change, schedule);
    const startMinutes = startTime ? parseTimeToMinutes(startTime) : null;
    if (!startTime || startMinutes === null) continue;

    const existing = slots.get(startTime);
    if (existing) {
      existing.changes.push(change);
    } else {
      slots.set(startTime, { startTime, startMinutes, changes: [change] });
    }
  }
  return Array.from(slots.values()).sort((a, b) => a.startMinutes - b.startMinutes);
}

/** Cancelled lessons whose reminder is due now and has not been sent yet. */
export function getDueLessonReminders(
  schedule: ScheduleResponse,
  config: AutomationConfig,
  today: TargetDateInfo,
  nowMinutes: number,
  sentKeys: { has(key: string): boolean }
): CancelledLessonSlot[] {
  if (!config.notifyBeforeLesson || !config.activeDays.includes(today.dayOfWeek)) {
    return [];
  }
  return getCancelledLessonsOn(schedule, config, today).filter(
    (slot) =>
      isInReminderWindow(slot.startMinutes, nowMinutes, config.beforeLessonMinutes) &&
      !sentKeys.has(lessonReminderKey(today.dateStamp, slot.startTime))
  );
}

export function buildLessonReminderMessage(
  slot: CancelledLessonSlot,
  dateStamp: string
): ReminderMessage {
  const first = slot.changes[0];
  return {
    title: `Canceled at ${slot.startTime} · ${first.className}`,
    body: `${slot.changes.map((ch) => ch.text).join('\n')} (${first.hour})`,
    tag: `avivbell-${lessonReminderKey(dateStamp, slot.startTime)}`,
  };
}

/** Cancellations first, so they are never hidden behind "and N more". */
export function sortCancellationsFirst(
  changes: StructuredChangeItem[]
): StructuredChangeItem[] {
  return [...changes].sort(
    (a, b) => Number(b.kind === 'cancel') - Number(a.kind === 'cancel')
  );
}

export function buildTomorrowMessage(
  changes: StructuredChangeItem[],
  dateStamp: string
): ReminderMessage {
  const sorted = sortCancellationsFirst(changes);
  const first = sorted[0];
  const tag = `avivbell-tomorrow-${dateStamp}`;
  if (sorted.length === 1) {
    return {
      title: `Tomorrow · ${formatChangeKindLabel(first.kind).label} (${first.className})`,
      body: `${first.text} (${first.date} · ${first.hour})`,
      tag,
    };
  }
  const cancelled = sorted.filter((ch) => ch.kind === 'cancel').length;
  const summary =
    cancelled === 0
      ? `${sorted.length} Changes`
      : cancelled === sorted.length
        ? `${cancelled} Canceled`
        : `${cancelled} Canceled, ${sorted.length - cancelled} Other`;
  const shown = sorted.slice(0, 4).map((ch) => `${ch.hour}: ${ch.text}`);
  if (sorted.length > shown.length) shown.push(`+${sorted.length - shown.length} more`);
  return { title: `Tomorrow: ${summary} (${first.className})`, body: shown.join('\n'), tag };
}
