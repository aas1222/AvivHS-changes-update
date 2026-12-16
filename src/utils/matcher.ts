import type {
  AutomationConfig,
  ChangeKind,
  ParsedLesson,
  ScheduleResponse,
  StructuredChangeItem,
  UniqueLessonTrack,
} from '../types/schedule';

export function buildChangeFingerprint(change: StructuredChangeItem): string {
  return `${change.classId}::${change.date}::${change.hour}::${change.text}`.trim();
}

export interface TargetDateInfo {
  day: number;
  month: number;
  year: number;
  dayOfWeek: number;
  dateStamp: string;
}

export function getTargetDateInfo(
  now: Date,
  offsetDays: number,
  timeZone?: string
): TargetDateInfo {
  let y: number;
  let m: number;
  let d: number;

  if (timeZone) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const map = new Map(parts.map((p) => [p.type, p.value]));
    y = Number(map.get('year') ?? now.getUTCFullYear());
    m = Number(map.get('month') ?? now.getUTCMonth() + 1);
    d = Number(map.get('day') ?? now.getUTCDate());
  } else {
    y = now.getFullYear();
    m = now.getMonth() + 1;
    d = now.getDate();
  }

  // Use UTC noon to avoid DST boundary shifts when adding days
  const shifted = new Date(Date.UTC(y, m - 1, d + offsetDays, 12, 0, 0));
  const ty = shifted.getUTCFullYear();
  const tm = shifted.getUTCMonth() + 1;
  const td = shifted.getUTCDate();
  return {
    day: td,
    month: tm,
    year: ty,
    dayOfWeek: shifted.getUTCDay(),
    dateStamp: `${ty}-${String(tm).padStart(2, '0')}-${String(td).padStart(2, '0')}`,
  };
}

export function extractDayMonthFromLabel(text: string): { day: number; month: number } | null {
  const match = text.match(/(\d{1,2})\.(\d{1,2})/);
  if (!match) return null;
  const day = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  if (Number.isNaN(day) || Number.isNaN(month)) return null;
  return { day, month };
}

export function isChangeOnDate(
  change: StructuredChangeItem,
  targetDay: number,
  targetMonth: number
): boolean {
  const dm = extractDayMonthFromLabel(change.date || change.dayLabel || '');
  return Boolean(dm && dm.day === targetDay && dm.month === targetMonth);
}

export function doesScheduleContainDate(
  schedule: ScheduleResponse,
  targetDay: number,
  targetMonth: number
): boolean {
  return schedule.classesData.some((cls) =>
    cls.days.some((col) => {
      const dm = extractDayMonthFromLabel(col.label);
      return Boolean(dm && dm.day === targetDay && dm.month === targetMonth);
    })
  );
}

export function matchesLesson(
  lesson: ParsedLesson,
  config: AutomationConfig
): boolean {
  if (config.watchAllInSelectedClasses) {
    const classId = lesson.key.split('::')[0];
    return config.selectedClassIds.includes(classId);
  }
  return config.selectedTrackKeys.includes(lesson.key);
}

export function getMatchingTracksForChange(
  change: StructuredChangeItem,
  tracks: UniqueLessonTrack[],
  config: AutomationConfig
): UniqueLessonTrack[] {
  if (!config.selectedClassIds.includes(change.classId)) {
    return [];
  }

  const classTracks = tracks.filter((t) => t.classId === change.classId);

  if (config.watchAllInSelectedClasses) {
    const specific = classTracks.filter((t) => doesTextMatchTrack(change.text, t, classTracks));
    return specific.length > 0 ? specific : [];
  }

  const selectedTracks = classTracks.filter((t) =>
    config.selectedTrackKeys.includes(t.key)
  );
  return selectedTracks.filter((t) => doesTextMatchTrack(change.text, t, classTracks));
}

export function doesChangeAffectUser(
  change: StructuredChangeItem,
  tracks: UniqueLessonTrack[],
  config: AutomationConfig
): boolean {
  if (!config.selectedClassIds.includes(change.classId)) {
    return false;
  }
  if (config.watchAllInSelectedClasses) {
    return true;
  }
  if (config.selectedTrackKeys.length === 0) {
    return false;
  }
  return getMatchingTracksForChange(change, tracks, config).length > 0;
}

function doesTextMatchTrack(
  text: string,
  track: UniqueLessonTrack,
  classTracks: UniqueLessonTrack[]
): boolean {
  const norm = text.replace(/\u00a0/g, ' ').trim();
  const teacher = track.teacher.trim();
  const subject = track.subject.trim();

  if (teacher.length >= 2 && norm.includes(teacher)) {
    return true;
  }

  // Check if another teacher in this class is explicitly named in the change
  const mentionsDifferentTeacher = classTracks.some((other) => {
    const otherTeacher = other.teacher.trim();
    return (
      otherTeacher.length >= 2 &&
      otherTeacher !== teacher &&
      norm.includes(otherTeacher)
    );
  });

  if (mentionsDifferentTeacher) {
    return false;
  }

  if (subject.length >= 2 && norm.includes(subject)) {
    return true;
  }

  const baseSubject = subject.split(' - ')[0]?.trim() ?? '';
  if (baseSubject.length >= 3 && norm.includes(baseSubject)) {
    return true;
  }

  return false;
}

export function formatChangeKindLabel(kind: ChangeKind): {
  label: string;
  shortLabel: string;
  badgeClasses: string;
} {
  switch (kind) {
    case 'cancel':
      return {
        label: 'Canceled',
        shortLabel: 'Canceled',
        badgeClasses: 'bg-red-50 text-red-700 border-red-200',
      };
    case 'room_change':
      return {
        label: 'Room Change',
        shortLabel: 'Room',
        badgeClasses: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'substitute':
      return {
        label: 'Substitute',
        shortLabel: 'Sub',
        badgeClasses: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'event':
      return {
        label: 'School Event',
        shortLabel: 'Event',
        badgeClasses: 'bg-sky-50 text-sky-800 border-sky-200',
      };
    default:
      return {
        label: 'Schedule Update',
        shortLabel: 'Update',
        badgeClasses: 'bg-slate-100 text-slate-700 border-slate-200',
      };
  }
}

export function playAlertChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [587.33, 880]; // D5 -> A5 crisp chime
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.14);
      gain.gain.setValueAtTime(0.001, now + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.12, now + i * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.14 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.14);
      osc.stop(now + i * 0.14 + 0.3);
    });
  } catch {
    // Ignore autoplay restriction
  }
}
