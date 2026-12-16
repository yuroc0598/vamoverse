import { z } from 'zod'
import { BOOKABLE_LISTED_SQL } from '../providers/setup'
import type { Db } from '../../db'
import { businessNow } from '../../business-clock'
import type { Actor } from '../users/accounts'
import { getEventRow, REG_OPEN_SQL, type EventKind, type HostRole } from './events'
import { eventFromPrices, listOptions, toEventCard, type EventCard } from './views'
import { regDaysSql } from './coverage'

const DAY_MS = 86_400_000

export const range = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  days: z.number().int().min(1).max(62).default(14),
  offsetDays: z.number().int().min(-62).max(365).default(0),
}).transform(({ from, to, days, offsetDays }) => {
  if (from && to) return { from: new Date(from), to: new Date(to) }
  const start = new Date(businessNow().getTime() - 2 * 3_600_000 + offsetDays * DAY_MS)
  return { from: start, to: new Date(start.getTime() + days * DAY_MS) }
}).refine((r) => r.to > r.from && r.to.getTime() - r.from.getTime() <= 62 * DAY_MS, 'Range must be 1–62 days')

async function cards(db: Db, ids: string[], now?: Date): Promise<EventCard[]> {
  const out: EventCard[] = []
  for (const id of ids) {
    const row = await getEventRow(db, id)
    if (row) out.push(await toEventCard(db, row, now))
  }
  return out
}

export async function hostingEvents(db: Db, actor: Actor, scope: 'upcoming' | 'past' | 'drafts', kind: EventKind | null = null, at?: Date | null): Promise<{ events: (EventCard & { role: HostRole; roleLabel: string; spotsText: string | null })[]; invites: EventCard[] }> {
  const endsAfter = at === undefined ? `d.ends_at > now()` : `d.ends_at > COALESCE($3::timestamptz, now())`
  const endsParams = at === undefined ? [actor.userId, kind] : [actor.userId, kind, at]
  const where = scope === 'drafts' ? `e.status = 'draft'`
    : scope === 'upcoming' ? `e.status = 'published' AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND ${endsAfter})`
      : `(e.status IN ('cancelled','completed') OR (e.status = 'published' AND NOT EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND ${endsAfter})))`
  const rows = await db.query<{ id: string; role: HostRole }>(
    `SELECT e.id, h.role FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted'
     WHERE ${where} AND ($2::text IS NULL OR e.kind = $2) ORDER BY (SELECT min(starts_at) FROM event_days d WHERE d.event_id = e.id) ${scope === 'past' ? 'DESC' : 'ASC'} LIMIT 100`, endsParams)
  const invites = await db.query<{ id: string }>(
    `SELECT e.id FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status IN ('invited','pending_host_approval')
     WHERE e.status IN ('draft','published') AND ($2::text IS NULL OR e.kind = $2) ORDER BY h.invited_at DESC, e.id DESC`, [actor.userId, kind])
  const list = await cards(db, rows.map((r) => r.id))
  const events = []
  for (const [i, c] of list.entries()) {
    const row = (await getEventRow(db, c.id))!
    const options = await listOptions(db, row)
    const full = options.filter((o) => o.full).map((o) => o.label)
    const open = options.filter((o) => !o.full).reduce((n, o) => n + o.seatsLeft, 0)
    const spotsText = row.status !== 'published' ? null
      : [full.length ? `${full.join(', ')} full` : null, open > 0 ? `${open} ${open === 1 ? 'spot' : 'spots'} left` : null].filter(Boolean).join(' · ') || null
    events.push({ ...c, role: rows[i].role, roleLabel: rows[i].role === 'creator' ? 'You organize' : 'Co-host', spotsText })
  }
  return { events, invites: await cards(db, invites.map((r) => r.id)) }
}

export interface EventDaySlot {
  eventId: string; dayId: string; kind: EventKind; title: string; startsAt: Date; endsAt: Date; timezone: string
  status: 'scheduled' | 'cancelled'; role: HostRole | 'attendee'; seatsTaken: number | null; locationName: string | null
  plan: string | null; planSkills: string[]; planNote: string | null
}

export async function eventSchedule(db: Db, actor: Actor, from: Date, to: Date): Promise<EventDaySlot[]> {
  return db.query<EventDaySlot>(
    `SELECT DISTINCT ON (d.id) e.id AS "eventId", d.id AS "dayId", e.kind, e.title, d.starts_at AS "startsAt", d.ends_at AS "endsAt", e.timezone,
       d.status, COALESCE(h.role, 'attendee') AS role,
       CASE WHEN h.role IS NOT NULL THEN (SELECT count(*) FROM event_registrations r2 JOIN event_options o2 ON o2.id = r2.option_id
         WHERE o2.event_id = e.id AND d.id = ANY(${regDaysSql('r2', 'o2')}) AND r2.status IN ('held','confirmed','offered','invited'))::int END AS "seatsTaken",
       COALESCE(c.name, e.location_name) AS "locationName",
       d.plan, d.plan_skills AS "planSkills", d.plan_note AS "planNote"
     FROM event_days d JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id
     LEFT JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted'
     WHERE d.starts_at >= $2 AND d.starts_at < $3 AND e.status IN ('draft','published','completed','cancelled')
       AND (h.id IS NOT NULL OR EXISTS (
         SELECT 1 FROM event_registrations r JOIN event_options o ON o.id = r.option_id LEFT JOIN players p ON p.id = r.player_id
         WHERE r.event_id = e.id AND d.id = ANY(${regDaysSql('r', 'o')}) AND r.status IN ${REG_OPEN_SQL}
           AND (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1)))
       AND (e.status <> 'draft' OR h.id IS NOT NULL)
     ORDER BY d.id, d.starts_at`, [actor.userId, from, to])
    .then((rows) => rows.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime()))
}

