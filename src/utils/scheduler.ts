import type { AutomationConfig } from '../types/schedule';

const DAY_SHORT_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function formatSlotKey(date: Date, hhmm: string): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}@${hhmm}`;
}

export function getSortedScheduledTimes(times: string[]): string[] {
  return Array.from(
    new Set(
      times.filter((t) => /^\d{2}:\d{2}$/.test(t))
    )
  ).sort();
}

export function getNextScheduledRun(
  now: Date,
  config: AutomationConfig,
  lastCheckedAt: string | null
): { nextDate: Date | null; label: string } {
  const candidates: { date: Date; label: string }[] = [];

  if (config.scheduleMode === 'scheduled' || config.scheduleMode === 'both') {
    const times = getSortedScheduledTimes(config.scheduledTimes);
    const activeDays = new Set(config.activeDays);
    if (times.length > 0 && activeDays.size > 0) {
      for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
        const probeDay = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + dayOffset
        );
        if (!activeDays.has(probeDay.getDay())) continue;

        for (const hhmm of times) {
          const [hh, mm] = hhmm.split(':').map(Number);
          const candidate = new Date(
            probeDay.getFullYear(),
            probeDay.getMonth(),
            probeDay.getDate(),
            hh,
            mm,
            0,
            0
          );
          if (candidate.getTime() > now.getTime()) {
            const dayWord =
              dayOffset === 0
                ? 'Today'
                : dayOffset === 1
                  ? 'Tomorrow'
                  : DAY_SHORT_NAMES[candidate.getDay()];
            candidates.push({
              date: candidate,
              label: `${dayWord} at ${hhmm}`,
            });
            break;
          }
        }
        if (candidates.length > 0) break;
      }
    }
  }

  if (config.notifyFollowingDay) {
    const activeDays = new Set(config.activeDays);
    for (const hhmm of getSortedScheduledTimes(config.followingDayTimes)) {
      const [hh, mm] = hhmm.split(':').map(Number);
      for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
        const probeDay = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + dayOffset
        );
        const tomorrowDay = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + dayOffset + 1
        );
        if (!activeDays.has(tomorrowDay.getDay())) continue;

        const candidate = new Date(
          probeDay.getFullYear(),
          probeDay.getMonth(),
          probeDay.getDate(),
          hh,
          mm,
          0,
          0
        );
        if (candidate.getTime() > now.getTime()) {
          const dayWord =
            dayOffset === 0
              ? 'Today'
              : dayOffset === 1
                ? 'Tomorrow'
                : DAY_SHORT_NAMES[candidate.getDay()];
          candidates.push({
            date: candidate,
            label: `${dayWord} at ${hhmm} (Next day)`,
          });
          break;
        }
      }
    }
  }

  if (config.scheduleMode === 'interval' || config.scheduleMode === 'both') {
    const intervalMs = Math.max(1, config.intervalMinutes) * 60 * 1000;
    const baseMs = lastCheckedAt
      ? new Date(lastCheckedAt).getTime()
      : now.getTime();
    let nextMs = baseMs + intervalMs;
    if (nextMs <= now.getTime()) {
      nextMs = now.getTime() + intervalMs;
    }
    const intervalDate = new Date(nextMs);
    const hh = String(intervalDate.getHours()).padStart(2, '0');
    const mm = String(intervalDate.getMinutes()).padStart(2, '0');
    candidates.push({
      date: intervalDate,
      label: `Every ${config.intervalMinutes}m (${hh}:${mm})`,
    });
  }

  if (candidates.length === 0) {
    return { nextDate: null, label: 'No active schedule' };
  }

  candidates.sort((a, b) => a.date.getTime() - b.date.getTime());
  return {
    nextDate: candidates[0].date,
    label: candidates[0].label,
  };
}

/**
 * Checks whether a daily scheduled slot is due right now (within the current minute)
 * or was missed earlier today while the device was asleep / app was closed.
 */
export function findDueScheduledSlot(
  now: Date,
  config: AutomationConfig,
  triggeredSlots: Set<string>,
  allowCatchUp: boolean
): string | null {
  if (config.scheduleMode === 'interval') return null;

  const activeDays = new Set(config.activeDays);
  if (!activeDays.has(now.getDay())) return null;

  const times = getSortedScheduledTimes(config.scheduledTimes);
  if (times.length === 0) return null;

  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  // Iterate newest-to-oldest today so if multiple slots passed while asleep, we catch up once
  for (let i = times.length - 1; i >= 0; i--) {
    const hhmm = times[i];
    const [hh, mm] = hhmm.split(':').map(Number);
    const slotMinutes = hh * 60 + mm;
    const slotKey = formatSlotKey(now, hhmm);

    if (triggeredSlots.has(slotKey)) continue;

    if (nowMinutes === slotMinutes) {
      return slotKey;
    }
    if (allowCatchUp && config.catchUpOnResume && nowMinutes > slotMinutes) {
      return slotKey;
    }
  }

  return null;
}

/**
 * All next-day reminder slots due now. After being asleep past several of them,
 * they are returned together so the caller reminds only once.
 */
export function findDueFollowingDaySlots(
  now: Date,
  config: AutomationConfig,
  triggeredSlots: Set<string>,
  allowCatchUp: boolean
): string[] {
  if (!config.notifyFollowingDay) return [];

  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1
  );
  if (!config.activeDays.includes(tomorrow.getDay())) return [];

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const catchUp = allowCatchUp && config.catchUpOnResume;
  return getSortedScheduledTimes(config.followingDayTimes)
    .filter((hhmm) => {
      const [hh, mm] = hhmm.split(':').map(Number);
      const slotMinutes = hh * 60 + mm;
      return nowMinutes === slotMinutes || (catchUp && nowMinutes > slotMinutes);
    })
    .map((hhmm) => `tomorrow::${formatSlotKey(now, hhmm)}`)
    .filter((key) => !triggeredSlots.has(key));
}

export function formatDuration(seconds: number | null): string {
  if (seconds === null || seconds < 0) return '--:--';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
