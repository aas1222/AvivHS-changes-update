import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Calendar,
  CheckCheck,
  MapPin,
  RefreshCw,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type {
  AutomationConfig,
  ChangeAlert,
  ChangeKind,
  StructuredChangeItem,
  UniqueLessonTrack,
} from '../types/schedule';
import {
  doesChangeAffectUser,
  formatChangeKindLabel,
  getMatchingTracksForChange,
} from '../utils/matcher';

interface UpdatesFeedProps {
  allChanges: StructuredChangeItem[];
  uniqueLessons: UniqueLessonTrack[];
  alerts: ChangeAlert[];
  config: AutomationConfig;
  loading: boolean;
  onMarkAllAlertsRead: () => void;
  onClearAlerts: () => void;
  onCheckNow: () => void;
  onGoToClasses: () => void;
  onInjectTestAlert: () => void;
}

function ChangeIcon({ kind }: { kind: ChangeKind }) {
  switch (kind) {
    case 'cancel':
      return <XCircle className="h-4 w-4 text-red-600 shrink-0" aria-hidden="true" />;
    case 'room_change':
      return <MapPin className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />;
    case 'substitute':
      return <UserCheck className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />;
    case 'event':
      return <Calendar className="h-4 w-4 text-sky-600 shrink-0" aria-hidden="true" />;
    default:
      return <AlertTriangle className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />;
  }
}

