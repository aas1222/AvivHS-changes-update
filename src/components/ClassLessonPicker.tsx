import React, { useMemo, useState } from 'react';
import { Check, Search, RefreshCw } from 'lucide-react';
import type {
  AutomationConfig,
  SchoolClass,
  UniqueLessonTrack,
} from '../types/schedule';

interface ClassLessonPickerProps {
  classes: SchoolClass[];
  uniqueLessons: UniqueLessonTrack[];
  config: AutomationConfig;
  loadingClasses: boolean;
  loadingSchedule: boolean;
  onToggleClass: (classId: string) => void;
  onToggleTrack: (trackKey: string) => void;
  onSelectAllTracks: () => void;
  onClearAllTracks: () => void;
  onToggleWatchAll: (watchAll: boolean) => void;
  onRefreshClasses: () => void;
}

export const ClassLessonPicker: React.FC<ClassLessonPickerProps> = ({
  classes,
  uniqueLessons,
  config,
  loadingClasses,
  loadingSchedule,
  onToggleClass,
  onToggleTrack,
  onSelectAllTracks,
  onClearAllTracks,
  onToggleWatchAll,
  onRefreshClasses,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState<'all' | 'י' | 'יא' | 'יב'>('all');

  const groupedClasses = useMemo(() => {
    const filtered = classes.filter((c) => {
      if (gradeFilter === 'all') return true;
      if (gradeFilter === 'י') return c.name.startsWith('י') && !c.name.startsWith('יא') && !c.name.startsWith('יב');
      if (gradeFilter === 'יא') return c.name.startsWith('יא');
      if (gradeFilter === 'יב') return c.name.startsWith('יב');
      return true;
    });
    return filtered;
  }, [classes, gradeFilter]);

  const filteredLessons = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return uniqueLessons;
    return uniqueLessons.filter(
      (l) =>
        l.subject.toLowerCase().includes(q) ||
        l.teacher.toLowerCase().includes(q) ||
        l.className.toLowerCase().includes(q)
    );
  }, [uniqueLessons, searchQuery]);

  const selectedTrackSet = useMemo(
    () => new Set(config.selectedTrackKeys),
    [config.selectedTrackKeys]
  );

  return (
    <div className="space-y-8">
      {/* Step 1: Homeroom Class Selection */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              1. Select your class
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Choose one or more homeroom classes from Aviv Raanana on Shahaf.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshClasses}
            disabled={loadingClasses}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingClasses ? 'animate-spin' : ''}`} />
            <span>Reload Classes</span>
          </button>
        </div>

        {/* Grade Segmented Filter */}
        <div className="mt-4 inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1">
          {(
            [
              { id: 'all', label: 'All Grades' },
              { id: 'י', label: 'Grade י' },
              { id: 'יא', label: 'Grade יא' },
              { id: 'יב', label: 'Grade יב' },
            ] as const
          ).map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setGradeFilter(g.id)}
              className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                gradeFilter === g.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>

        {loadingClasses && classes.length === 0 ? (
          <div className="mt-5 grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="h-11 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : groupedClasses.length === 0 ? (
          <div className="mt-5 rounded-xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
            No classes cached yet. Connect to the internet and tap Reload Classes.
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-4 sm:grid-cols-6 md:grid-cols-9 lg:grid-cols-11 gap-2">
            {groupedClasses.map((cls) => {
              const isSelected = config.selectedClassIds.includes(cls.id);
              return (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => onToggleClass(cls.id)}
                  dir="rtl"
                  className={`min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-sm font-semibold transition-colors ${
                    isSelected
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <span>{cls.name}</span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Step 2: Specific Lessons / Tracks Selection */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              2. Choose the lessons you learn
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Pick only your math, English, and elective tracks so you never get irrelevant alerts.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleWatchAll(!config.watchAllInSelectedClasses)}
              className={`min-h-[44px] rounded-xl border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                config.watchAllInSelectedClasses
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {config.watchAllInSelectedClasses
                ? 'Watching All Class Lessons'
                : 'Watch Entire Class'}
            </button>
          </div>
        </div>

        {!config.watchAllInSelectedClasses && (
          <>
            <div className="mt-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search subject or teacher..."
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onSelectAllTracks}
                  disabled={uniqueLessons.length === 0}
                  className="min-h-[44px] flex-1 sm:flex-none rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={onClearAllTracks}
                  disabled={config.selectedTrackKeys.length === 0}
                  className="min-h-[44px] flex-1 sm:flex-none rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  Clear ({config.selectedTrackKeys.length})
                </button>
              </div>
            </div>

            {config.selectedClassIds.length === 0 ? (
              <div className="mt-5 rounded-xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500">
                Select at least one homeroom class above to load its subjects and teachers.
              </div>
            ) : loadingSchedule && uniqueLessons.length === 0 ? (
              <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="h-16 rounded-xl bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : filteredLessons.length === 0 ? (
              <div className="mt-5 rounded-xl border border-dashed border-slate-200 p-8 text-center text-sm text-slate-500">
                No lessons match &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : (
              <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {filteredLessons.map((track) => {
                  const selected = selectedTrackSet.has(track.key);
                  return (
                    <button
                      key={track.key}
                      type="button"
                      onClick={() => onToggleTrack(track.key)}
                      className={`min-h-[60px] flex items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors ${
                        selected
                          ? 'border-blue-600 bg-blue-50/60'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1" dir="auto">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {track.subject}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                          <span>{track.teacher || 'Staff'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{track.className}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{track.weeklyCount}×/wk</span>
                        </div>
                      </div>
                      <div
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          selected
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white text-transparent'
                        }`}
                      >
                        <Check className="h-4 w-4" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