const FIND_EVENT_LIMIT = 30
const FIND_EVENT_PRICE_CANDIDATES = 120

export async function findEvents(db: Db, input: {
  kind?: EventKind; area?: string; query?: string
  dateFrom?: string; dateTo?: string; timeFromMinutes?: number; timeToMinutes?: number
  priceRange?: { min?: number; max?: number }
}, bound?: { at: Date; instant: Date | null }): Promise<EventCard[]> {
  const { priceRange } = input
  const rows = await db.query<{ id: string; capacity: number | null; timezone: string }>(
    `SELECT e.id, e.capacity, e.timezone FROM events e JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN courts c ON c.id = e.court_id
     CROSS JOIN LATERAL (SELECT min(d.starts_at) AS starts_at FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled') first_day
     WHERE e.status = 'published' AND e.listed AND ${BOOKABLE_LISTED_SQL('pr')}
       AND (e.signup_deadline IS NULL OR e.signup_deadline > COALESCE($9::timestamptz, now()))
       AND first_day.starts_at > COALESCE($9::timestamptz, now())
       AND ($1::text IS NULL OR e.kind = $1)
       AND ($2::text IS NULL OR pr.home_area ILIKE '%' || $2 || '%' OR c.name ILIKE '%' || $2 || '%' OR c.address ILIKE '%' || $2 || '%' OR e.location_name ILIKE '%' || $2 || '%')
       AND ($3::text IS NULL OR e.title ILIKE '%' || $3 || '%' OR u.display_name ILIKE '%' || $3 || '%' OR e.description ILIKE '%' || $3 || '%'
         OR c.name ILIKE '%' || $3 || '%' OR c.address ILIKE '%' || $3 || '%' OR e.location_name ILIKE '%' || $3 || '%')
       AND ($4::date IS NULL OR EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' AND d.date BETWEEN $4::date AND $5::date))
       AND ($6::int IS NULL OR (extract(hour FROM first_day.starts_at AT TIME ZONE e.timezone) * 60
         + extract(minute FROM first_day.starts_at AT TIME ZONE e.timezone))::int BETWEEN $6::int AND $7::int)
     ORDER BY ${priceRange ? 'first_day.starts_at, e.id' : '(SELECT min(starts_at) FROM event_days d WHERE d.event_id = e.id)'} LIMIT $8::int`,
    [input.kind ?? null, input.area || null, input.query || null, input.dateFrom ?? null, input.dateTo ?? null,
      input.timeFromMinutes ?? null, input.timeToMinutes ?? null, priceRange ? FIND_EVENT_PRICE_CANDIDATES : FIND_EVENT_LIMIT, bound?.instant ?? null])
  if (!priceRange) return cards(db, rows.map((r) => r.id), bound?.at)
  const prices = await eventFromPrices(db, rows, bound?.at)
  const { min, max } = priceRange
  const matching = rows.filter(({ id }) => {
    const cents = prices.get(id)!
    return (min === undefined || cents >= min) && (max === undefined || cents <= max)
  })
  return cards(db, matching.slice(0, FIND_EVENT_LIMIT).map((r) => r.id), bound?.at)
}

export type MyEventState = 'signedUp' | 'waitlisted' | 'invited'

export async function myEventStates(db: Db, userId: string, eventIds: string[]): Promise<Map<string, MyEventState>> {
  const states = new Map<string, MyEventState>()
  if (!eventIds.length) return states
  const regs = await db.query<{ eventId: string; signedUp: boolean }>(
    `SELECT r.event_id AS "eventId", bool_or(r.status IN ('held','confirmed')) AS "signedUp" FROM event_registrations r LEFT JOIN players p ON p.id = r.player_id
     WHERE r.event_id = ANY($1::text[]) AND r.status IN ('held','confirmed','waitlisted','offered')
       AND (r.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2) GROUP BY r.event_id`, [eventIds, userId])
  for (const r of regs) states.set(r.eventId, r.signedUp ? 'signedUp' : 'waitlisted')
  const invited = await db.query<{ eventId: string }>(
    `SELECT e.id AS "eventId" FROM unnest($1::text[]) AS e(id)
     WHERE EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = $2 AND n.kind = 'invite.event' AND (n.link = '/e/' || e.id OR n.link LIKE '/e/' || e.id || '?%'))`, [eventIds, userId])
  for (const r of invited) if (!states.has(r.eventId)) states.set(r.eventId, 'invited')
  return states
}

export async function eventCards(db: Db, providerId: string): Promise<EventCard[]> {
  const rows = await db.query<{ id: string }>(
    `SELECT e.id FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.status = 'accepted' JOIN providers pr ON pr.user_id = h.user_id
     WHERE pr.id = $1 AND e.status = 'published' AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.ends_at > $2::timestamptz)
     ORDER BY (SELECT min(starts_at) FROM event_days d WHERE d.event_id = e.id), e.id LIMIT 20`, [providerId, businessNow()])
  return cards(db, rows.map((r) => r.id))
}
