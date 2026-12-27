import React, { useState } from 'react';
import {
  Bell,
  BellOff,
  Clock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AutomationConfig, ScheduleMode } from '../types/schedule';
import { formatDuration, getSortedScheduledTimes } from '../utils/scheduler';
import {
  DEFAULT_FOLLOWING_DAY_TIMES,
  DEFAULT_LESSON_REMINDER_MINUTES,
  MAX_LESSON_REMINDER_MINUTES,
  MIN_LESSON_REMINDER_MINUTES,
  clampLessonReminderMinutes,
} from '../utils/reminders';

interface AutomationPanelProps {
  config: AutomationConfig;
  isOnline: boolean;
  isChecking: boolean;
  lastCheckedAt: string | null;
  shahafUpdatedAt: string | null;
  nextRunLabel: string;
  secondsUntilNextCheck: number | null;
  pushSubscribed: boolean;
  pushBusy: boolean;
  watcherTestBusy: boolean;
  pushError: string | null;
  pushStatus: string | null;
  onUpdateConfig: (partial: Partial<AutomationConfig>) => void;
  onCheckNow: () => void;
  onInjectTestAlert: () => void;
  onTestServerWatcher: () => void;
  onEnablePush: () => void;
  onDisablePush: () => void;
}

const WEEK_DAYS = [
  { id: 0, label: 'Sun' },
  { id: 1, label: 'Mon' },
  { id: 2, label: 'Tue' },
  { id: 3, label: 'Wed' },
  { id: 4, label: 'Thu' },
  { id: 5, label: 'Fri' },
  { id: 6, label: 'Sat' },
];

const INTERVAL_PRESETS = [5, 15, 30, 60];
const LESSON_REMINDER_PRESETS = [15, 30, 60, 120];
const MAX_REMINDER_TIMES = 12;

