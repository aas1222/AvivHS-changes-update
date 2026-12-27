export type ChangeKind = 'cancel' | 'room_change' | 'substitute' | 'event' | 'other';

export interface SchoolClass {
  id: string;
  name: string;
}

export interface ParsedLesson {
  key: string;
  subject: string;
  room: string;
  teacher: string;
  rawText: string;
}

export interface ParsedCellChange {
  id: string;
  kind: ChangeKind;
  text: string;
  classId: string;
  className: string;
  dayIndex: number;
  dayLabel: string;
  hourIndex: number;
  hourLabel: string;
  startTime: string;
  endTime: string;
}

export interface TimetableCell {
  dayIndex: number;
  lessons: ParsedLesson[];
  changes: ParsedCellChange[];
}

export interface TimetableRow {
  hourIndex: number;
  hourLabel: string;
  startTime: string;
  endTime: string;
  cells: TimetableCell[];
}

export interface DayColumn {
  dayIndex: number;
  label: string;
}

export interface ClassSchedule {
  classId: string;
  className: string;
  days: DayColumn[];
  rows: TimetableRow[];
  changesList: StructuredChangeItem[];
  shahafUpdatedAt: string | null;
}

export interface StructuredChangeItem {
  id: string;
  classId: string;
  className: string;
  date: string;
  hour: string;
  text: string;
  kind: ChangeKind;
  dayLabel?: string;
  timeRange?: string;
}

export interface UniqueLessonTrack {
  key: string;
  subject: string;
  teacher: string;
  rooms: string[];
  classId: string;
  className: string;
  weeklyCount: number;
}

export interface ScheduleResponse {
  weekOffset: number;
  fetchedAt: string;
  shahafUpdatedAt: string | null;
  classesData: ClassSchedule[];
  uniqueLessons: UniqueLessonTrack[];
  allChanges: StructuredChangeItem[];
}

export interface ChangeAlert {
  id: string;
  fingerprint: string;
  detectedAt: string;
  classId: string;
  className: string;
  kind: ChangeKind;
  title: string;
  detail: string;
  dateOrDay: string;
  hourLabel: string;
  matchedTrackKeys: string[];
  read: boolean;
}

export type ScheduleMode = 'scheduled' | 'interval' | 'both';

export interface AutomationConfig {
  enabled: boolean;
  scheduleMode: ScheduleMode;
  scheduledTimes: string[]; // "HH:MM" 24-hour local times, e.g. ["08:00", "22:00"]
  notifyFollowingDay: boolean;
  followingDayTimes: string[]; // "HH:MM" 24-hour local times, default ["20:00"]
  notifyBeforeLesson: boolean; // remind before each cancelled lesson
  beforeLessonMinutes: number; // how long before the lesson starts, 1..240
  activeDays: number[]; // 0 (Sun) .. 6 (Sat)
  catchUpOnResume: boolean;
  intervalMinutes: number;
  notifyBrowser: boolean;
  notifySound: boolean;
  watchAllInSelectedClasses: boolean;
  selectedClassIds: string[];
  selectedTrackKeys: string[];
}
