import { addDays, formatDateTime, zonedParts } from '@/lib/time'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import { bookingPath } from '../bookings/links'
import { enqueue } from './outbox'

interface Upcoming {
  bookingId: string
  userId: string
  title: string
  startsAt: Date
  timezone: string
  location: string | null
  playerName: string
  hoursAway: number
}

export function startsDayWord(startsAt: Date | string, timeZone: string, now = businessNow()): string {
  const day = zonedParts(new Date(startsAt), timeZone).date
  const today = zonedParts(now, timeZone).date
  if (day === today) return 'Today'
  if (day === addDays(today, 1)) return 'Tomorrow'
  return formatDateTime(startsAt, timeZone, { hour: undefined, minute: undefined })
}

export async function enqueueReminders(db: Db): Promise<number> {
  const rows = await db.query<Upcoming>(
    `SELECT b.id AS "bookingId", b.booked_by_user_id AS "userId", o.title, s.starts_at AS "startsAt", o.timezone,
       COALESCE(c.name, o.location_name) AS location, b.player_name AS "playerName",
       EXTRACT(EPOCH FROM (s.starts_at - $1::timestamptz)) / 3600 AS "hoursAway"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id
     LEFT JOIN courts c ON c.id = o.court_id
     WHERE b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > $1::timestamptz AND s.starts_at <= $1::timestamptz + interval '24 hours'`, [businessNow()])
  for (const r of rows) {
    const twoHour = r.hoursAway <= 2
    // 76-6: the session start rides in the dedupe key, so a moved lesson
    // enqueues a fresh reminder instead of colliding with the old one.
    const startIso = (r.startsAt instanceof Date ? r.startsAt : new Date(r.startsAt)).toISOString()
    await enqueue(db, {
      userId: r.userId,
      kind: twoHour ? 'reminder.2h' : 'reminder.24h',
      title: `${twoHour ? 'Soon' : startsDayWord(r.startsAt, r.timezone)}: ${r.title}`,
      body: `${r.playerName} · ${formatDateTime(r.startsAt, r.timezone)}${r.location ? ` at ${r.location}` : ''}.`,
      link: bookingPath(r.bookingId),
      dedupeKey: `${twoHour ? 'reminder2h' : 'reminder24h'}:${r.bookingId}:${startIso}`,
    })
  }
  return rows.length
}