export const AutomationPanel: React.FC<AutomationPanelProps> = ({
  config,
  isOnline,
  isChecking,
  lastCheckedAt,
  shahafUpdatedAt,
  nextRunLabel,
  secondsUntilNextCheck,
  pushSubscribed,
  pushBusy,
  watcherTestBusy,
  pushError,
  pushStatus,
  onUpdateConfig,
  onCheckNow,
  onInjectTestAlert,
  onTestServerWatcher,
  onEnablePush,
  onDisablePush,
}) => {
  const [newTimeInput, setNewTimeInput] = useState('16:00');
  const [newReminderTime, setNewReminderTime] = useState('18:00');
  const [lessonMinutes, setLessonMinutes] = useState(String(config.beforeLessonMinutes));
  const [customMinutes, setCustomMinutes] = useState(String(config.intervalMinutes));
  const notifPermission =
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported';

  const sortedTimes = getSortedScheduledTimes(config.scheduledTimes);

  const handleAddTime = () => {
    if (!/^\d{2}:\d{2}$/.test(newTimeInput)) return;
    if (sortedTimes.includes(newTimeInput)) return;
    onUpdateConfig({
      scheduledTimes: [...sortedTimes, newTimeInput].sort(),
    });
  };

  const reminderTimes = getSortedScheduledTimes(config.followingDayTimes);

  const handleAddReminderTime = () => {
    if (!/^\d{2}:\d{2}$/.test(newReminderTime)) return;
    if (reminderTimes.includes(newReminderTime)) return;
    onUpdateConfig({
      followingDayTimes: [...reminderTimes, newReminderTime].sort(),
    });
  };

  const handleSetLessonMinutes = (raw: number) => {
    const minutes = Number.isNaN(raw)
      ? config.beforeLessonMinutes
      : clampLessonReminderMinutes(raw);
    setLessonMinutes(String(minutes));
    onUpdateConfig({ beforeLessonMinutes: minutes });
  };

  const handleRemoveTime = (timeToRemove: string) => {
    const next = sortedTimes.filter((t) => t !== timeToRemove);
    onUpdateConfig({ scheduledTimes: next });
  };

  const handleResetDefaultTimes = () => {
    setLessonMinutes(String(DEFAULT_LESSON_REMINDER_MINUTES));
    onUpdateConfig({
      scheduleMode: 'scheduled',
      scheduledTimes: ['08:00', '22:00'],
      notifyFollowingDay: true,
      followingDayTimes: DEFAULT_FOLLOWING_DAY_TIMES,
      notifyBeforeLesson: true,
      beforeLessonMinutes: DEFAULT_LESSON_REMINDER_MINUTES,
      activeDays: [0, 1, 2, 3, 4, 5],
    });
  };

  const handleToggleDay = (dayId: number) => {
    const exists = config.activeDays.includes(dayId);
    const next = exists
      ? config.activeDays.filter((d) => d !== dayId)
      : [...config.activeDays, dayId].sort((a, b) => a - b);
    onUpdateConfig({ activeDays: next });
  };

  const handleCustomMinutesBlur = () => {
    const parsed = Number.parseInt(customMinutes, 10);
    if (!Number.isNaN(parsed)) {
      const clamped = Math.max(1, Math.min(240, parsed));
      setCustomMinutes(String(clamped));
      onUpdateConfig({ intervalMinutes: clamped });
    } else {
      setCustomMinutes(String(config.intervalMinutes));
    }
  };

  const hasSelection =
    config.watchAllInSelectedClasses || config.selectedTrackKeys.length > 0;

  return (
    <div className="space-y-6">
      {/* Primary Automation Control Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-bold text-slate-900">
                Schedule Watch Automation
              </h2>
              {config.enabled && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                  <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                  Running
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-slate-500">
              Automatically checks aviv.shahaf.site at your chosen times ({sortedTimes.join(', ') || 'none'})
              {config.notifyFollowingDay && reminderTimes.length > 0
                ? `, reminds you about tomorrow at ${reminderTimes.join(', ')}`
                : ''}
              {config.notifyBeforeLesson
                ? `, and ${config.beforeLessonMinutes} min before each canceled lesson`
                : ''}.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onCheckNow}
              disabled={isChecking || !isOnline}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
              <span>Check Now</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdateConfig({ enabled: !config.enabled })}
              disabled={!hasSelection && !config.enabled}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap disabled:opacity-50 ${
                config.enabled
                  ? 'bg-slate-900 hover:bg-slate-800'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              {config.enabled ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  <span>Pause Automation</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  <span>Start Automation</span>
                </>
              )}
            </button>
          </div>
        </div>

        {!hasSelection && (
          <p className="mt-4 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs font-medium text-amber-800">
            Select your class and at least one lesson in the My Classes tab before starting the automation.
          </p>
        )}

        {/* Stats Strip */}
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-slate-100 pt-5">
          <div>
            <div className="text-xs font-medium text-slate-500">
              Next Run · {config.enabled ? nextRunLabel : 'Paused'}
            </div>
            <div className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
              {config.enabled
                ? isOnline
                  ? formatDuration(secondsUntilNextCheck)
                  : 'Paused (Offline)'
                : 'Stopped'}
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500">Last Synced</div>
            <div className="mt-1 text-sm font-semibold text-slate-900 tabular-nums">
              {lastCheckedAt
                ? new Date(lastCheckedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })
                : 'Never'}
            </div>
          </div>
          <div>
            <div className="text-xs font-medium text-slate-500">
              Shahaf Updated At
            </div>
            <div className="mt-1 text-sm font-semibold text-slate-900 tabular-nums" dir="auto">
              {shahafUpdatedAt || 'Waiting for sync'}
            </div>
          </div>
        </div>
      </section>

      {/* Schedule Customization */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Schedule Customization
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Defaults to 08:00 and 22:00 on school days. Add, edit, or switch to custom intervals anytime.
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetDefaultTimes}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset to Defaults</span>
          </button>
        </div>

        {/* Mode Segmented Control */}
        <div>
          <div className="text-xs font-semibold text-slate-700 mb-2">
            Trigger Mode
          </div>
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
            {(
              [
                { id: 'scheduled', label: 'Daily Times' },
                { id: 'interval', label: 'Recurring Interval' },
                { id: 'both', label: 'Daily + Interval' },
              ] as { id: ScheduleMode; label: string }[]
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => onUpdateConfig({ scheduleMode: mode.id })}
                className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  config.scheduleMode === mode.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        {/* Daily Check Times */}
        {(config.scheduleMode === 'scheduled' || config.scheduleMode === 'both') && (
          <div className="space-y-4 border-t border-slate-100 pt-5">
            <div>
              <div className="text-xs font-semibold text-slate-700">
                Daily Check Times (24-hour local time)
              </div>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {sortedTimes.length === 0 ? (
                  <p className="text-xs text-amber-700">
                    No times added yet — add at least one time below.
                  </p>
                ) : (
                  sortedTimes.map((time) => (
                    <div
                      key={time}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 pl-3.5 pr-1.5"
                    >
                      <Clock className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                      <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {time}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTime(time)}
                        aria-label={`Remove ${time}`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>

              {/* Add Custom Time */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="time"
                  value={newTimeInput}
                  onChange={(e) => setNewTimeInput(e.target.value)}
                  aria-label="Custom check time"
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3.5 font-mono text-sm font-semibold text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddTime}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Time</span>
                </button>
              </div>
            </div>

            {/* Active Days of Week */}
            <div>
              <div className="text-xs font-semibold text-slate-700">
                Active Days
              </div>
              <div className="mt-2 grid grid-cols-7 gap-1.5 max-w-md">
                {WEEK_DAYS.map((day) => {
                  const active = config.activeDays.includes(day.id);
                  return (
                    <button
                      key={day.id}
                      type="button"
                      onClick={() => handleToggleDay(day.id)}
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Missed-check Catch-up Toggle */}
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Catch up missed checks on open
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  If 08:00 or 22:00 passed while your phone was asleep, run immediately when you open AvivBell.
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({ catchUpOnResume: !config.catchUpOnResume })
                }
                className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  config.catchUpOnResume
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 bg-white text-slate-600'
                }`}
              >
                {config.catchUpOnResume ? 'On' : 'Off'}
              </button>
            </div>
          </div>
        )}

        {/* Reminders: the day before, and before each cancelled lesson */}
        <div className="border-t border-slate-100 pt-5 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-blue-600 shrink-0" aria-hidden="true" />
                  <span className="text-sm font-semibold text-slate-900">
                    Next-Day Reminder
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  At each of these times, reminds you of tomorrow&apos;s cancellations and other changes. Add up to 12 times.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({ notifyFollowingDay: !config.notifyFollowingDay })
                }
                aria-pressed={config.notifyFollowingDay}
                className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  config.notifyFollowingDay
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 bg-white text-slate-600'
                }`}
              >
                {config.notifyFollowingDay ? 'On' : 'Off'}
              </button>
            </div>

            {config.notifyFollowingDay && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {reminderTimes.length === 0 && (
                  <p className="w-full text-xs text-amber-700">
                    No times added yet — add at least one time to get next-day reminders.
                  </p>
                )}
                {reminderTimes.map((time) => (
                  <div
                    key={time}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white pl-3.5 pr-1.5"
                  >
                    <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {time}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          followingDayTimes: reminderTimes.filter((t) => t !== time),
                        })
                      }
                      aria-label={`Remove next-day reminder at ${time}`}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                <input
                  type="time"
                  value={newReminderTime}
                  onChange={(e) => setNewReminderTime(e.target.value)}
                  aria-label="New next-day reminder time"
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddReminderTime}
                  disabled={reminderTimes.length >= MAX_REMINDER_TIMES}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Reminder</span>
                </button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Bell className="h-4 w-4 text-blue-600 shrink-0" aria-hidden="true" />
                  <span className="text-sm font-semibold text-slate-900">
                    Before Each Canceled Lesson
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Reminds you this long before a canceled lesson would have started.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({ notifyBeforeLesson: !config.notifyBeforeLesson })
                }
                aria-pressed={config.notifyBeforeLesson}
                className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  config.notifyBeforeLesson
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 bg-white text-slate-600'
                }`}
              >
                {config.notifyBeforeLesson ? 'On' : 'Off'}
              </button>
            </div>

            {config.notifyBeforeLesson && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {LESSON_REMINDER_PRESETS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => handleSetLessonMinutes(mins)}
                    className={`min-h-[44px] rounded-xl border px-4 text-xs font-semibold tabular-nums transition-colors ${
                      config.beforeLessonMinutes === mins
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {mins} min
                  </button>
                ))}
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={MIN_LESSON_REMINDER_MINUTES}
                    max={MAX_LESSON_REMINDER_MINUTES}
                    value={lessonMinutes}
                    onChange={(e) => setLessonMinutes(e.target.value)}
                    onBlur={() => handleSetLessonMinutes(Number.parseInt(lessonMinutes, 10))}
                    aria-label="Minutes before a canceled lesson"
                    className="min-h-[44px] w-20 rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none"
                  />
                  <span className="text-xs text-slate-500">min before</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Recurring Interval Settings */}
        {(config.scheduleMode === 'interval' || config.scheduleMode === 'both') && (
          <div className="border-t border-slate-100 pt-5">
            <div className="text-xs font-semibold text-slate-700">
              Recurring Interval (minutes)
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {INTERVAL_PRESETS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => {
                    setCustomMinutes(String(mins));
                    onUpdateConfig({ intervalMinutes: mins });
                  }}
                  className={`min-h-[44px] rounded-xl border px-4 text-xs font-semibold tabular-nums transition-colors ${
                    config.intervalMinutes === mins
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {mins} min
                </button>
              ))}
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={customMinutes}
                  onChange={(e) => setCustomMinutes(e.target.value)}
                  onBlur={handleCustomMinutesBlur}
                  aria-label="Custom interval in minutes"
                  className="min-h-[44px] w-20 rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm font-semibold text-slate-900 tabular-nums focus:border-blue-600 focus:bg-white focus:outline-none"
                />
                <span className="text-xs text-slate-500">min custom</span>
              </div>
            </div>
          </div>
        )}

        {/* Device Alerts */}
        <div className="border-t border-slate-100 pt-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Device Alerts</h3>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
            <div className="flex items-start gap-3">
              {pushSubscribed || config.notifyBrowser ? (
                <Bell className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
              ) : (
                <BellOff className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">
                    Push Notifications
                  </span>
                  {pushSubscribed && (
                    <span className="text-xs font-semibold text-emerald-700">
                      · Active on this device
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {pushSubscribed
                    ? 'Background push alerts are enabled even when AvivBell is closed.'
                    : notifPermission === 'denied'
                      ? 'Notifications are blocked in browser/system settings.'
                      : notifPermission === 'unsupported'
                        ? 'On iOS, install AvivBell to your Home Screen first to enable Push Notifications.'
                        : 'Subscribe this device to receive real push notifications when lessons change.'}
                </div>
                {pushError && (
                  <div className="mt-1.5 text-xs font-medium text-red-600">
                    {pushError}
                  </div>
                )}
                {pushStatus && (
                  <div className="mt-1.5 text-xs font-medium text-emerald-700">
                    {pushStatus}
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onInjectTestAlert}
                className="min-h-[40px] rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Inject Test Alert
              </button>
              {pushSubscribed && (
                <button
                  type="button"
                  onClick={onTestServerWatcher}
                  disabled={watcherTestBusy || !isOnline}
                  className="min-h-[40px] rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
                >
                  {watcherTestBusy ? 'Checking...' : 'Test Background (5s)'}
                </button>
              )}
              {!pushSubscribed ? (
                <button
                  type="button"
                  onClick={onEnablePush}
                  disabled={pushBusy || !isOnline}
                  className="min-h-[40px] rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {pushBusy ? 'Enabling...' : 'Enable Push'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onDisablePush}
                  disabled={pushBusy}
                  className="min-h-[40px] rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {pushBusy ? 'Updating...' : 'Push On'}
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4">
            <div className="flex items-start gap-3">
              {config.notifySound ? (
                <Volume2 className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
              ) : (
                <VolumeX className="h-5 w-5 text-slate-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  Alert Sound Chime
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Play a soft two-tone chime when a new change is detected.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdateConfig({ notifySound: !config.notifySound })
              }
              className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                config.notifySound
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-600'
              }`}
            >
              {config.notifySound ? 'On' : 'Off'}
            </button>
          </div>
        </div>
      </section>

      {/* Install on iPhone & Android Guide */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <h3 className="text-sm font-bold text-slate-900">
          Install on iPhone &amp; Android
        </h3>
        <p className="mt-1 text-xs text-slate-500">
          Install AvivBell to your Home Screen to run it like a native app with offline access.
        </p>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-bold text-slate-900">
              iPhone / iPad (Safari)
            </div>
            <ol className="mt-2 space-y-1.5 text-xs text-slate-600 leading-relaxed">
              <li>1. Open this app link in <strong>Safari</strong>.</li>
              <li>2. Tap the <strong>Share</strong> icon at the bottom bar.</li>
              <li>3. Scroll down and tap <strong>Add to Home Screen</strong>.</li>
            </ol>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-bold text-slate-900">
              Android (Chrome)
            </div>
            <ol className="mt-2 space-y-1.5 text-xs text-slate-600 leading-relaxed">
              <li>1. Open this app link in <strong>Chrome</strong>.</li>
              <li>2. Tap <strong>Install App</strong> at the top, or open the <strong>⋮</strong> menu.</li>
              <li>3. Tap <strong>Install app</strong> / <strong>Add to Home screen</strong>.</li>
            </ol>
          </div>
        </div>
      </section>
    </div>
  );
};
