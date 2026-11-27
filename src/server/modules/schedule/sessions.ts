import { z } from 'zod'
import { addDays, zonedParts, zonedToUtc } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { isoDate, optionalText, sessionPrice, wallTime } from '../../schemas'
import { SEAT_SQL } from '../bookings/status'
import type { LevelSystem, OfferingKind, Tier } from '@/lib/format'
import type { CardTiming, PayMethod } from '@/lib/pay-methods'

export interface SessionView {
  id: string
  offeringId: string
  providerId: string
  providerUserId: string
  providerSlug: string
  providerName: string
  kind: OfferingKind
  title: string
  description: string | null
  discipline: string | null
  audience: 'adults' | 'juniors' | 'all'
  visibility: 'public' | 'clients' | 'invite'
  startsAt: Date
  endsAt: Date
  timezone: string
  capacity: number
  priceCents: number
  methods: PayMethod[]
  cardTiming: CardTiming | null
  takesCards: boolean
  acceptsCredits: boolean
  levelSystem: LevelSystem | null
  levelMin: number | null
  levelMax: number | null
  levelTiers: Tier[] | null
  status: 'scheduled' | 'cancelled' | 'completed'
  offeringStatus: 'active' | 'archived'
  started: boolean
  cancelReason: string | null
  courtStatus: 'unknown' | 'walk_up' | 'booked' | 'needs_booking'
  courtConfirmation: string | null
  locationName: string | null
  locationAddress: string | null
  locationNote: string | null
  courtBookingUrl: string | null
  courtBookingNote: string | null
  note: string | null
  seatsTaken: number
  waitlistCount: number
  requestedCount: number
  cancelWindowHours: number
  lateCancelFeePct: number
  noShowFeePct: number
}

export const SESSION_SELECT = `
  SELECT s.id, s.offering_id AS "offeringId", s.provider_id AS "providerId", pr.user_id AS "providerUserId", pr.slug AS "providerSlug",
    u.display_name AS "providerName", o.kind, o.title, o.description, o.discipline, o.audience, o.visibility,
    s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, s.capacity, s.price_cents AS "priceCents",
    o.pay_methods AS methods, o.card_timing AS "cardTiming", (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL) AS "takesCards", o.accepts_credits AS "acceptsCredits", o.level_system AS "levelSystem",
    o.level_min AS "levelMin", o.level_max AS "levelMax", o.level_tiers AS "levelTiers", s.status, o.status AS "offeringStatus", s.starts_at <= now() AS started, s.cancel_reason AS "cancelReason",
    s.court_status AS "courtStatus", s.court_confirmation AS "courtConfirmation",
    COALESCE(c.name, o.location_name) AS "locationName", c.address AS "locationAddress",
    concat_ws(' · ', c.notes, o.location_note) AS "locationNote", c.booking_url AS "courtBookingUrl",
    c.booking_note AS "courtBookingNote", s.note,
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN ${SEAT_SQL})::int AS "seatsTaken",
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'waitlisted')::int AS "waitlistCount",
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'requested')::int AS "requestedCount",
    pr.cancel_window_hours AS "cancelWindowHours", pr.late_cancel_fee_pct AS "lateCancelFeePct", pr.no_show_fee_pct AS "noShowFeePct"
  FROM sessions s
  JOIN offerings o ON o.id = s.offering_id
  JOIN providers pr ON pr.id = s.provider_id
  JOIN users u ON u.id = pr.user_id
  LEFT JOIN courts c ON c.id = o.court_id`

export const HOSTED_EVENT_DAY_SQL = (providerExpr: string, startExpr: string, endExpr: string) => `
  SELECT 1 FROM event_days d JOIN events e ON e.id = d.event_id
  JOIN event_hosts h ON h.event_id = e.id AND h.status = 'accepted' JOIN providers hp ON hp.user_id = h.user_id
  WHERE hp.id = ${providerExpr} AND e.status = 'published' AND d.status = 'scheduled' AND d.starts_at < ${endExpr} AND d.ends_at > ${startExpr}`

export async function getSession(db: Db, sessionId: string): Promise<SessionView | null> {
  return maybeOne<SessionView>(db, `${SESSION_SELECT} WHERE s.id = $1`, [sessionId])
}

export async function requireSession(db: Db, sessionId: string): Promise<SessionView> {
  const session = await getSession(db, sessionId)
  if (!session) throw fail.notFound('Session')
  return session
}

export async function requireOwnSession(db: Db, providerId: string, sessionId: string): Promise<SessionView> {
  const session = await getSession(db, sessionId)
  if (!session || session.providerId !== providerId) throw fail.notFound('Session')
  return session
}

interface SessionActions { change: boolean; cancel: boolean; rainOut: boolean }
export interface ManagedSession extends SessionView { ended: boolean; actions: SessionActions }

