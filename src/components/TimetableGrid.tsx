import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type {
  AutomationConfig,
  ClassSchedule,
  UniqueLessonTrack,
} from '../types/schedule';
import {
  doesChangeAffectUser,
  formatChangeKindLabel,
  matchesLesson,
} from '../utils/matcher';

interface TimetableGridProps {
  classesData: ClassSchedule[];
  uniqueLessons: UniqueLessonTrack[];
  config: AutomationConfig;
  weekOffset: number;
  loading: boolean;
  onChangeWeek: (week: number) => void;
}

export const TimetableGrid: React.FC<TimetableGridProps> = ({
  classesData,
  uniqueLessons,
  config,
  weekOffset,
  loading,
  onChangeWeek,
}) => {
  const [selectedClassTab, setSelectedClassTab] = useState<string>('');
  const [onlyMyLessons, setOnlyMyLessons] = useState<boolean>(true);
  const [mobileDayIndex, setMobileDayIndex] = useState<number>(() => {
    const d = new Date().getDay();
    return d >= 0 && d <= 5 ? d : 0;
  });

  useEffect(() => {
    if (
      classesData.length > 0 &&
      !classesData.some((c) => c.classId === selectedClassTab)
    ) {
      setSelectedClassTab(classesData[0].classId);
    }
  }, [classesData, selectedClassTab]);

  const activeClass = useMemo(() => {
    return (
      classesData.find((c) => c.classId === selectedClassTab) ??
      classesData[0] ??
      null
    );
  }, [classesData, selectedClassTab]);

  const hasCustomTracks =
    !config.watchAllInSelectedClasses && config.selectedTrackKeys.length > 0;

  if (!activeClass) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
        <p className="text-sm font-semibold text-slate-800">
          {loading ? 'Loading timetable from Shahaf...' : 'No timetable loaded yet'}
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Select at least one class in My Classes to view your weekly schedule.
        </p>
      </div>
    );
  }

  const activeMobileDay =
    activeClass.days.find((d) => d.dayIndex === mobileDayIndex) ??
    activeClass.days[0];

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {classesData.length > 1 && (
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 p-1">
              {classesData.map((cls) => (
                <button
                  key={cls.classId}
                  type="button"
                  onClick={() => setSelectedClassTab(cls.classId)}
                  dir="rtl"
                  className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    activeClass.classId === cls.classId
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cls.className}
                </button>
              ))}
            </div>
          )}

          {hasCustomTracks && (
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1 border border-slate-200">
              <button
                type="button"
                onClick={() => setOnlyMyLessons(true)}
                className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                  onlyMyLessons
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                My Lessons
              </button>
              <button
                type="button"
                onClick={() => setOnlyMyLessons(false)}
                className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                  !onlyMyLessons
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Class
              </button>
            </div>
          )}
        </div>

        {/* Week Switcher */}
        <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => onChangeWeek(weekOffset - 1)}
            disabled={weekOffset <= -2 || loading}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-40"
            aria-label="Previous week"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onChangeWeek(0)}
            className="min-h-[36px] px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            {weekOffset === 0
              ? 'This Week'
              : weekOffset > 0
                ? `+${weekOffset} Week`
                : `${weekOffset} Week`}
          </button>
          <button
            type="button"
            onClick={() => onChangeWeek(weekOffset + 1)}
            disabled={weekOffset >= 2 || loading}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-40"
            aria-label="Next week"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Mobile Day Picker + Single-Day View (< md) */}
      <div className="md:hidden space-y-3">
        <div
          className="flex items-center gap-1.5 overflow-x-auto pb-1"
          dir="rtl"
        >
          {activeClass.days.map((day) => {
            const active = activeMobileDay?.dayIndex === day.dayIndex;
            return (
              <button
                key={day.dayIndex}
                type="button"
                onClick={() => setMobileDayIndex(day.dayIndex)}
                className={`min-h-[44px] rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                {day.label}
              </button>
            );
          })}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
          {activeClass.rows.map((row) => {
            const cell = row.cells.find(
              (c) => c.dayIndex === activeMobileDay?.dayIndex
            );
            const visibleLessons = (cell?.lessons ?? []).filter((l) =>
              onlyMyLessons && hasCustomTracks ? matchesLesson(l, config) : true
            );
            const visibleChanges = (cell?.changes ?? []).filter((ch) =>
              onlyMyLessons && hasCustomTracks
                ? doesChangeAffectUser(
                    {
                      id: ch.id,
                      classId: ch.classId,
                      className: ch.className,
                      date: ch.dayLabel,
                      hour: `שיעור ${ch.hourLabel}`,
                      text: ch.text,
                      kind: ch.kind,
                    },
                    uniqueLessons,
                    config
                  )
                : true
            );

            if (visibleLessons.length === 0 && visibleChanges.length === 0) {
              return null;
            }

            return (
              <div key={row.hourIndex} className="flex items-stretch gap-3 p-4">
                <div className="w-14 shrink-0 border-r border-slate-100 pr-3 text-right">
                  <div className="text-sm font-bold text-slate-900 tabular-nums">
                    {row.hourLabel}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums leading-tight">
                    <div>{row.startTime}</div>
                    <div>{row.endTime}</div>
                  </div>
                </div>
                <div className="min-w-0 flex-1 space-y-2" dir="rtl">
                  {visibleChanges.map((ch) => {
                    const meta = formatChangeKindLabel(ch.kind);
                    return (
                      <div
                        key={ch.id}
                        className={`rounded-xl border px-3 py-2 text-xs font-semibold ${meta.badgeClasses}`}
                      >
                        <span className="opacity-75 mr-1">[{meta.shortLabel}]</span>{' '}
                        {ch.text}
                      </div>
                    );
                  })}
                  {visibleLessons.map((lesson, idx) => (
                    <div
                      key={`${lesson.key}-${idx}`}
                      className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2"
                    >
                      <div className="text-sm font-semibold text-slate-900">
                        {lesson.subject}
                        {lesson.room && (
                          <span className="font-normal text-slate-500">
                            {' '}
                            ({lesson.room})
                          </span>
                        )}
                      </div>
                      {lesson.teacher && (
                        <div className="mt-0.5 text-xs text-slate-500">
                          {lesson.teacher}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Desktop Full Week Matrix (>= md) */}
      <div className="hidden md:block rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-right" dir="rtl">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50">
                <th className="w-20 px-3 py-3 text-center text-xs font-semibold text-slate-500">
                  שעה
                </th>
                {activeClass.days.map((day) => (
                  <th
                    key={day.dayIndex}
                    className="min-w-[160px] border-r border-slate-200 px-3 py-3 text-center text-xs font-bold text-slate-800"
                  >
                    {day.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activeClass.rows.map((row) => (
                <tr key={row.hourIndex} className="align-top">
                  <td className="px-2 py-3 text-center bg-slate-50/50">
                    <div className="text-xs font-bold text-slate-900 tabular-nums">
                      {row.hourLabel}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                      {row.startTime}
                      <br />
                      {row.endTime}
                    </div>
                  </td>
                  {activeClass.days.map((day) => {
                    const cell = row.cells.find(
                      (c) => c.dayIndex === day.dayIndex
                    );
                    const visibleLessons = (cell?.lessons ?? []).filter((l) =>
                      onlyMyLessons && hasCustomTracks
                        ? matchesLesson(l, config)
                        : true
                    );
                    const visibleChanges = (cell?.changes ?? []).filter((ch) =>
                      onlyMyLessons && hasCustomTracks
                        ? doesChangeAffectUser(
                            {
                              id: ch.id,
                              classId: ch.classId,
                              className: ch.className,
                              date: ch.dayLabel,
                              hour: `שיעור ${ch.hourLabel}`,
                              text: ch.text,
                              kind: ch.kind,
                            },
                            uniqueLessons,
                            config
                          )
                        : true
                    );

                    return (
                      <td
                        key={day.dayIndex}
                        className="border-r border-slate-100 p-2 space-y-1.5"
                      >
                        {visibleChanges.map((ch) => {
                          const meta = formatChangeKindLabel(ch.kind);
                          return (
                            <div
                              key={ch.id}
                              className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold leading-snug ${meta.badgeClasses}`}
                            >
                              {ch.text}
                            </div>
                          );
                        })}
                        {visibleLessons.map((lesson, idx) => (
                          <div
                            key={`${lesson.key}-${idx}`}
                            className="rounded-lg bg-slate-50 border border-slate-200/70 px-2.5 py-1.5 text-xs"
                          >
                            <div className="font-semibold text-slate-900 leading-snug">
                              {lesson.subject}
                              {lesson.room && (
                                <span className="font-normal text-slate-500">
                                  {' '}
                                  ({lesson.room})
                                </span>
                              )}
                            </div>
                            {lesson.teacher && (
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                {lesson.teacher}
                              </div>
                            )}
                          </div>
                        ))}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
