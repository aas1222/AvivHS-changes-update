import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  CalendarDays,
  SlidersHorizontal,
  WifiOff,
} from 'lucide-react';
import { registerSW } from 'virtual:pwa-register';
import { AutomationPanel } from './components/AutomationPanel';
import { ClassLessonPicker } from './components/ClassLessonPicker';
import { PWAInstallButton } from './components/PWAInstallButton';
import { TimetableGrid } from './components/TimetableGrid';
import { UpdatesFeed } from './components/UpdatesFeed';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import type {
  AutomationConfig,
  ChangeAlert,
  ScheduleResponse,
  SchoolClass,
} from './types/schedule';
import {
  buildChangeFingerprint,
  doesChangeAffectUser,
  doesScheduleContainDate,
  formatChangeKindLabel,
  getMatchingTracksForChange,
  getTargetDateInfo,
  isChangeOnDate,
  playAlertChime,
} from './utils/matcher';
import {
  findDueFollowingDaySlots,
  findDueScheduledSlot,
  getNextScheduledRun,
} from './utils/scheduler';
import {
  buildLessonReminderMessage,
  buildTomorrowMessage,
  getDueLessonReminders,
  getLessonStartMinutes,
  isInReminderWindow,
  lessonCheckKey,
  lessonReminderKey,
  sortCancellationsFirst,
  withoutLessonChecks,
} from './utils/reminders';
import {
  getExistingPushSubscription,
  sendServerTestPush,
  subscribeDeviceToPush,
  syncPushSubscription,
  testServerBackgroundWatcher,
  unsubscribeDeviceFromPush,
} from './utils/pushClient';
import {
  loadAlerts,
  loadCachedClasses,
  loadCachedSchedule,
  loadConfig,
  loadLastCheckedAt,
  loadSeenFingerprints,
  loadTriggeredSlots,
  saveAlerts,
  saveCachedClasses,
  saveCachedSchedule,
  saveConfig,
  saveLastCheckedAt,
  saveSeenFingerprints,
  saveTriggeredSlots,
} from './utils/storage';

type TabId = 'updates' | 'timetable' | 'classes' | 'automation';