export async function managedSession(db: Db, providerId: string, sessionId: string): Promise<ManagedSession> {
  const session = await requireOwnSession(db, providerId, sessionId)
  const scheduled = session.status === 'scheduled'
  const ended = new Date(session.endsAt).getTime() <= Date.now()
  let laterToday = false
  if (scheduled && session.started) {
    const tz = (await maybeOne<{ tz: string }>(db, `SELECT timezone AS tz FROM providers WHERE id = $1`, [providerId]))!.tz
    const day = zonedParts(new Date(session.startsAt), tz).date
    laterToday = Boolean(await maybeOne(db,
      `SELECT 1 FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at > now() AND starts_at < $2 LIMIT 1`,
      [providerId, zonedToUtc(addDays(day, 1), '00:00', tz)]))
  }
  return {
    ...session, ended,
    actions: { change: scheduled && !session.started, cancel: scheduled && !ended, rainOut: scheduled && (!session.started || laterToday) },
  }
}

export async function listProviderSessions(db: Db, providerId: string, from: Date, to: Date): Promise<SessionView[]> {
  return db.query<SessionView>(
    `${SESSION_SELECT} WHERE s.provider_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3 ORDER BY s.starts_at`,
    [providerId, from, to])
}

export async function listPublicSessions(db: Db, providerId: string, days = 28): Promise<SessionView[]> {
  return db.query<SessionView>(
    `${SESSION_SELECT}
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND o.status = 'active' AND o.visibility = 'public'
       AND s.starts_at > now() AND s.starts_at < now() + make_interval(days => $2)
       AND NOT (s.capacity = 1 AND EXISTS (
         SELECT 1 FROM sessions s2 JOIN bookings b2 ON b2.session_id = s2.id AND b2.status IN ${SEAT_SQL}
         WHERE s2.provider_id = s.provider_id AND s2.status = 'scheduled'
           AND s2.starts_at < s.ends_at AND s2.ends_at > s.starts_at))
       AND NOT (s.capacity = 1 AND EXISTS (${HOSTED_EVENT_DAY_SQL('s.provider_id', 's.starts_at', 's.ends_at')}))
     ORDER BY s.starts_at`,
    [providerId, days])
}

export const sessionUpdateInput = z.object({
  sessionId: z.string(),
  date: isoDate.optional(),
  startTime: wallTime.optional(),
  durationMinutes: z.number().int().min(15).max(480).optional(),
  capacity: z.number().int().min(1).max(40).optional(),
  priceCents: sessionPrice.optional(),
  note: optionalText(500).optional(),
  courtStatus: z.enum(['unknown', 'walk_up', 'booked', 'needs_booking']).optional(),
  courtConfirmation: optionalText(120).optional(),
})

export async function updateSession(db: Db, providerId: string, input: z.output<typeof sessionUpdateInput>): Promise<{ session: SessionView; moved: boolean }> {
  const current = await requireOwnSession(db, providerId, input.sessionId)
  if (current.status !== 'scheduled') throw fail.conflict('This session is no longer scheduled.')
  if (current.started) throw fail.conflict('This session has started, so it can’t be changed.', { reason: 'session_started' })
  if (input.priceCents && !current.methods.length) throw fail.badRequest('Choose the ways to pay for the series first.', { reason: 'no_payment_method' })
  const local = zonedParts(new Date(current.startsAt), current.timezone)
  const startsAt = zonedToUtc(input.date ?? local.date, input.startTime ?? local.time, current.timezone)
  const duration = input.durationMinutes ?? Math.round((new Date(current.endsAt).getTime() - new Date(current.startsAt).getTime()) / 60_000)
  const endsAt = new Date(startsAt.getTime() + duration * 60_000)
  const moved = startsAt.getTime() !== new Date(current.startsAt).getTime() || endsAt.getTime() !== new Date(current.endsAt).getTime()
  if (moved && startsAt.getTime() <= Date.now()) throw fail.badRequest('Pick a time in the future.')
  if (input.capacity !== undefined && input.capacity < current.seatsTaken) {
    throw fail.conflict(`${current.seatsTaken} players are already booked; capacity can’t go below that.`)
  }
  await db.query(
    `UPDATE sessions SET starts_at = $2, ends_at = $3, capacity = COALESCE($4, capacity), price_cents = COALESCE($5, price_cents),
       note = CASE WHEN $6::boolean THEN $7 ELSE note END, court_status = COALESCE($8, court_status),
       court_confirmation = CASE WHEN $9::boolean THEN $10 ELSE court_confirmation END, detached = true, updated_at = now()
     WHERE id = $1`,
    [current.id, startsAt, endsAt, input.capacity ?? null, input.priceCents ?? null, input.note !== undefined, input.note ?? null,
      input.courtStatus ?? null, input.courtConfirmation !== undefined, input.courtConfirmation ?? null])
  return { session: (await getSession(db, current.id))!, moved }
}
