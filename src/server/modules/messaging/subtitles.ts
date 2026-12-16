import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { MESSAGE_COPY, WEEKDAY_LABELS } from '@/lib/format'
import { eventDateRange } from '@/lib/events-format'
import { formatDateTime, formatTime } from '@/lib/time'

const count = (forms: string, n: number) => {
  const [one, many] = forms.split('|')
  return (n === 1 ? one : many).replace('{n}', String(n))
}

function clock(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const hour = h % 12 || 12
  return `${hour}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`
}

// Build 78 (2): per-date chat subtitle ("6 PM · N players") from the chat's
// own session start and that date's players, never the series roll-up.
const sessionClock = (startsAt: Date, timeZone: string): string =>
  formatTime(startsAt, timeZone).replace(':00 ', ' ')

export const weeklyText = (weekdays: number[], startTime: string) => `${weekdays.map((d) => WEEKDAY_LABELS[d]).join('/')} ${clock(startTime)}`

export interface EventDateSpan { startDate: string; endDate: string }

export async function groupThreadPresentation(db: Db, threadIds: string[]): Promise<{ subtitles: Map<string, string>; eventDates: Map<string, EventDateSpan> }> {
  const subtitles = new Map<string, string>()
  const eventDates = new Map<string, EventDateSpan>()
  if (!threadIds.length) return { subtitles, eventDates }
  const rows = await db.query<{ id: string; kind: string; sessionId: string | null; weekdays: number[] | null; startTime: string | null; firstAt: Date | null; sessionAt: Date | null; timezone: string | null; startDate: string | null; endDate: string | null; juniors: boolean; people: number }>(
    `SELECT c.id, c.kind, c.session_id AS "sessionId", o.repeat_weekdays AS weekdays, o.start_time::text AS "startTime", o.timezone,
       (SELECT min(s.starts_at) FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled') AS "firstAt",
       s.starts_at AS "sessionAt",
       (SELECT min(d.date)::text FROM event_days d WHERE d.event_id = c.event_id AND d.status = 'scheduled') AS "startDate",
       (SELECT max(d.date)::text FROM event_days d WHERE d.event_id = c.event_id AND d.status = 'scheduled') AS "endDate",
       COALESCE(o.audience, e.audience) = 'juniors' OR (c.kind = 'group' AND EXISTS (SELECT 1 FROM student_group_members gm JOIN players p ON p.id = gm.player_id
         WHERE gm.group_id = c.group_id AND p.guardian_user_id IS NOT NULL)) AS juniors,
       CASE c.kind
         WHEN 'offering' THEN CASE WHEN c.session_id IS NOT NULL
           THEN (SELECT count(DISTINCT b.player_id) FROM bookings b WHERE b.session_id = c.session_id AND b.status = 'confirmed')
           ELSE (SELECT count(DISTINCT b.player_id) FROM bookings b JOIN sessions s ON s.id = b.session_id
             WHERE b.offering_id = o.id AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz) END
         WHEN 'event' THEN (SELECT count(DISTINCT r.player_id) FROM event_registrations r WHERE r.event_id = c.event_id AND r.status = 'confirmed')
         ELSE (SELECT count(*) FROM student_group_members gm WHERE gm.group_id = c.group_id) END::int AS people
     FROM conversations c LEFT JOIN offerings o ON o.id = c.offering_id LEFT JOIN events e ON e.id = c.event_id
       LEFT JOIN sessions s ON s.id = c.session_id
     WHERE c.id = ANY($1::text[]) AND c.kind NOT IN ('direct', 'adult_group')`, [threadIds, businessNow()])
  for (const r of rows) {
    const who = count(r.juniors ? MESSAGE_COPY.kids : MESSAGE_COPY.players, r.people)
    if (r.kind === 'event' && r.startDate && r.endDate) {
      eventDates.set(r.id, { startDate: r.startDate, endDate: r.endDate })
      subtitles.set(r.id, eventDateRange(r.startDate, r.endDate))
    } else if (r.kind === 'offering' && r.sessionId && r.sessionAt && r.timezone) subtitles.set(r.id, `${sessionClock(r.sessionAt, r.timezone)} · ${who}`)
    else if (r.kind === 'offering' && r.weekdays?.length && r.startTime) subtitles.set(r.id, `${weeklyText(r.weekdays, r.startTime)} · ${who}`)
    else if (r.kind === 'offering' && r.firstAt && r.timezone) subtitles.set(r.id, formatDateTime(r.firstAt, r.timezone, { hour: undefined, minute: undefined }).replace(',', ''))
    else subtitles.set(r.id, who)
  }
  return { subtitles, eventDates }
}

export async function groupSubtitles(db: Db, threadIds: string[]): Promise<Map<string, string>> {
  return (await groupThreadPresentation(db, threadIds)).subtitles
}
