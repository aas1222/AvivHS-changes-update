import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import * as cheerio from 'cheerio';
import type {
  ChangeKind,
  ClassSchedule,
  DayColumn,
  ParsedCellChange,
  ParsedLesson,
  ScheduleResponse,
  SchoolClass,
  StructuredChangeItem,
  TimetableCell,
  TimetableRow,
  UniqueLessonTrack,
} from './src/types/schedule.ts';
import {
  getVapidPublicKey,
  removeSubscriber,
  runServerPushTick,
  sendPushNotification,
  testSubscriberWatcher,
  upsertSubscriber,
  validateSubscriptionPayload,
} from './server-push.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SHAHAF_ORIGIN = 'https://aviv.shahaf.site';
const PORT = Number(process.env.PORT) || 3000;

let cachedClasses: { items: SchoolClass[]; fetchedAt: number } | null = null;
const CLASSES_CACHE_TTL_MS = 10 * 60 * 1000;

function normalizeWhitespace(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function classifyChange(text: string, classAttr = ''): ChangeKind {
  const t = text.trim();
  if (classAttr.includes('TableFreeChange') || t.includes('ביטול')) {
    return 'cancel';
  }
  if (classAttr.includes('TableEventChange') || t.includes('סיור') || t.includes('טקס') || t.includes('אירוע')) {
    return 'event';
  }
  if (t.includes('החלפת חדר') || t.includes('חדר:') || t.includes('לחדר')) {
    return 'room_change';
  }
  if (t.includes('מילוי מקום') || t.includes('<-') || t.includes('->')) {
    return 'substitute';
  }
  if (classAttr.includes('TableFillChange')) {
    return 'substitute';
  }
  return 'other';
}

async function fetchShahafHtml(searchParams: Record<string, string>): Promise<string> {
  const url = new URL('/', SHAHAF_ORIGIN);
  for (const [k, v] of Object.entries(searchParams)) {
    url.searchParams.set(k, v);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AvivBell-ScheduleMonitor/1.0',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!res.ok) {
      throw new Error(`Shahaf responded with HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timeout);
  }
}

async function getSchoolClasses(forceRefresh = false): Promise<{ classes: SchoolClass[]; fetchedAt: string }> {
  const now = Date.now();
  if (!forceRefresh && cachedClasses && now - cachedClasses.fetchedAt < CLASSES_CACHE_TTL_MS) {
    return {
      classes: cachedClasses.items,
      fetchedAt: new Date(cachedClasses.fetchedAt).toISOString(),
    };
  }

  const html = await fetchShahafHtml({ mode: 'student' });
  const $ = cheerio.load(html);
  const items: SchoolClass[] = [];
  const seen = new Set<string>();

  $('select[name="cls"] option').each((_, el) => {
    const id = $(el).attr('value')?.trim() ?? '';
    const name = normalizeWhitespace($(el).text());
    if (/^\d{1,5}$/.test(id) && name && !seen.has(id)) {
      seen.add(id);
      items.push({ id, name });
    }
  });

  if (items.length === 0) {
    throw new Error('No classes found on Shahaf timetable page');
  }

  cachedClasses = { items, fetchedAt: now };
  return {
    classes: items,
    fetchedAt: new Date(now).toISOString(),
  };
}

function parseLessonHtml(htmlFragment: string, classId: string): ParsedLesson {
  const $frag = cheerio.load(`<div>${htmlFragment}</div>`);
  const root = $frag('div').first();
  const subject = normalizeWhitespace(root.find('b').first().text());

  // Extract raw HTML split by <br> to separate subject+room line from teacher line
  const parts = htmlFragment.split(/<br\s*\/?>/i);
  const topLineText = normalizeWhitespace(cheerio.load(`<span>${parts[0] ?? ''}</span>`).text());
  const bottomLineText = normalizeWhitespace(cheerio.load(`<span>${parts.slice(1).join(' ')}</span>`).text());

  let room = '';
  if (subject && topLineText.startsWith(subject)) {
    const remainder = normalizeWhitespace(topLineText.slice(subject.length));
    const roomMatch = remainder.match(/^\(([^)]+)\)$/);
    room = roomMatch ? normalizeWhitespace(roomMatch[1]) : remainder.replace(/^\(|\)$/g, '').trim();
  } else {
    const roomMatch = topLineText.match(/\(([^)]+)\)/);
    if (roomMatch) {
      room = normalizeWhitespace(roomMatch[1]);
    }
  }

  const finalSubject = subject || topLineText || 'שיעור';
  const teacher = bottomLineText;
  const key = `${classId}::${finalSubject}::${teacher}`;

  return {
    key,
    subject: finalSubject,
    room,
    teacher,
    rawText: normalizeWhitespace(`${topLineText} ${bottomLineText}`),
  };
}

async function fetchClassSchedule(
  classObj: SchoolClass,
  weekOffset: number
): Promise<ClassSchedule> {
  const [tableHtml, changesHtml] = await Promise.all([
    fetchShahafHtml({
      cls: classObj.id,
      tab: 'changestable',
      mode: 'student',
      week: String(weekOffset),
    }),
    fetchShahafHtml({
      cls: classObj.id,
      tab: 'changes',
      mode: 'student',
    }),
  ]);

  const $table = cheerio.load(tableHtml);
  const days: DayColumn[] = [];
  $table('table.TTTable tr')
    .first()
    .find('td.CTitle[data-day]')
    .each((_, td) => {
      const dayIndex = Number($table(td).attr('data-day'));
      const label = normalizeWhitespace($table(td).text());
      if (!Number.isNaN(dayIndex)) {
        days.push({ dayIndex, label });
      }
    });

  const dayMap = new Map(days.map((d) => [d.dayIndex, d.label]));
  const rows: TimetableRow[] = [];

  $table('table.TTTable tr')
    .slice(1)
    .each((_, tr) => {
      const $tr = $table(tr);
      const $hourCell = $tr.find('td.CName').first();
      if ($hourCell.length === 0) return;

      const times = $hourCell
        .find('.hour-time')
        .map((__, sp) => normalizeWhitespace($table(sp).text()))
        .get();
      const startTime = times[0] ?? '';
      const endTime = times[1] ?? '';

      // Hour number is the bold text before the first <br>
      const hourHtml = $hourCell.find('b').html() ?? $hourCell.html() ?? '';
      const hourLabel = normalizeWhitespace(
        cheerio.load(`<span>${hourHtml.split(/<br\s*\/?>/i)[0] ?? ''}</span>`).text()
      );
      const hourIndex = Number.parseInt(hourLabel, 10);
      if (Number.isNaN(hourIndex)) return;

      const cells: TimetableCell[] = [];
      $tr.find('td.TTCell[data-day]').each((__, td) => {
        const $td = $table(td);
        const dayIndex = Number($td.attr('data-day'));
        if (Number.isNaN(dayIndex)) return;

        const lessons: ParsedLesson[] = [];
        $td.find('div.TTLesson').each((___, lessonEl) => {
          const fragHtml = $table(lessonEl).html() ?? '';
          if (fragHtml.trim()) {
            lessons.push(parseLessonHtml(fragHtml, classObj.id));
          }
        });

        const changes: ParsedCellChange[] = [];
        $td.find('div.TTChange').each((idx, chEl) => {
          const $ch = $table(chEl);
          const text = normalizeWhitespace($ch.text());
          if (!text) return;
          const classAttr = $ch.attr('class') ?? '';
          changes.push({
            id: `${classObj.id}-w${weekOffset}-d${dayIndex}-h${hourIndex}-${idx}`,
            kind: classifyChange(text, classAttr),
            text,
            classId: classObj.id,
            className: classObj.name,
            dayIndex,
            dayLabel: dayMap.get(dayIndex) ?? `Day ${dayIndex + 1}`,
            hourIndex,
            hourLabel,
            startTime,
            endTime,
          });
        });

        cells.push({ dayIndex, lessons, changes });
      });

      rows.push({
        hourIndex,
        hourLabel,
        startTime,
        endTime,
        cells,
      });
    });

  // Parse structured list from tab=changes
  const $changes = cheerio.load(changesHtml);
  const shahafUpdatedRaw = normalizeWhitespace($changes('.UpdateDate').first().text());
  const shahafUpdatedAt = shahafUpdatedRaw
    ? shahafUpdatedRaw.replace(/^מעודכן ל:\s*/, '').trim()
    : null;

  const changesList: StructuredChangeItem[] = [];
  $changes('ul.tt-changes-list li.ChangesInfo').each((idx, li) => {
    const raw = normalizeWhitespace($changes(li).text());
    if (!raw) return;
    // Example: "14.12.2026, שיעור 1, אדלר ריס רינת, ביטול שעור"
    const match = raw.match(/^(\d{1,2}\.\d{1,2}\.\d{4}),\s*(שיעור\s*\d+),\s*(.+)$/);
    const date = match ? match[1] : '';
    const hour = match ? match[2] : '';
    const detail = match ? match[3] : raw;

    changesList.push({
      id: `list-${classObj.id}-${idx}-${raw.slice(0, 24)}`,
      classId: classObj.id,
      className: classObj.name,
      date,
      hour,
      text: detail,
      kind: classifyChange(raw),
    });
  });

  return {
    classId: classObj.id,
    className: classObj.name,
    days,
    rows,
    changesList,
    shahafUpdatedAt,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/classes', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const data = await getSchoolClasses(force);
      res.json(data);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load classes from Shahaf';
      res.status(502).json({ error: message });
    }
  });

  async function buildSchedulePayload(
    requestedIds: string[],
    weekOffset: number
  ): Promise<ScheduleResponse> {
    const { classes: allClasses } = await getSchoolClasses(false);
    const classById = new Map(allClasses.map((c) => [c.id, c]));
    const targetClasses = requestedIds
      .map((id) => classById.get(id))
      .filter((c): c is SchoolClass => Boolean(c));

    if (targetClasses.length === 0) {
      throw new Error('Requested classes not found on Shahaf');
    }

    const classesData = await Promise.all(
      targetClasses.map((cls) => fetchClassSchedule(cls, weekOffset))
    );

    const trackMap = new Map<string, UniqueLessonTrack>();
    const allChanges: StructuredChangeItem[] = [];
    const seenChangeSignatures = new Set<string>();

    let latestShahafUpdate: string | null = null;

    for (const clsData of classesData) {
      if (clsData.shahafUpdatedAt && !latestShahafUpdate) {
        latestShahafUpdate = clsData.shahafUpdatedAt;
      }

      const gridKeysByDateHour = new Set<string>();

      for (const row of clsData.rows) {
        for (const cell of row.cells) {
          for (const lesson of cell.lessons) {
            const existing = trackMap.get(lesson.key);
            if (existing) {
              existing.weeklyCount += 1;
              if (lesson.room && !existing.rooms.includes(lesson.room)) {
                existing.rooms.push(lesson.room);
              }
            } else {
              trackMap.set(lesson.key, {
                key: lesson.key,
                subject: lesson.subject,
                teacher: lesson.teacher,
                rooms: lesson.room ? [lesson.room] : [],
                classId: clsData.classId,
                className: clsData.className,
                weeklyCount: 1,
              });
            }
          }

          for (const cellCh of cell.changes) {
            const dmMatch = cellCh.dayLabel.match(/(\d{1,2}\.\d{1,2})/);
            const dm = dmMatch ? dmMatch[1] : cellCh.dayLabel;
            gridKeysByDateHour.add(`${dm}|${cellCh.hourLabel}|${cellCh.text}`);

            const sig = `grid|${cellCh.classId}|${cellCh.dayLabel}|${cellCh.hourLabel}|${cellCh.text}`;
            if (!seenChangeSignatures.has(sig)) {
              seenChangeSignatures.add(sig);
              allChanges.push({
                id: cellCh.id,
                classId: cellCh.classId,
                className: cellCh.className,
                date: cellCh.dayLabel,
                hour: `שיעור ${cellCh.hourLabel}`,
                text: cellCh.text,
                kind: cellCh.kind,
                dayLabel: cellCh.dayLabel,
                timeRange:
                  cellCh.startTime && cellCh.endTime
                    ? `${cellCh.startTime}–${cellCh.endTime}`
                    : undefined,
              });
            }
          }
        }
      }

      if (weekOffset === 0) {
        for (const ch of clsData.changesList) {
          const dmMatch = ch.date.match(/^(\d{1,2}\.\d{1,2})/);
          const dm = dmMatch ? dmMatch[1] : ch.date;
          const hrNum = ch.hour.replace(/[^\d]/g, '');
          const alreadyInGrid = Array.from(gridKeysByDateHour).some((gk) => {
            const [gDm, gHr, gText] = gk.split('|');
            if (gDm !== dm || gHr !== hrNum) return false;
            const tokens = ch.text.split(/[,\s]+/).filter((w) => w.length >= 2);
            return tokens.some((tok) => gText.includes(tok));
          });
          if (alreadyInGrid) continue;

          const sig = `list|${ch.classId}|${ch.date}|${ch.hour}|${ch.text}`;
          if (!seenChangeSignatures.has(sig)) {
            seenChangeSignatures.add(sig);
            allChanges.push(ch);
          }
        }
      }
    }

    const uniqueLessons = Array.from(trackMap.values()).sort((a, b) =>
      a.subject.localeCompare(b.subject, 'he')
    );

    return {
      weekOffset,
      fetchedAt: new Date().toISOString(),
      shahafUpdatedAt: latestShahafUpdate,
      classesData,
      uniqueLessons,
      allChanges,
    };
  }

  app.get('/api/schedule', async (req, res) => {
    try {
      const rawClasses = typeof req.query.classes === 'string' ? req.query.classes.trim() : '5';
      if (!/^\d{1,5}(,\d{1,5})*$/.test(rawClasses)) {
        res.status(400).json({ error: 'Invalid class IDs format' });
        return;
      }

      const requestedIds = Array.from(new Set(rawClasses.split(','))).slice(0, 8);
      const rawWeek = typeof req.query.week === 'string' ? Number.parseInt(req.query.week, 10) : 0;
      const weekOffset = Number.isNaN(rawWeek) ? 0 : Math.max(-4, Math.min(4, rawWeek));

      const payload = await buildSchedulePayload(requestedIds, weekOffset);
      res.json(payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch schedule from Shahaf';
      const status = message.includes('not found') ? 404 : 502;
      res.status(status).json({ error: message });
    }
  });

  // Web Push endpoints
  app.get('/api/push/vapid-public-key', (_req, res) => {
    try {
      res.json({ publicKey: getVapidPublicKey() });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load VAPID key';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/push/subscribe', (req, res) => {
    const valid = validateSubscriptionPayload(req.body);
    if (!valid) {
      res.status(400).json({ error: 'Invalid push subscription payload' });
      return;
    }
    upsertSubscriber(valid);
    res.json({ ok: true });
  });

  app.post('/api/push/unsubscribe', (req, res) => {
    const endpoint =
      req.body && typeof req.body.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Missing endpoint' });
      return;
    }
    removeSubscriber(endpoint);
    res.json({ ok: true });
  });

  app.post('/api/push/test', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const sub = body?.subscription as
      | { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
      | undefined;
    if (
      !sub ||
      typeof sub.endpoint !== 'string' ||
      typeof sub.keys?.p256dh !== 'string' ||
      typeof sub.keys?.auth !== 'string'
    ) {
      res.status(400).json({ error: 'Valid PushSubscription is required' });
      return;
    }

    const valid = validateSubscriptionPayload({
      subscription: sub,
      config: {},
    });
    if (!valid) {
      res.status(400).json({ error: 'Invalid PushSubscription endpoint' });
      return;
    }

    const title =
      typeof body?.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 120)
        : 'AvivBell Push Alert';
    const messageBody =
      typeof body?.body === 'string' && body.body.trim()
        ? body.body.trim().slice(0, 240)
        : 'Push notifications are active for your selected classes.';

    const result = await sendPushNotification(
      { endpoint: valid.endpoint, keys: valid.keys },
      { title, body: messageBody, url: '/' }
    );

    if (!result.ok) {
      res.status(result.gone ? 410 : 502).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/push/test-watcher', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    const endpoint =
      body && typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Missing subscription endpoint' });
      return;
    }

    const rawDelay =
      body && typeof body.delaySeconds === 'number' ? body.delaySeconds : 5;
    const delayMs = Math.max(0, Math.min(10, rawDelay)) * 1000;

    const result = await testSubscriberWatcher(
      endpoint,
      (classIds) => buildSchedulePayload(classIds, 0),
      delayMs
    );

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.json({
      ok: true,
      delaySeconds: result.delaySeconds,
      className: result.className,
      matchedSubject: result.matchedSubject,
      scheduledTimes: result.scheduledTimes,
    });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AvivBell server listening on http://0.0.0.0:${PORT}`);
    setInterval(() => {
      void runServerPushTick((classIds, weekOffset = 0) =>
        buildSchedulePayload(classIds, weekOffset)
      );
    }, 60_000);
  });
}

startServer();
