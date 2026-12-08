import { randomBytes } from 'crypto'
import { appUrl } from '../../config'
import { maybeOne, type Db } from '../../db'
import { bookingUrl } from '../bookings/links'
import { registrationUrl } from '../events/links'
import { consume } from '../../ratelimit'
import { icsText } from '../notifications/ics'
import { regDaysSql } from '../events/coverage'

export interface CalendarFeed { httpsUrl: string; webcalUrl: string; googleUrl: string; createdAt: Date }

const newToken = () => randomBytes(32).toString('base64url')

function urls(token: string, createdAt: Date): CalendarFeed {
  const httpsUrl = `${appUrl()}/api/calendar/${token}.ics`
  const webcalUrl = httpsUrl.replace(/^https?:/, 'webcal:')
  return { httpsUrl, webcalUrl, googleUrl: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`, createdAt }
}

export async function calendarFeed(db: Db, userId: string): Promise<CalendarFeed> {
  await db.query(`INSERT INTO calendar_feeds (user_id, token) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING`, [userId, newToken()])
  const row = (await maybeOne<{ token: string; createdAt: Date }>(db, `SELECT token, COALESCE(rotated_at, created_at) AS "createdAt" FROM calendar_feeds WHERE user_id = $1`, [userId]))!
  return urls(row.token, row.createdAt)
}

export async function resetCalendarFeed(db: Db, userId: string): Promise<CalendarFeed> {
  const token = newToken()
  await db.query(
    `INSERT INTO calendar_feeds (user_id, token) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET token = $2, rotated_at = now(), last_fetched_at = NULL`, [userId, token])
  return urls(token, new Date())
}

async function feedOwner(db: Db, token: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{32,}$/.test(token)) return null
  const row = await maybeOne<{ userId: string }>(db, `UPDATE calendar_feeds SET last_fetched_at = now() WHERE token = $1 RETURNING user_id AS "userId"`, [token])
  return row?.userId ?? null
}

const FEED_FETCHES_PER_HOUR = 120
const FEED_MISSES_PER_HOUR = 20

type FeedResolution = { status: 'ok'; userId: string } | { status: 'limited' } | { status: 'missing' }

export async function resolveFeedRequest(db: Db, token: string, ip: string | null): Promise<FeedResolution> {
  return limitFeedRequest(db, await feedOwner(db, token), ip)
}

export async function limitFeedRequest(db: Db, userId: string | null, ip: string | null): Promise<FeedResolution> {
  if (userId) return (await consume(db, `calendar:${userId}`, FEED_FETCHES_PER_HOUR, 3600)) ? { status: 'ok', userId } : { status: 'limited' }
  return (await consume(db, `calendar-miss:${ip ?? 'unknown'}`, FEED_MISSES_PER_HOUR, 3600)) ? { status: 'missing' } : { status: 'limited' }
}

interface Item { uid: string; title: string; startsAt: Date; endsAt: Date; cancelled: boolean; location: string | null; description: string; url: string }

const WINDOW = `BETWEEN now() - interval '30 days' AND now() + interval '180 days'`
const CANCELLED_KEEP = `interval '7 days'`

export async function feedItems(db: Db, userId: string): Promise<Item[]> {
  const items: Item[] = []
  const teaching = await db.query<{ id: string; title: string; startsAt: Date; endsAt: Date; status: string; updatedAt: Date; location: string | null; names: string | null }>(
    `SELECT s.id, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status, s.updated_at AS "updatedAt", COALESCE(c.name, o.location_name) AS location,
       (SELECT string_agg(b.player_name, ', ' ORDER BY b.player_name) FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','attended','held','offered','invited')) AS names
     FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id LEFT JOIN courts c ON c.id = o.court_id
     WHERE pr.user_id = $1 AND s.starts_at ${WINDOW}
       AND (s.status <> 'cancelled' OR s.updated_at > now() - ${CANCELLED_KEEP})
       AND (s.capacity > 1 OR EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','attended','held','offered','invited')))`, [userId])
  for (const s of teaching) {
    items.push({ uid: `session-${s.id}`, title: s.title, startsAt: s.startsAt, endsAt: s.endsAt, cancelled: s.status === 'cancelled', location: s.location,
      description: s.names ? `Booked: ${s.names}` : 'No one booked yet', url: `${appUrl()}/sessions/${s.id}` })
  }
  const hosting = await db.query<{ id: string; eventId: string; title: string; startsAt: Date; endsAt: Date; cancelled: boolean; location: string | null; signedUp: number }>(
    `SELECT d.id, e.id AS "eventId", e.title, d.starts_at AS "startsAt", d.ends_at AS "endsAt", (d.status = 'cancelled' OR e.status = 'cancelled') AS cancelled,
       COALESCE(c.name, e.location_name) AS location,
       (SELECT count(*) FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.event_id = e.id AND d.id = ANY(${regDaysSql('r', 'o')}) AND r.status = 'confirmed')::int AS "signedUp"
     FROM event_days d JOIN events e ON e.id = d.event_id JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted'
     LEFT JOIN courts c ON c.id = e.court_id
     WHERE e.status IN ('published','completed','cancelled') AND d.starts_at ${WINDOW}
       AND (d.status = 'scheduled' AND e.status <> 'cancelled' OR e.updated_at > now() - ${CANCELLED_KEEP})`, [userId])
  for (const d of hosting) {
    items.push({ uid: `eventday-${d.id}`, title: d.title, startsAt: d.startsAt, endsAt: d.endsAt, cancelled: d.cancelled, location: d.location,
      description: `${d.signedUp} signed up`, url: `${appUrl()}/events/${d.eventId}` })
  }
  const booked = await db.query<{ id: string; title: string; coach: string; player: string; startsAt: Date; endsAt: Date; cancelled: boolean; location: string | null }>(
    `SELECT b.id, o.title, u.display_name AS coach, b.player_name AS player, s.starts_at AS "startsAt", s.ends_at AS "endsAt",
       (s.status = 'cancelled' OR b.status IN ('cancelled','late_cancelled','expired','declined')) AS cancelled, COALESCE(c.name, o.location_name) AS location
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id
     JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = b.player_id LEFT JOIN courts c ON c.id = o.court_id
     WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1 AND s.starts_at ${WINDOW}
       AND b.status IN ('confirmed','attended','no_show','cancelled','late_cancelled')
       AND (b.status IN ('confirmed','attended','no_show') AND s.status <> 'cancelled' OR b.updated_at > now() - ${CANCELLED_KEEP} OR s.updated_at > now() - ${CANCELLED_KEEP})`, [userId])
  for (const b of booked) {
    items.push({ uid: `booking-${b.id}`, title: `${b.title} · ${b.coach}`, startsAt: b.startsAt, endsAt: b.endsAt, cancelled: b.cancelled, location: b.location,
      description: b.player, url: bookingUrl(b.id) })
  }
  const signedUp = await db.query<{ id: string; dayId: string; title: string; player: string; startsAt: Date; endsAt: Date; cancelled: boolean; location: string | null }>(
    `SELECT r.id, d.id AS "dayId", e.title, r.player_name AS player, d.starts_at AS "startsAt", d.ends_at AS "endsAt",
       (d.status = 'cancelled' OR e.status = 'cancelled' OR r.status <> 'confirmed') AS cancelled, COALESCE(c.name, e.location_name) AS location
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY(${regDaysSql('r', 'o')}) JOIN events e ON e.id = r.event_id
     LEFT JOIN players p ON p.id = r.player_id LEFT JOIN courts c ON c.id = e.court_id
     WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND d.starts_at ${WINDOW}
       AND r.status IN ('confirmed','cancelled','withdrawn')
       AND (r.status = 'confirmed' AND d.status = 'scheduled' AND e.status <> 'cancelled' OR r.updated_at > now() - ${CANCELLED_KEEP} OR e.updated_at > now() - ${CANCELLED_KEEP})`, [userId])
  for (const r of signedUp) {
    items.push({ uid: `signup-${r.id}-${r.dayId}`, title: r.title, startsAt: r.startsAt, endsAt: r.endsAt, cancelled: r.cancelled, location: r.location, description: r.player, url: registrationUrl(r.id) })
  }
  return items.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
}

const stamp = (date: Date | string) => new Date(date).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
function fold(line: string): string {
  const out: string[] = []
  for (let i = 0; i < line.length; i += 73) out.push((i ? ' ' : '') + line.slice(i, i + 73))
  return out.join('\r\n')
}

export function renderFeed(items: Item[], name: string): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vamoverse//Calendar feed//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(`Vamoverse · ${name}`)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H']
  const now = stamp(new Date())
  for (const i of items) {
    lines.push('BEGIN:VEVENT', `UID:${i.uid}@vamoverse.app`, `DTSTAMP:${now}`, `DTSTART:${stamp(i.startsAt)}`, `DTEND:${stamp(i.endsAt)}`,
      `SUMMARY:${icsText(`${i.cancelled ? 'Cancelled: ' : ''}${i.title}`)}`)
    if (i.location) lines.push(`LOCATION:${icsText(i.location)}`)
    lines.push(`DESCRIPTION:${icsText(`${i.description}\n${i.url}`)}`, `URL:${i.url}`, `STATUS:${i.cancelled ? 'CANCELLED' : 'CONFIRMED'}`, 'END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