export const UpdatesFeed: React.FC<UpdatesFeedProps> = ({
  allChanges,
  uniqueLessons,
  alerts,
  config,
  loading,
  onMarkAllAlertsRead,
  onClearAlerts,
  onCheckNow,
  onGoToClasses,
  onInjectTestAlert,
}) => {
  const [scope, setScope] = useState<'mine' | 'all' | 'history'>('mine');
  const [kindFilter, setKindFilter] = useState<'all' | 'cancel' | 'changed'>('all');

  const hasSelection =
    config.watchAllInSelectedClasses || config.selectedTrackKeys.length > 0;

  const myChanges = useMemo(() => {
    return allChanges.filter((ch) => doesChangeAffectUser(ch, uniqueLessons, config));
  }, [allChanges, uniqueLessons, config]);

  const displayedLiveChanges = useMemo(() => {
    const base = scope === 'mine' ? myChanges : allChanges;
    return base.filter((ch) => {
      if (kindFilter === 'all') return true;
      if (kindFilter === 'cancel') return ch.kind === 'cancel';
      return ch.kind !== 'cancel';
    });
  }, [scope, myChanges, allChanges, kindFilter]);

  const unreadCount = useMemo(
    () => alerts.filter((a) => !a.read).length,
    [alerts]
  );

  return (
    <div className="space-y-6">
      {/* Top Filter & Scope Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 p-1">
          <button
            type="button"
            onClick={() => setScope('mine')}
            className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              scope === 'mine'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            My Lessons ({myChanges.length})
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              scope === 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Class Changes ({allChanges.length})
          </button>
          <button
            type="button"
            onClick={() => setScope('history')}
            className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              scope === 'history'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Alert Log ({alerts.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          {scope !== 'history' && (
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'cancel', label: 'Canceled' },
                  { id: 'changed', label: 'Changed' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setKindFilter(f.id)}
                  className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    kindFilter === f.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={onCheckNow}
            disabled={loading}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Check Now</span>
          </button>
        </div>
      </div>

      {/* Onboarding prompt if user hasn't chosen lessons yet */}
      {scope === 'mine' && !hasSelection && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center">
          <h3 className="text-base font-bold text-slate-900">
            Pick your lessons to filter your updates
          </h3>
          <p className="mt-1.5 text-sm text-slate-500 max-w-md mx-auto">
            Select your homeroom class and the exact subjects you learn so AvivBell alerts you only when your lessons change.
          </p>
          <button
            type="button"
            onClick={onGoToClasses}
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
          >
            Select My Classes
          </button>
        </div>
      )}

      {/* Alert History Tab */}
      {scope === 'history' ? (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Detected Automation Alerts
              </h3>
              <p className="text-xs text-slate-500">
                Saved offline on your device · {unreadCount} unread
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onInjectTestAlert}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap"
              >
                <BellRing className="h-3.5 w-3.5" />
                <span>Inject Test Alert</span>
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllAlertsRead}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  <span>Mark all read</span>
                </button>
              )}
              {alerts.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAlerts}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>

          {alerts.length === 0 ? (
            <div className="p-10 text-center">
              <BellRing className="mx-auto h-7 w-7 text-slate-300" />
              <p className="mt-3 text-sm font-semibold text-slate-800">
                No new alerts logged yet
              </p>
              <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                When your automation detects a newly canceled or changed lesson, it will appear here and notify your device.
              </p>
              <button
                type="button"
                onClick={onInjectTestAlert}
                className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <BellRing className="h-3.5 w-3.5" />
                <span>Inject Test Alert</span>
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {alerts.map((alert) => {
                const meta = formatChangeKindLabel(alert.kind);
                return (
                  <li
                    key={alert.id}
                    className={`px-5 py-4 transition-colors ${
                      alert.read ? 'bg-white' : 'bg-blue-50/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="mt-0.5">
                          <ChangeIcon kind={alert.kind} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClasses}`}
                            >
                              {meta.label}
                            </span>
                            <span dir="rtl">{alert.className}</span>
                            <span aria-hidden="true">·</span>
                            <span dir="rtl">{alert.dateOrDay}</span>
                            {alert.hourLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span dir="rtl">{alert.hourLabel}</span>
                              </>
                            )}
                          </div>
                          <p
                            dir="auto"
                            className="mt-1.5 text-sm font-semibold text-slate-900"
                          >
                            {alert.detail}
                          </p>
                          <p className="mt-1 text-xs text-slate-400 tabular-nums">
                            Detected {new Date(alert.detectedAt).toLocaleString()}
                          </p>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        /* Live Changes List */
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          {loading && displayedLiveChanges.length === 0 ? (
            <div className="divide-y divide-slate-100">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="p-5 space-y-2">
                  <div className="h-4 w-32 rounded bg-slate-100 animate-pulse" />
                  <div className="h-5 w-3/4 rounded bg-slate-100 animate-pulse" />
                </div>
              ))}
            </div>
          ) : displayedLiveChanges.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-semibold text-slate-800">
                {scope === 'mine' && hasSelection
                  ? 'No cancellations or changes for your selected lessons this week'
                  : 'No schedule changes found for the selected classes'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Your timetable is currently running as scheduled.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {displayedLiveChanges.map((item) => {
                const meta = formatChangeKindLabel(item.kind);
                const matched = getMatchingTracksForChange(item, uniqueLessons, config);
                const isMine = doesChangeAffectUser(item, uniqueLessons, config);

                return (
                  <li
                    key={item.id}
                    className={`px-5 py-4 ${
                      scope === 'all' && isMine ? 'bg-blue-50/35' : 'bg-white'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5">
                        <ChangeIcon kind={item.kind} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span
                            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClasses}`}
                          >
                            {meta.label}
                          </span>
                          <span dir="rtl" className="font-medium text-slate-700">
                            {item.className}
                          </span>
                          {item.date && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span dir="rtl">{item.date}</span>
                            </>
                          )}
                          {item.hour && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span dir="rtl">{item.hour}</span>
                            </>
                          )}
                          {item.timeRange && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-[11px]">
                                {item.timeRange}
                              </span>
                            </>
                          )}
                        </div>

                        <p
                          dir="auto"
                          className="mt-1.5 text-sm font-semibold text-slate-900 leading-snug"
                        >
                          {item.text}
                        </p>

                        {matched.length > 0 && (
                          <p className="mt-1 text-xs text-blue-700" dir="auto">
                            Matches your track: {matched.map((m) => m.subject).join(', ')}
                          </p>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