export default function App() {
  const isOnline = useOnlineStatus();

  const [activeTab, setActiveTab] = useState<TabId>(() => {
    const cfg = loadConfig();
    if (cfg.selectedTrackKeys.length === 0 && !cfg.watchAllInSelectedClasses) {
      return 'classes';
    }
    return 'updates';
  });

  const [config, setConfig] = useState<AutomationConfig>(() => loadConfig());
  const [classes, setClasses] = useState<SchoolClass[]>(() => loadCachedClasses());
  const [schedule, setSchedule] = useState<ScheduleResponse | null>(() =>
    loadCachedSchedule()
  );
  const [alerts, setAlerts] = useState<ChangeAlert[]>(() => loadAlerts());
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(() =>
    loadLastCheckedAt()
  );

  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [loadingClasses, setLoadingClasses] = useState<boolean>(false);
  const [loadingSchedule, setLoadingSchedule] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [secondsUntilNextCheck, setSecondsUntilNextCheck] = useState<number | null>(
    null
  );
  const [nextRunLabel, setNextRunLabel] = useState<string>('08:00 & 22:00');
  const [liveToast, setLiveToast] = useState<{ title: string; body: string } | null>(
    null
  );
  const [pushSubscribed, setPushSubscribed] = useState<boolean>(false);
  const [pushBusy, setPushBusy] = useState<boolean>(false);
  const [watcherTestBusy, setWatcherTestBusy] = useState<boolean>(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<string | null>(null);

  const seenFingerprintsRef = useRef<Set<string>>(
    new Set(loadSeenFingerprints())
  );
  const triggeredSlotsRef = useRef<Set<string>>(
    new Set(loadTriggeredSlots())
  );
  const configRef = useRef(config);
  configRef.current = config;
  const pushSubscribedRef = useRef(pushSubscribed);
  pushSubscribedRef.current = pushSubscribed;

  const lessonStartsRef = useRef<number[]>(
    schedule ? getLessonStartMinutes(schedule) : []
  );

  // Register PWA Service Worker for full offline iOS/Android + Push support
  useEffect(() => {
    registerSW({ immediate: true });
    void getExistingPushSubscription().then((sub) => {
      setPushSubscribed(Boolean(sub));
    });
  }, []);

  const updateConfig = useCallback((partial: Partial<AutomationConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...partial };
      saveConfig(next);
      return next;
    });
  }, []);

  const fetchClasses = useCallback(async (forceRefresh = false) => {
    setLoadingClasses(true);
    setErrorMessage(null);
    try {
      const res = await fetch(
        `/api/classes${forceRefresh ? '?refresh=1' : ''}`
      );
      if (!res.ok) throw new Error('Could not load classes from Shahaf');
      const data = (await res.json()) as { classes: SchoolClass[] };
      setClasses(data.classes);
      saveCachedClasses(data.classes);
    } catch (err) {
      if (loadCachedClasses().length === 0) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to reach Shahaf'
        );
      }
    } finally {
      setLoadingClasses(false);
    }
  }, []);

  const notifyDevice = useCallback(
    (title: string, body: string, reminderTag?: string) => {
      setLiveToast({ title, body });
      setTimeout(() => {
        setLiveToast((current) =>
          current?.title === title && current?.body === body ? null : current
        );
      }, 5000);

      if (configRef.current.notifySound) {
        playAlertChime();
      }
      if (
        configRef.current.notifyBrowser &&
        // The server already pushes reminders to subscribed devices
        !(reminderTag && pushSubscribedRef.current) &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(title, {
            body,
            icon: '/pwa-192x192.png',
            tag: reminderTag ?? `avivbell-${Date.now()}`,
          });
        } catch {
          // Fallback to service worker notification if available on Android/iOS PWA
          if ('serviceWorker' in navigator) {
            navigator.serviceWorker.ready
              .then((reg) =>
                reg.showNotification(title, {
                  body,
                  icon: '/pwa-192x192.png',
                  tag: reminderTag,
                })
              )
              .catch(() => {});
          }
        }
      }
    },
    []
  );

  const handleEnablePush = useCallback(async () => {
    setPushBusy(true);
    setPushError(null);
    const res = await subscribeDeviceToPush(
      configRef.current,
      Array.from(seenFingerprintsRef.current)
    );
    setPushBusy(false);
    if (res.ok) {
      setPushSubscribed(true);
      updateConfig({ notifyBrowser: true });
    } else {
      setPushError(res.error || 'Could not enable push notifications');
    }
  }, [updateConfig]);

  const handleDisablePush = useCallback(async () => {
    setPushBusy(true);
    setPushError(null);
    setPushStatus(null);
    await unsubscribeDeviceFromPush();
    setPushSubscribed(false);
    setPushBusy(false);
  }, []);

  const handleTestServerWatcher = useCallback(async () => {
    setWatcherTestBusy(true);
    setPushError(null);
    setPushStatus(null);
    // Ensure server has latest config first, then trigger real server-side watcher test
    await syncPushSubscription(configRef.current, Array.from(seenFingerprintsRef.current));
    const res = await testServerBackgroundWatcher(5);
    setWatcherTestBusy(false);
    if (res.ok) {
      const target = res.className
        ? `${res.className}${res.matchedSubject ? ` · ${res.matchedSubject}` : ''}`
        : 'your schedule';
      setPushStatus(
        `Server check passed for ${target}. Close AvivBell or lock your screen now — alert arrives in ${res.delaySeconds ?? 5}s.`
      );
    } else {
      setPushError(res.error || 'Background watcher test failed');
    }
  }, []);

  // Keep server push subscription synced whenever classes, tracks, or schedule times change
  useEffect(() => {
    if (!pushSubscribed || !isOnline) return;
    void syncPushSubscription(config, Array.from(seenFingerprintsRef.current));
  }, [config, pushSubscribed, isOnline]);

  const injectTestAlert = useCallback(() => {
    const cfg = configRef.current;
    const now = new Date();
    const nowIso = now.toISOString();
    const targetClassId = cfg.selectedClassIds[0] ?? '5';
    const className =
      classes.find((c) => c.id === targetClassId)?.name ??
      schedule?.classesData.find((c) => c.classId === targetClassId)?.className ??
      'י1';

    const selectedTrack =
      schedule?.uniqueLessons.find((t) =>
        cfg.selectedTrackKeys.includes(t.key)
      ) ??
      schedule?.uniqueLessons.find((t) => t.classId === targetClassId) ??
      null;

    const subject = selectedTrack?.subject ?? 'מתמטיקה 5';
    const teacher = selectedTrack?.teacher ?? 'שטגמן עופר';
    const isCancel = alerts.length % 2 === 0;
    const kind = isCancel ? 'cancel' : 'room_change';
    const detail = isCancel
      ? `[Test] ביטול ${subject}, ${teacher}`
      : `[Test] ${teacher} -> חדר: יא4`;
    const meta = formatChangeKindLabel(kind);

    const testAlert: ChangeAlert = {
      id: `test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fingerprint: `test::${Date.now()}`,
      detectedAt: nowIso,
      classId: targetClassId,
      className,
      kind,
      title: `${meta.label} · ${className}`,
      detail,
      dateOrDay: 'בדיקה',
      hourLabel: 'שיעור 2',
      matchedTrackKeys: selectedTrack ? [selectedTrack.key] : [],
      read: false,
    };

    setAlerts((prev) => {
      const updated = [testAlert, ...prev];
      saveAlerts(updated);
      return updated;
    });

    const bodyText = `${testAlert.detail} (${testAlert.hourLabel})`;

    if (pushSubscribed && isOnline) {
      // Trigger real Web Push through Service Worker + play sound/toast in app
      setLiveToast({ title: testAlert.title, body: bodyText });
      setTimeout(() => {
        setLiveToast((current) =>
          current?.title === testAlert.title && current?.body === bodyText
            ? null
            : current
        );
      }, 5000);
      if (cfg.notifySound) {
        playAlertChime();
      }
      void sendServerTestPush(testAlert.title, bodyText).then((res) => {
        if (!res.ok) {
          notifyDevice(testAlert.title, bodyText);
        }
      });
    } else {
      notifyDevice(testAlert.title, bodyText);
    }
  }, [alerts.length, classes, isOnline, notifyDevice, pushSubscribed, schedule]);

  const runScheduleCheck = useCallback(
    async (
      targetWeek = weekOffset,
      emitNewAlerts = true,
      isFollowingDayTrigger = false
    ): Promise<boolean> => {
      const cfg = configRef.current;
      if (cfg.selectedClassIds.length === 0) return true;

      setLoadingSchedule(true);
      setErrorMessage(null);
      try {
        const params = new URLSearchParams({
          classes: cfg.selectedClassIds.join(','),
          week: String(targetWeek),
        });
        const res = await fetch(`/api/schedule?${params.toString()}`);
        if (!res.ok) {
          throw new Error('Failed to sync schedule from Shahaf');
        }
        const data = (await res.json()) as ScheduleResponse;
        setSchedule(data);

        // Cache week 0 on device for offline access
        if (targetWeek === 0) {
          saveCachedSchedule(data);
          lessonStartsRef.current = getLessonStartMinutes(data);
        }

        const now = new Date();
        const nowIso = now.toISOString();
        setLastCheckedAt(nowIso);
        saveLastCheckedAt(nowIso);

        // Compare against seen fingerprints for current week + next week if tomorrow falls in week 1
        if (targetWeek === 0) {
          const tomorrowInfo = getTargetDateInfo(now, 1);
          const extraSchedules: ScheduleResponse[] = [];

          if (!doesScheduleContainDate(data, tomorrowInfo.day, tomorrowInfo.month)) {
            try {
              const nextParams = new URLSearchParams({
                classes: cfg.selectedClassIds.join(','),
                week: '1',
              });
              const nextRes = await fetch(`/api/schedule?${nextParams.toString()}`);
              if (nextRes.ok) {
                extraSchedules.push((await nextRes.json()) as ScheduleResponse);
              }
            } catch {
              // Proceed with week 0 if week 1 is unavailable
            }
          }

          const allSchedules = [data, ...extraSchedules];
          const combinedTracks = Array.from(
            new Map(
              allSchedules.flatMap((sc) => sc.uniqueLessons.map((t) => [t.key, t] as const))
            ).values()
          );
          const combinedChanges = Array.from(
            new Map(
              allSchedules.flatMap((sc) =>
                sc.allChanges.map((ch) => [buildChangeFingerprint(ch), ch] as const)
              )
            ).values()
          );

          const matchingChanges = combinedChanges.filter((ch) =>
            doesChangeAffectUser(ch, combinedTracks, cfg)
          );

          const isFirstBaseline = seenFingerprintsRef.current.size === 0;
          const newlyDetected: ChangeAlert[] = [];

          for (const ch of matchingChanges) {
            const fp = buildChangeFingerprint(ch);
            if (!seenFingerprintsRef.current.has(fp)) {
              seenFingerprintsRef.current.add(fp);
              if (!isFirstBaseline && emitNewAlerts && cfg.enabled) {
                const matchedTracks = getMatchingTracksForChange(
                  ch,
                  combinedTracks,
                  cfg
                );
                const meta = formatChangeKindLabel(ch.kind);
                newlyDetected.push({
                  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  fingerprint: fp,
                  detectedAt: nowIso,
                  classId: ch.classId,
                  className: ch.className,
                  kind: ch.kind,
                  title: `${meta.label} · ${ch.className}`,
                  detail: ch.text,
                  dateOrDay: ch.date,
                  hourLabel: ch.hour,
                  matchedTrackKeys: matchedTracks.map((t) => t.key),
                  read: false,
                });
              }
            }
          }

          saveSeenFingerprints(Array.from(seenFingerprintsRef.current));

          const tomorrowChanges =
            isFollowingDayTrigger && emitNewAlerts && cfg.enabled
              ? matchingChanges.filter((ch) =>
                  isChangeOnDate(ch, tomorrowInfo.day, tomorrowInfo.month)
                )
              : [];

          if (newlyDetected.length > 0) {
            setAlerts((prev) => {
              const updated = [...newlyDetected, ...prev];
              saveAlerts(updated);
              return updated;
            });
          } else if (tomorrowChanges.length > 0) {
            // Surface a fresh following-day reminder alert at each followingDayTimes slot
            const first = sortCancellationsFirst(tomorrowChanges)[0];
            const matchedTracks = getMatchingTracksForChange(
              first,
              combinedTracks,
              cfg
            );
            const summaryAlert: ChangeAlert = {
              id: `tomorrow-${tomorrowInfo.dateStamp}-${Date.now()}`,
              fingerprint: `tomorrow::${tomorrowInfo.dateStamp}::${buildChangeFingerprint(first)}`,
              detectedAt: nowIso,
              classId: first.classId,
              className: first.className,
              kind: first.kind,
              title: buildTomorrowMessage(tomorrowChanges, tomorrowInfo.dateStamp).title,
              detail:
                tomorrowChanges.length === 1
                  ? first.text
                  : `${first.text} (+${tomorrowChanges.length - 1} more for tomorrow)`,
              dateOrDay: first.date,
              hourLabel: first.hour,
              matchedTrackKeys: matchedTracks.map((t) => t.key),
              read: false,
            };
            setAlerts((prev) => {
              const updated = [summaryAlert, ...prev];
              saveAlerts(updated);
              return updated;
            });
          }

          const reminded = new Set(tomorrowChanges.map(buildChangeFingerprint));
          const reminders =
            tomorrowChanges.length > 0
              ? [buildTomorrowMessage(tomorrowChanges, tomorrowInfo.dateStamp)]
              : [];

          if (emitNewAlerts && cfg.enabled) {
            const today = getTargetDateInfo(now, 0);
            const dueLessons = getDueLessonReminders(
              data,
              cfg,
              today,
              now.getHours() * 60 + now.getMinutes(),
              triggeredSlotsRef.current
            );
            for (const slot of dueLessons) {
              reminders.push(buildLessonReminderMessage(slot, today.dateStamp));
              triggeredSlotsRef.current.add(
                lessonReminderKey(today.dateStamp, slot.startTime)
              );
              slot.changes.forEach((ch) => reminded.add(buildChangeFingerprint(ch)));
            }
            saveTriggeredSlots(Array.from(triggeredSlotsRef.current));
          }

          const unannounced = newlyDetected.filter((a) => !reminded.has(a.fingerprint));
          if (unannounced.length > 0) {
            const first = unannounced[0];
            const summaryTitle =
              unannounced.length === 1
                ? `${first.title}`
                : `${unannounced.length} Schedule Updates Detected`;
            const summaryBody =
              unannounced.length === 1
                ? `${first.detail} (${first.dateOrDay} · ${first.hourLabel})`
                : `${first.detail} and ${unannounced.length - 1} more change(s)`;
            notifyDevice(summaryTitle, summaryBody);
          }
          // Last, because the toast shows only the latest message
          reminders.forEach((m) => notifyDevice(m.title, m.body, m.tag));
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Offline or unable to reach aviv.shahaf.site'
        );
        return false;
      } finally {
        setLoadingSchedule(false);
      }
      return true;
    },
    [weekOffset, notifyDevice]
  );

  // Initial load when online
  useEffect(() => {
    if (isOnline) {
      fetchClasses(false);
      if (config.selectedClassIds.length > 0) {
        runScheduleCheck(0, false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Evaluate scheduled daily slots (08:00, 22:00, custom) + following-day slots (default 20:00)
  // + reminders before cancelled lessons + interval timer
  const evaluateScheduleAndTrigger = useCallback(
    (allowCatchUp: boolean) => {
      const cfg = configRef.current;
      if (!cfg.enabled || !navigator.onLine) return;

      const now = new Date();
      let shouldRunRegular = false;
      let shouldRunFollowingDay = false;

      if (cfg.scheduleMode === 'scheduled' || cfg.scheduleMode === 'both') {
        const dueSlot = findDueScheduledSlot(
          now,
          cfg,
          triggeredSlotsRef.current,
          allowCatchUp
        );
        if (dueSlot) {
          triggeredSlotsRef.current.add(dueSlot);
          saveTriggeredSlots(Array.from(triggeredSlotsRef.current));
          shouldRunRegular = true;
        }
      }

      if (cfg.scheduleMode === 'interval' || cfg.scheduleMode === 'both') {
        const lastIso = loadLastCheckedAt();
        const elapsedMs = lastIso
          ? now.getTime() - new Date(lastIso).getTime()
          : Infinity;
        if (elapsedMs >= Math.max(1, cfg.intervalMinutes) * 60 * 1000) {
          shouldRunRegular = true;
        }
      }

      const dueTomorrowSlots = findDueFollowingDaySlots(
        now,
        cfg,
        triggeredSlotsRef.current,
        allowCatchUp
      );
      if (dueTomorrowSlots.length > 0) {
        dueTomorrowSlots.forEach((key) => triggeredSlotsRef.current.add(key));
        saveTriggeredSlots(Array.from(triggeredSlotsRef.current));
        shouldRunFollowingDay = true;
      }

      // Refresh the timetable once per lesson hour when its reminder time arrives
      const today = getTargetDateInfo(now, 0);
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const lessonChecks =
        cfg.notifyBeforeLesson && cfg.activeDays.includes(today.dayOfWeek)
          ? lessonStartsRef.current
              .filter((start) =>
                isInReminderWindow(start, nowMinutes, cfg.beforeLessonMinutes)
              )
              .map((start) => lessonCheckKey(today.dateStamp, start))
              .filter((key) => !triggeredSlotsRef.current.has(key))
          : [];
      if (lessonChecks.length > 0) {
        lessonChecks.forEach((key) => triggeredSlotsRef.current.add(key));
        saveTriggeredSlots(Array.from(triggeredSlotsRef.current));
      }

      if (shouldRunRegular || shouldRunFollowingDay || lessonChecks.length > 0) {
        void runScheduleCheck(0, true, shouldRunFollowingDay).then((ok) => {
          if (ok || lessonChecks.length === 0) return;
          // Shahaf was unreachable: allow another attempt in a minute
          setTimeout(() => {
            lessonChecks.forEach((key) => triggeredSlotsRef.current.delete(key));
          }, 60_000);
        });
      }
    },
    [runScheduleCheck]
  );

  useEffect(() => {
    if (!config.enabled) {
      setSecondsUntilNextCheck(null);
      setNextRunLabel('Paused');
      return;
    }

    const updateCountdown = () => {
      const now = new Date();
      const { nextDate, label } = getNextScheduledRun(
        now,
        configRef.current,
        loadLastCheckedAt()
      );
      setNextRunLabel(label);
      if (nextDate) {
        const diffSec = Math.max(
          0,
          Math.ceil((nextDate.getTime() - now.getTime()) / 1000)
        );
        setSecondsUntilNextCheck(diffSec);
      } else {
        setSecondsUntilNextCheck(null);
      }
    };

    // Check immediately on enable (with catch-up if configured)
    evaluateScheduleAndTrigger(true);
    updateCountdown();

    const tick = setInterval(() => {
      evaluateScheduleAndTrigger(false);
      updateCountdown();
    }, 1000);

    return () => clearInterval(tick);
  }, [
    config.enabled,
    config.scheduleMode,
    config.scheduledTimes,
    config.notifyFollowingDay,
    config.followingDayTimes,
    config.notifyBeforeLesson,
    config.beforeLessonMinutes,
    config.activeDays,
    config.intervalMinutes,
    config.catchUpOnResume,
    evaluateScheduleAndTrigger,
  ]);

  // Check today's lessons again once the user has finished changing what to watch
  const settingsChanged = useRef(false);
  useEffect(() => {
    if (!settingsChanged.current) {
      settingsChanged.current = true;
      return;
    }
    const timer = setTimeout(() => {
      triggeredSlotsRef.current = new Set(withoutLessonChecks(triggeredSlotsRef.current));
      saveTriggeredSlots(Array.from(triggeredSlotsRef.current));
    }, 3000);
    return () => clearTimeout(timer);
  }, [
    config.selectedClassIds,
    config.selectedTrackKeys,
    config.watchAllInSelectedClasses,
    config.activeDays,
    config.notifyBeforeLesson,
    config.beforeLessonMinutes,
  ]);

  // Auto-sync missed scheduled slots on app resume / reconnection on iOS & Android
  useEffect(() => {
    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        evaluateScheduleAndTrigger(true);
      }
    };
    const handleOnlineSync = () => {
      evaluateScheduleAndTrigger(true);
    };
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('online', handleOnlineSync);
    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('online', handleOnlineSync);
    };
  }, [evaluateScheduleAndTrigger]);

  // Refetch when selected classes change while online
  const prevClassesKey = useRef(config.selectedClassIds.join(','));
  useEffect(() => {
    const nextKey = config.selectedClassIds.join(',');
    if (nextKey !== prevClassesKey.current) {
      prevClassesKey.current = nextKey;
      if (config.selectedClassIds.length > 0 && isOnline) {
        runScheduleCheck(weekOffset, false);
      }
    }
  }, [config.selectedClassIds, isOnline, weekOffset, runScheduleCheck]);

  const handleToggleClass = (classId: string) => {
    const exists = config.selectedClassIds.includes(classId);
    const nextIds = exists
      ? config.selectedClassIds.filter((id) => id !== classId)
      : [...config.selectedClassIds, classId];
    updateConfig({ selectedClassIds: nextIds });
  };

  const handleToggleTrack = (trackKey: string) => {
    const exists = config.selectedTrackKeys.includes(trackKey);
    const nextKeys = exists
      ? config.selectedTrackKeys.filter((k) => k !== trackKey)
      : [...config.selectedTrackKeys, trackKey];
    updateConfig({ selectedTrackKeys: nextKeys, watchAllInSelectedClasses: false });
  };

  const handleSelectAllTracks = () => {
    const allKeys = (schedule?.uniqueLessons ?? []).map((l) => l.key);
    updateConfig({ selectedTrackKeys: allKeys });
  };

  const handleClearAllTracks = () => {
    updateConfig({ selectedTrackKeys: [] });
  };

  const handleChangeWeek = (nextWeek: number) => {
    setWeekOffset(nextWeek);
    runScheduleCheck(nextWeek, false);
  };

  const unreadAlertsCount = useMemo(
    () => alerts.filter((a) => !a.read).length,
    [alerts]
  );

  const matchingChangesCount = useMemo(() => {
    if (!schedule) return 0;
    return schedule.allChanges.filter((ch) =>
      doesChangeAffectUser(ch, schedule.uniqueLessons, config)
    ).length;
  }, [schedule, config]);

  const navItems: { id: TabId; label: string; mobileLabel: string; icon: React.ReactNode; badge?: number }[] = [
    {
      id: 'updates',
      label: 'Updates',
      mobileLabel: 'Updates',
      icon: <Bell className="h-5 w-5" />,
      badge: unreadAlertsCount > 0 ? unreadAlertsCount : matchingChangesCount,
    },
    {
      id: 'timetable',
      label: 'Timetable',
      mobileLabel: 'Schedule',
      icon: <CalendarDays className="h-5 w-5" />,
    },
    {
      id: 'classes',
      label: 'My Classes',
      mobileLabel: 'Classes',
      icon: <BookOpen className="h-5 w-5" />,
    },
    {
      id: 'automation',
      label: 'Automation',
      mobileLabel: 'Automate',
      icon: <SlidersHorizontal className="h-5 w-5" />,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-24 md:pb-12">
      {/* Top Bar Contract (Desktop 3-Zone + Compact Mobile Header) */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur-md pt-safe">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('updates')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            AvivBell
          </button>

          {/* Zone 2: Desktop Single-Line Nav Links */}
          <nav className="hidden md:flex items-center gap-6" aria-label="Primary">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-1 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-blue-600'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="ml-1.5 font-mono text-xs tabular-nums text-slate-500">
                      ({item.badge})
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            <div className="sm:hidden">
              <PWAInstallButton />
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('automation')}
              className={`hidden sm:inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                config.enabled
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                  : 'bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              {config.enabled ? 'Automation On' : 'Start Automation'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 sm:px-6 pt-5 sm:pt-7">
        {/* Clean Page Header & Context Metadata (Unboxed text with middot separators) */}
        <div className="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              {activeTab === 'updates' && 'Schedule Updates'}
              {activeTab === 'timetable' && 'Weekly Timetable'}
              {activeTab === 'classes' && 'Classes & Lessons'}
              {activeTab === 'automation' && 'Automation Settings'}
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>Aviv Raanana · Shahaf</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {config.selectedClassIds.length} class(es) selected
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {config.watchAllInSelectedClasses
                  ? 'All lessons watched'
                  : `${config.selectedTrackKeys.length} lesson(s) tracked`}
              </span>
              {schedule?.shahafUpdatedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span dir="auto">Updated {schedule.shahafUpdatedAt}</span>
                </>
              )}
            </div>
          </div>
          <div className="hidden sm:block shrink-0">
            <PWAInstallButton />
          </div>
        </div>

        {/* Non-blocking error notice if network fails */}
        {errorMessage && (
          <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
            {errorMessage} — Showing cached on-device schedule data.
          </div>
        )}

        {/* Tab Views */}
        {activeTab === 'updates' && (
          <UpdatesFeed
            allChanges={schedule?.allChanges ?? []}
            uniqueLessons={schedule?.uniqueLessons ?? []}
            alerts={alerts}
            config={config}
            loading={loadingSchedule}
            onMarkAllAlertsRead={() => {
              const next = alerts.map((a) => ({ ...a, read: true }));
              setAlerts(next);
              saveAlerts(next);
            }}
            onClearAlerts={() => {
              setAlerts([]);
              saveAlerts([]);
            }}
            onCheckNow={() => runScheduleCheck(0, true)}
            onGoToClasses={() => setActiveTab('classes')}
            onInjectTestAlert={injectTestAlert}
          />
        )}

        {activeTab === 'timetable' && (
          <TimetableGrid
            classesData={schedule?.classesData ?? []}
            uniqueLessons={schedule?.uniqueLessons ?? []}
            config={config}
            weekOffset={weekOffset}
            loading={loadingSchedule}
            onChangeWeek={handleChangeWeek}
          />
        )}

        {activeTab === 'classes' && (
          <ClassLessonPicker
            classes={classes}
            uniqueLessons={schedule?.uniqueLessons ?? []}
            config={config}
            loadingClasses={loadingClasses}
            loadingSchedule={loadingSchedule}
            onToggleClass={handleToggleClass}
            onToggleTrack={handleToggleTrack}
            onSelectAllTracks={handleSelectAllTracks}
            onClearAllTracks={handleClearAllTracks}
            onToggleWatchAll={(watchAll) =>
              updateConfig({ watchAllInSelectedClasses: watchAll })
            }
            onRefreshClasses={() => fetchClasses(true)}
          />
        )}

        {activeTab === 'automation' && (
          <AutomationPanel
            config={config}
            isOnline={isOnline}
            isChecking={loadingSchedule}
            lastCheckedAt={lastCheckedAt}
            shahafUpdatedAt={schedule?.shahafUpdatedAt ?? null}
            nextRunLabel={nextRunLabel}
            secondsUntilNextCheck={secondsUntilNextCheck}
            pushSubscribed={pushSubscribed}
            pushBusy={pushBusy}
            watcherTestBusy={watcherTestBusy}
            pushError={pushError}
            pushStatus={pushStatus}
            onUpdateConfig={updateConfig}
            onCheckNow={() => runScheduleCheck(0, true)}
            onInjectTestAlert={injectTestAlert}
            onTestServerWatcher={handleTestServerWatcher}
            onEnablePush={handleEnablePush}
            onDisablePush={handleDisablePush}
          />
        )}
      </main>

      {/* Live In-App Alert Toast */}
      {liveToast && (
        <div
          role="status"
          className="fixed top-16 right-4 left-4 sm:left-auto sm:w-96 z-50 rounded-2xl border border-slate-200 bg-slate-900 px-4 py-3.5 text-white shadow-xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-bold text-blue-300" dir="auto">
                {liveToast.title}
              </div>
              <div className="mt-0.5 text-xs text-slate-100 leading-snug" dir="auto">
                {liveToast.body}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLiveToast(null)}
              className="text-xs font-semibold text-slate-400 hover:text-white shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Non-intrusive Offline Mode Banner */}
      {!isOnline && (
        <div className="fixed bottom-20 md:bottom-4 left-4 z-40 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg">
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Offline Mode — Using cached schedule</span>
        </div>
      )}

      {/* Mobile Bottom Thumb-Zone Navigation Bar (< md) */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe"
        aria-label="Mobile navigation"
      >
        <div className="grid grid-cols-4 h-16 items-center">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex h-full flex-col items-center justify-center gap-1 transition-colors ${
                  active ? 'text-blue-600' : 'text-slate-500'
                }`}
              >
                <div className="relative">
                  {item.icon}
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="absolute -right-2.5 -top-1 min-w-[16px] rounded-full bg-blue-600 px-1 text-center font-mono text-[10px] font-bold leading-4 text-white tabular-nums">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
