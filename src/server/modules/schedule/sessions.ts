import { z } from 'zod'
import { addDays, formatDateTime, todayIn, zonedParts, zonedToUtc } from '@/lib/time'
import { coachSeatsLabel, ERROR_REASONS, MOVE_COPY, queueText, ROSTER_STATUS_LABELS, SERIES_GAP_COPY, SESSION_STATUS_COPY } from '@/lib/format'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { isoDate, optionalText, sessionPrice, wallTime } from '../../schemas'
import { OPEN_SQL, OPEN_STATUSES, SEAT_SQL } from '../bookings/status'
import { businessNow } from '../../business-clock'
import { inviteText, sessionWho } from './series-status'
import { generateSessions, getOffering, requireOwnOffering } from './offerings'
import { GENERATION_HORIZON_DAYS } from './recurrence'
import { getCourt } from '../providers/courts'
import { cancelConfirmText, rainOutConfirmText } from '../bookings/confirm-texts'
import type { LevelSystem, OfferingKind, Tier } from '@/lib/format'
import { focusView, sessionFocus, type EditableFocus } from '../progress/progress'
import { formatPhone } from '@/lib/phone'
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
  oneTime: boolean
  offeringStatus: 'active' | 'archived'
  started: boolean
  cancelReason: string | null
  courtStatus: 'unknown' | 'walk_up' | 'booked' | 'needs_booking'
  courtConfirmation: string | null
  // Build 83 C14: per-date court override (null = inherit the offering court).
  courtId: string | null
  locationName: string | null
  locationAddress: string | null
  locationNote: string | null
  courtBookingUrl: string | null
  courtBookingNote: string | null
  note: string | null
  seatsTaken: number
  waitlistCount: number
  requestedCount: number
  invitedCount: number
  eventId: string | null
  optionId: string | null
  eventTitle: string | null
  cancelWindowHours: number
  lateCancelFeePct: number
  noShowFeePct: number
}

export const SESSION_SELECT = `
  SELECT s.id, s.offering_id AS "offeringId", s.provider_id AS "providerId", pr.user_id AS "providerUserId", pr.slug AS "providerSlug",
    u.display_name AS "providerName", o.kind, o.title, o.description, o.discipline, o.audience, o.visibility,
    s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, s.capacity, s.price_cents AS "priceCents",
    o.pay_methods AS methods, o.card_timing AS "cardTiming", (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL) AS "takesCards", o.accepts_credits AS "acceptsCredits", o.level_system AS "levelSystem",
    o.level_min AS "levelMin", o.level_max AS "levelMax", o.level_tiers AS "levelTiers", s.status, (o.repeat_weekdays IS NULL AND o.slots_per_day = 1) AS "oneTime", o.status AS "offeringStatus", s.starts_at <= now() AS started, s.cancel_reason AS "cancelReason",
    s.court_status AS "courtStatus", s.court_confirmation AS "courtConfirmation",
    s.court_id AS "courtId",
    COALESCE(sc.name, c.name, o.location_name) AS "locationName", COALESCE(sc.address, c.address) AS "locationAddress",
    concat_ws(' · ', sc.notes, c.notes, o.location_note) AS "locationNote", COALESCE(sc.booking_url, c.booking_url) AS "courtBookingUrl",
    CASE WHEN o.visibility = 'invite' THEN NULL ELSE COALESCE(sc.booking_note, c.booking_note) END AS "courtBookingNote", s.note,
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN ${SEAT_SQL})::int AS "seatsTaken",
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'waitlisted')::int AS "waitlistCount",
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'requested')::int AS "requestedCount",
    (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'invited')::int AS "invitedCount",
    pr.cancel_window_hours AS "cancelWindowHours", pr.late_cancel_fee_pct AS "lateCancelFeePct", pr.no_show_fee_pct AS "noShowFeePct",
    NULL AS "eventId", NULL AS "optionId", NULL AS "eventTitle"
  FROM sessions s
  JOIN offerings o ON o.id = s.offering_id
  JOIN providers pr ON pr.id = s.provider_id
  JOIN users u ON u.id = pr.user_id
  LEFT JOIN courts c ON c.id = o.court_id
  LEFT JOIN courts sc ON sc.id = s.court_id`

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

interface SessionActions { change: boolean; cancel: boolean; rainOut: boolean; addStudent: boolean; addEveryWeek: boolean; editSeries: boolean }
export interface SessionInvitee { bookingId: string | null; inviteId: string | null; name: string; kid: string | null; phone: string | null }

export async function sessionInvitees(db: Db, sessionIds: string[]): Promise<Map<string, SessionInvitee[]>> {
  const out = new Map<string, SessionInvitee[]>()
  if (!sessionIds.length) return out
  const first = (n: string) => n.trim().split(/\s+/)[0] || n
  for (const r of await db.query<{ sessionId: string; bookingId: string; playerName: string; guardian: string | null; booker: string }>(
    `SELECT b.session_id AS "sessionId", b.id AS "bookingId", b.player_name AS "playerName",
       p.guardian_user_id AS guardian, u.display_name AS booker
     FROM bookings b LEFT JOIN players p ON p.id = b.player_id JOIN users u ON u.id = b.booked_by_user_id
     WHERE b.session_id = ANY($1::text[]) AND b.status = 'invited'`, [sessionIds])) {
    const list = out.get(r.sessionId) ?? []
    list.push({ bookingId: r.bookingId, inviteId: null, name: first(r.guardian ? r.booker : r.playerName), kid: r.guardian ? first(r.playerName) : null, phone: null })
    out.set(r.sessionId, list)
  }
  // Pending phone invites are offering-level: surface them once, on the offering's
  // next upcoming session in this set, so the waiting state shows on one row.
  const now = businessNow().getTime()
  const rows = await db.query<{ offeringId: string; sessionId: string; startsAt: Date; phone: string; inviteId: string }>(
    `SELECT s.offering_id AS "offeringId", s.id AS "sessionId", s.starts_at AS "startsAt", i.phone, i.id AS "inviteId"
     FROM sessions s JOIN offering_phone_invites w ON w.offering_id = s.offering_id
     JOIN client_invites i ON i.id = w.invite_id
     WHERE s.id = ANY($1::text[]) AND w.delivered_at IS NULL AND s.status = 'scheduled'
     ORDER BY s.offering_id, s.starts_at`, [sessionIds])
  const phones = new Map<string, Map<string, string>>()
  const firstSession = new Map<string, string>()
  for (const r of rows) {
    if (!phones.has(r.offeringId)) phones.set(r.offeringId, new Map())
    phones.get(r.offeringId)!.set(r.phone, r.inviteId)
    if (!firstSession.has(r.offeringId) && new Date(r.startsAt).getTime() > now) firstSession.set(r.offeringId, r.sessionId)
  }
  for (const [offeringId, byPhone] of phones) {
    const target = firstSession.get(offeringId)
    if (!target) continue
    const list = out.get(target) ?? []
    for (const [phone, inviteId] of byPhone) list.push({ bookingId: null, inviteId, name: '', kid: null, phone: formatPhone(phone) })
    out.set(target, list)
  }
  return out
}

export interface ManagedSession extends SessionView { ended: boolean; invitees: SessionInvitee[]; isInvite: boolean; seatsText: string; queueText: string | null; whoText: string | null; inviteText: string | null; cancelConfirm: string | null; rainOutConfirm: string | null; focus: EditableFocus | null; actions: SessionActions;
  // Build 83 C: replies to the latest coach move (rev = newest moved_at ISO).
  changeCounts: { rev: string | null; pending: number; accepted: number; declined: number } }

export async function managedSession(db: Db, providerId: string, sessionId: string): Promise<ManagedSession> {
  const owned = await getSession(db, sessionId).catch(() => null)
  if (!owned || owned.providerId !== providerId) {
    const day = await managedEventDay(db, providerId, sessionId)
    if (day) return day
  }
  const session = await requireOwnSession(db, providerId, sessionId)
  const at = businessNow()
  const started = new Date(session.startsAt).getTime() <= at.getTime()
  const scheduled = session.status === 'scheduled'
  const ended = new Date(session.endsAt).getTime() <= at.getTime()
  let laterToday = false
  if (scheduled && started) {
    const tz = (await maybeOne<{ tz: string }>(db, `SELECT timezone AS tz FROM providers WHERE id = $1`, [providerId]))!.tz
    const day = zonedParts(new Date(session.startsAt), tz).date
    laterToday = Boolean(await maybeOne(db,
      `SELECT 1 FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at > $3::timestamptz AND starts_at < $2 LIMIT 1`,
      [providerId, zonedToUtc(addDays(day, 1), '00:00', tz), at]))
  }
  const rainOut = scheduled && (!started || laterToday)
  const tz = (await maybeOne<{ tz: string }>(db, `SELECT timezone AS tz FROM providers WHERE id = $1`, [providerId]))!.tz
  const dayText = formatDateTime(session.startsAt, tz, { hour: undefined, minute: undefined })
  const date = zonedParts(new Date(session.startsAt), tz).date
  const dayIds = rainOut ? (await db.query<{ id: string }>(
    `SELECT id FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at >= $2 AND starts_at < $3 AND starts_at > $4::timestamptz ORDER BY starts_at`,
    [providerId, zonedToUtc(date, '00:00', tz), zonedToUtc(addDays(date, 1), '00:00', tz), at])).map((r) => r.id) : []
  const stopped = session.offeringStatus !== 'active'
  const names = stopped && session.seatsTaken ? (await maybeOne<{ names: string }>(db, `SELECT string_agg(player_name, ', ' ORDER BY created_at, id) AS names FROM bookings WHERE session_id = $1 AND status IN ('held','confirmed','offered','attended')`, [sessionId]))?.names ?? null : null
  const invitees = (await sessionInvitees(db, [sessionId])).get(sessionId) ?? []
  const changes = await db.query<{ rev: Date | null; pending: number; accepted: number; declined: number }>(
    `SELECT max(b.moved_at) AS rev,
       count(*) FILTER (WHERE b.moved_at IS NOT NULL AND b.move_answered_at IS NULL AND b.status = ANY($2))::int AS pending,
       count(*) FILTER (WHERE b.moved_at IS NOT NULL AND b.move_answered_at IS NOT NULL AND b.status = ANY($2))::int AS accepted,
       count(*) FILTER (WHERE b.move_declined_at IS NOT NULL)::int AS declined
     FROM bookings b WHERE b.session_id = $1 AND (b.moved_at IS NOT NULL OR b.move_declined_at IS NOT NULL)`, [sessionId, OPEN_STATUSES])
  const changeCounts = { rev: changes[0]?.rev ? changes[0].rev.toISOString() : null, pending: changes[0]?.pending ?? 0, accepted: changes[0]?.accepted ?? 0, declined: changes[0]?.declined ?? 0 }
  return {
    ...session, started, ended, invitees, isInvite: invitees.length > 0, changeCounts, seatsText: session.status === 'cancelled' ? SESSION_STATUS_COPY.cancelled : stopped ? (names ? SERIES_GAP_COPY.stoppedBooked.replace('{names}', names) : SERIES_GAP_COPY.stoppedSeats) : coachSeatsLabel(session.seatsTaken, session.capacity, session.waitlistCount, session.invitedCount), queueText: queueText(session.waitlistCount, session.requestedCount), rainOutConfirm: rainOut ? await rainOutConfirmText(db, dayIds, dayText, session.started) : null, whoText: (await sessionWho(db, [sessionId])).get(sessionId) ?? null, inviteText: scheduled ? await inviteText(db, { sessionId }) : null,
    cancelConfirm: scheduled && !ended ? await cancelConfirmText(db, session) : null,
    focus: session.kind === 'hitting' ? null : { ...focusView((await sessionFocus(db, [sessionId])).get(sessionId) ?? []), canEdit: true },
    actions: {
      change: scheduled && !started, cancel: scheduled && !ended, rainOut: scheduled && (!started || laterToday),
      addStudent: scheduled && !started && session.seatsTaken < session.capacity && !stopped, addEveryWeek: !session.oneTime && !stopped, editSeries: !stopped,
    },
  }
}

export async function listProviderSessions(db: Db, providerId: string, from: Date, to: Date): Promise<SessionView[]> {
  return db.query<SessionView>(
    `${SESSION_SELECT} WHERE s.provider_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3 ORDER BY s.starts_at, s.id`,
    [providerId, from, to])
}

export async function listOfferingSessions(db: Db, offeringId: string): Promise<(SessionView & { whoText: string | null; statusLabel: string | null })[]> {
  const rows = await db.query<SessionView>(`${SESSION_SELECT} WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.ends_at > $2::timestamptz ORDER BY s.starts_at`, [offeringId, businessNow()])
  const who = await sessionWho(db, rows.map((r) => r.id))
  return rows.map((r) => ({ ...r, whoText: who.get(r.id) ?? null, statusLabel: sessionStatusLabel(r) }))
}

function sessionStatusLabel(s: Pick<SessionView, 'seatsTaken' | 'invitedCount' | 'offeringStatus' | 'status'>): string | null {
  if (s.status === 'cancelled') return SESSION_STATUS_COPY.cancelled
  if (s.offeringStatus !== 'active') return SERIES_GAP_COPY.stoppedSeats
  // Invited holds count toward seatsTaken (77-2) but are not confirmed:
  // only confirmed holds read as Booked.
  const confirmed = s.seatsTaken - s.invitedCount
  if (s.invitedCount && !confirmed) return ROSTER_STATUS_LABELS.invited.label
  return confirmed ? ROSTER_STATUS_LABELS.confirmed.label : null
}

export const COACH_FREE_SQL = `NOT (s.capacity = 1 AND EXISTS (
         SELECT 1 FROM sessions s2 JOIN bookings b2 ON b2.session_id = s2.id AND b2.status IN ${SEAT_SQL}
         WHERE s2.provider_id = s.provider_id AND s2.id <> s.id AND s2.status = 'scheduled'
           AND s2.starts_at < s.ends_at AND s2.ends_at > s.starts_at))
       AND NOT (s.capacity = 1 AND EXISTS (${HOSTED_EVENT_DAY_SQL('s.provider_id', 's.starts_at', 's.ends_at')}))`

export interface EventDaySession {
  dayId: string; eventId: string; optionId: string | null; eventTitle: string; startsAt: Date; endsAt: Date
}

// Event-day resolution for sessions.get: the shell holds camp-day ids (thread
// nextOccurrenceSessionId) and needs the event mapping. Days carry no option
// scope, so optionId is always null; option scope comes from the registration.
export async function managedEventDay(db: Db, providerId: string, dayId: string): Promise<ManagedSession | null> {
  const [row] = await db.query<{
    dayId: string; eventId: string; title: string; description: string | null; audience: 'adults' | 'juniors' | 'all';
    timezone: string; locationName: string | null; locationAddress: string | null; locationNote: string | null;
    methods: PayMethod[]; capacity: number | null; dayStatus: string; cancelReason: string | null;
    startsAt: Date; endsAt: Date; providerUserId: string; providerSlug: string; providerName: string; taken: number;
  }>(
    `SELECT d.id AS "dayId", e.id AS "eventId", e.title, e.description, e.audience, e.timezone,
       COALESCE(c.name, e.location_name) AS "locationName", c.address AS "locationAddress",
       NULLIF(concat_ws(' · ', c.notes, e.location_note), '') AS "locationNote",
       e.pay_methods AS methods, e.capacity, d.status AS "dayStatus", d.cancel_reason AS "cancelReason",
       d.starts_at AS "startsAt", d.ends_at AS "endsAt",
       pr.user_id AS "providerUserId", pr.slug AS "providerSlug", u.display_name AS "providerName",
       (SELECT count(*) FROM event_registrations r WHERE r.event_id = e.id AND r.status IN ('held','confirmed','offered','invited'))::int AS taken
     FROM event_days d JOIN events e ON e.id = d.event_id
     JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id
     LEFT JOIN courts c ON c.id = e.court_id
     WHERE d.id = $1 AND e.creator_provider_id = $2`, [dayId, providerId])
  if (!row) return null
  const at = businessNow()
  const started = new Date(row.startsAt).getTime() <= at.getTime()
  const ended = new Date(row.endsAt).getTime() <= at.getTime()
  const scheduled = row.dayStatus === 'scheduled'
  return {
    id: row.dayId, offeringId: row.eventId, providerId, providerUserId: row.providerUserId, providerSlug: row.providerSlug,
    providerName: row.providerName, kind: 'group', title: row.title, description: row.description, discipline: null,
    audience: row.audience, visibility: 'invite', startsAt: row.startsAt, endsAt: row.endsAt, timezone: row.timezone,
    capacity: row.capacity ?? 0, priceCents: 0, methods: row.methods, cardTiming: null, takesCards: false, acceptsCredits: false,
    levelSystem: null, levelMin: null, levelMax: null, levelTiers: null,
    status: scheduled ? 'scheduled' : 'cancelled', oneTime: true, offeringStatus: 'active',
    started, ended, cancelReason: row.cancelReason,
    courtStatus: 'unknown', courtConfirmation: null, courtId: null,
    locationName: row.locationName, locationAddress: row.locationAddress, locationNote: row.locationNote,
    courtBookingUrl: null, courtBookingNote: null, note: null,
    seatsTaken: row.taken, waitlistCount: 0, requestedCount: 0, invitedCount: 0,
    changeCounts: { rev: null, pending: 0, accepted: 0, declined: 0 },
    eventId: row.eventId, optionId: null, eventTitle: row.title,
    cancelWindowHours: 0, lateCancelFeePct: 0, noShowFeePct: 0,
    invitees: [], isInvite: false,
    seatsText: row.capacity ? `${row.taken} of ${row.capacity} signed up` : `${row.taken} signed up`,
    queueText: null, whoText: null, inviteText: null, cancelConfirm: null, rainOutConfirm: null, focus: null,
    actions: { change: false, cancel: false, rainOut: false, addStudent: false, addEveryWeek: false, editSeries: false },
  }
}

export async function coachBusyAt(db: Db, sessionId: string): Promise<boolean> {
  return !(await maybeOne(db, `SELECT 1 FROM sessions s WHERE s.id = $1 AND ${COACH_FREE_SQL}`, [sessionId]))
}

export async function listPublicSessions(db: Db, providerId: string, days = 28): Promise<SessionView[]> {
  return db.query<SessionView>(
    `${SESSION_SELECT}
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND o.status = 'active' AND o.visibility = 'public'
       AND s.starts_at > $3::timestamptz AND s.starts_at < $3::timestamptz + make_interval(days => $2)
       AND ${COACH_FREE_SQL}
     ORDER BY s.starts_at, s.id`,
    [providerId, days, businessNow()])
}

export type MySessionState = 'booked' | 'invited' | 'waitlisted' | 'requested'

const STATE_RANK: Record<MySessionState, number> = { booked: 0, invited: 1, waitlisted: 2, requested: 3 }

export async function mySessionStates(db: Db, userId: string, sessionIds: string[]): Promise<Map<string, MySessionState>> {
  const rows = sessionIds.length ? await db.query<{ sessionId: string; status: string }>(
    `SELECT b.session_id AS "sessionId", b.status FROM bookings b LEFT JOIN players p ON p.id = b.player_id
     WHERE b.session_id = ANY($1::text[]) AND b.status IN ('held','confirmed','invited','waitlisted','offered','requested')
       AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)`, [sessionIds, userId]) : []
  const states = new Map<string, MySessionState>()
  for (const r of rows) {
    const state: MySessionState = r.status === 'confirmed' || r.status === 'held' ? 'booked' : r.status === 'invited' ? 'invited' : r.status === 'requested' ? 'requested' : 'waitlisted'
    const had = states.get(r.sessionId)
    if (!had || STATE_RANK[state] < STATE_RANK[had]) states.set(r.sessionId, state)
  }
  return states
}

export async function mineChildNames(db: Db, userId: string, sessionIds: string[]): Promise<Map<string, { firstName: string }>> {
  const names = new Map<string, { firstName: string }>()
  if (!sessionIds.length) return names
  const rows = await db.query<{ sessionId: string; status: string; name: string | null; guardian: boolean | null; removed: boolean | null }>(
    `SELECT b.session_id AS "sessionId", b.status, p.display_name AS name, (p.guardian_user_id = $2) AS guardian, (p.removed_at IS NOT NULL) AS removed
     FROM bookings b LEFT JOIN players p ON p.id = b.player_id
     WHERE b.session_id = ANY($1::text[]) AND b.status IN ('held','confirmed','invited','waitlisted','offered','requested')
       AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)`, [sessionIds, userId])
  const bySession = new Map<string, typeof rows>()
  for (const r of rows) bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r])
  for (const [sessionId, own] of bySession) {
    const only = own.length === 1 ? own[0] : null
    const firstName = only?.name?.trim().split(/\s+/)[0]
    if (only && only.status === 'confirmed' && only.guardian === true && only.removed === false && firstName) names.set(sessionId, { firstName })
  }
  return names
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
  courtId: z.string().optional(),
  repeat: z.enum(['once', 'every_week']).optional(),
  allowOverlap: z.boolean().default(false),
  removeEmpty: z.boolean().default(false),
})

const OPEN_BOOKING_SQL = `SELECT 1 FROM bookings WHERE session_id = $1 AND status = ANY($2)`

async function requireOpenSession(db: Db, sessionId: string): Promise<void> {
  if (await maybeOne(db, OPEN_BOOKING_SQL, [sessionId, OPEN_STATUSES])) {
    throw fail.conflict('This session has bookings, so its court and repeat can’t be changed here.', { reason: 'has_bookings' })
  }
}

async function requireOpenSeries(db: Db, offeringId: string): Promise<void> {
  const booked = await db.query<{ id: string }>(
    `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
     AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ${OPEN_SQL}) ORDER BY s.starts_at`, [offeringId, businessNow()])
  if (booked.length) throw fail.conflict('This series has bookings, so its repeat can’t be changed here.', { reason: 'series_has_bookings', count: booked.length })
}

export async function updateSession(db: Db, providerId: string, input: z.output<typeof sessionUpdateInput>, opts: { allowMove?: boolean } = {}): Promise<{ session: SessionView; moved: boolean; courtChanged: boolean; repeat: 'once' | 'every_week'; futureSessions: number; courtId: string | null }> {
  const current = await requireOwnSession(db, providerId, input.sessionId)
  if (current.status !== 'scheduled') throw fail.conflict('This session is no longer scheduled.')
  if (new Date(current.startsAt).getTime() <= businessNow().getTime()) throw fail.conflict('This session has started, so it can’t be changed.', { reason: 'session_started' })
  if (input.priceCents && !current.methods.length) throw fail.badRequest('Choose the ways to pay for the series first.', { reason: 'no_payment_method' })
  if (input.priceCents === 0 && current.methods.length) throw fail.badRequest(ERROR_REASONS.price_required, { reason: 'price_required' })
  if (input.repeat !== undefined) {
    if (current.seatsTaken > 0) {
      throw fail.conflict('This session has bookings, so its court and repeat can’t be changed here.', { reason: 'has_bookings' })
    }
    await requireOpenSession(db, current.id)
  }
  const offering = (input.courtId !== undefined || input.repeat !== undefined) ? await requireOwnOffering(db, providerId, current.offeringId) : null
  // Build 83 C14: court-only change on a booked occurrence sets a per-date
  // override (sessions.court_id); the offering court — shared by siblings
  // and history — is untouched. Booking-free sessions keep the existing
  // offering-level path.
  const openBookings = input.courtId !== undefined
    ? Boolean(await maybeOne(db, OPEN_BOOKING_SQL, [current.id, OPEN_STATUSES])) : false
  if (input.courtId !== undefined) {
    if (!(await getCourt(db, providerId, input.courtId))) throw fail.notFound('Court')
    if (!openBookings && offering!.courtId !== input.courtId) {
      await db.query(`UPDATE offerings SET court_id = $2, updated_at = now() WHERE id = $1`, [offering!.id, input.courtId])
    }
  }
  const courtChanged = Boolean(input.courtId !== undefined && openBookings && input.courtId !== (current.courtId ?? offering?.courtId ?? null))
  if (input.repeat !== undefined) {
    if (offering!.slotsPerDay !== 1) throw fail.badRequest('Only single sessions can change repeat here.', { reason: 'series_not_supported' })
    const was = offering!.repeatWeekdays?.length ? 'every_week' : 'once'
    if (input.repeat !== was) {
      await requireOpenSeries(db, offering!.id)
      if (input.repeat === 'every_week') {
        const local = zonedParts(new Date(current.startsAt), offering!.timezone)
        const weekday = new Date(`${local.date}T12:00:00Z`).getUTCDay()
        await db.query(
          `UPDATE offerings SET repeat_weekdays = $2, repeat_every_weeks = 1, start_date = $3, start_time = $4, updated_at = now() WHERE id = $1`,
          [offering!.id, [weekday], local.date, local.time.slice(0, 5)])
        const next = (await getOffering(db, offering!.id))!
        const today = todayIn(next.timezone, businessNow())
        const created = await generateSessions(db, next, today, addDays(today, GENERATION_HORIZON_DAYS))
        if (!created) throw fail.badRequest('That schedule has no upcoming dates. Check the start date and end date.', { reason: 'no_upcoming_dates' })
      } else {
        await db.query(
          `UPDATE sessions SET status = 'cancelled', series_cancel = true, updated_at = now()
           WHERE offering_id = $1 AND id <> $2 AND status = 'scheduled' AND starts_at > $3::timestamptz`, [offering!.id, current.id, businessNow()])
        await db.query(`UPDATE offerings SET repeat_weekdays = NULL, updated_at = now() WHERE id = $1`, [offering!.id])
      }
    }
  }
  const local = zonedParts(new Date(current.startsAt), current.timezone)
  const startsAt = zonedToUtc(input.date ?? local.date, input.startTime ?? local.time, current.timezone)
  const duration = input.durationMinutes ?? Math.round((new Date(current.endsAt).getTime() - new Date(current.startsAt).getTime()) / 60_000)
  const endsAt = new Date(startsAt.getTime() + duration * 60_000)
  const moved = startsAt.getTime() !== new Date(current.startsAt).getTime() || endsAt.getTime() !== new Date(current.endsAt).getTime()
  if (moved && startsAt.getTime() <= businessNow().getTime()) throw fail.badRequest('Pick a time in the future.')
  if (moved && !opts.allowMove && await maybeOne(db, `SELECT 1 FROM bookings WHERE session_id = $1 AND status = ANY($2)`, [current.id, OPEN_STATUSES])) {
    throw fail.conflict(MOVE_COPY.needPreview, { reason: 'move_needed', preview: 'session', id: current.id })
  }
  if (moved && await maybeOne(db, `SELECT 1 FROM sessions WHERE offering_id = $1 AND starts_at = $2 AND id <> $3 AND status <> 'cancelled'`, [current.offeringId, startsAt, current.id])) {
    throw fail.conflict('This series already has a session at that time.', { reason: 'series_time_taken' })
  }
  if (input.capacity !== undefined && input.capacity < current.capacity && input.capacity < current.seatsTaken) {
    throw fail.conflict(`${current.seatsTaken} players are booked; the limit can’t go below that.`, { reason: 'capacity_below_taken' })
  }
  await db.query(
    `UPDATE sessions SET original_starts_at = CASE WHEN starts_at <> $2 THEN COALESCE(original_starts_at, starts_at) ELSE original_starts_at END, starts_at = $2, ends_at = $3, capacity = COALESCE($4, capacity), price_cents = COALESCE($5, price_cents),
       note = CASE WHEN $6::boolean THEN $7 ELSE note END, court_status = COALESCE($8, court_status),
       court_confirmation = CASE WHEN $9::boolean THEN $10 ELSE court_confirmation END,
       court_id = CASE WHEN $11::boolean THEN $12 ELSE court_id END, detached = true, updated_at = now()
     WHERE id = $1`,
    [current.id, startsAt, endsAt, input.capacity ?? null, input.priceCents ?? null, input.note !== undefined, input.note ?? null,
      input.courtStatus ?? null, input.courtConfirmation !== undefined, input.courtConfirmation ?? null,
      input.courtId !== undefined && openBookings, input.courtId ?? null])
  const state = (await maybeOne<{ repeatWeekdays: number[] | null; courtId: string | null }>(db,
    `SELECT repeat_weekdays AS "repeatWeekdays", court_id AS "courtId" FROM offerings WHERE id = $1`, [current.offeringId]))!
  const futureSessions = (await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz`, [current.offeringId, businessNow()]))[0].n
  return { session: (await getSession(db, current.id))!, moved, courtChanged, repeat: state.repeatWeekdays?.length ? 'every_week' : 'once', futureSessions, courtId: state.courtId }
}

export async function removeSeries(db: Db, providerId: string, sessionId: string): Promise<{ offeringId: string; cancelledIds: string[] }> {
  const current = await requireOwnSession(db, providerId, sessionId)
  if (current.status !== 'scheduled') throw fail.conflict('This session is no longer scheduled.')
  if (new Date(current.startsAt).getTime() <= businessNow().getTime()) throw fail.conflict('This session has started, so its series can’t be removed.', { reason: 'session_started' })
  await requireOpenSession(db, current.id)
  const future = await db.query<{ id: string }>(
    `SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz ORDER BY starts_at`, [current.offeringId, businessNow()])
  if (!future.length) throw fail.conflict('There are no future weeks left to remove.', { reason: 'nothing_future' })
  await requireOpenSeries(db, current.offeringId)
  await db.query(
    `UPDATE sessions SET status = 'cancelled', series_cancel = true, updated_at = now()
     WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz`, [current.offeringId, businessNow()])
  await db.query(`UPDATE offerings SET repeat_weekdays = NULL, updated_at = now() WHERE id = $1`, [current.offeringId])
  return { offeringId: current.offeringId, cancelledIds: future.map((f) => f.id) }
}

export interface OfferedSession {
  id: string
  offeringId: string | null
  eventId: string | null
  title: string
  kind: OfferingKind | 'camp' | 'tournament'
  startsAt: Date
  endsAt: Date
  timezone: string
  // Build 82 (#12-offer): exact session status for offer-row Cancelled
  // badging (scheduled/cancelled/completed). Cancelled sessions stay in
  // their time scope with totals from the ledger — never hidden.
  // Camps/tournaments carry their event status (published/cancelled/
  // completed; drafts never surface).
  status: 'scheduled' | 'cancelled' | 'completed' | 'published'
  // Build 81 (CTO): the session's takings from authoritative accounting
  // (sessionTotals). Group rows carry the session total; 1:1 rows (private,
  // hitting) carry the counterpart and that booking's amount instead.
  // Camps/tournaments carry per-event totals from the same five ledger
  // buckets over event registrations (eventTotals) — never split by day.
  totalCents: number
  counterpart: string | null
  bookingAmountCents: number | null
  // D-web: dashed income signal — true while anyone still owes on the row
  // (open receivables net of sent claims; session grain for groups and
  // events, booking grain for 1:1).
  unsettled: boolean
}

// Build 81 (CTO): Me → Sessions, I offer — one row per session the provider
// provides (title + date), upcoming or past. Totals come from the ledger,
// never roster or sticker sums.
export async function offeredSessions(db: Db, providerId: string, scope: 'upcoming' | 'past'): Promise<OfferedSession[]> {
  const { sessionTotals, bookingTotals, sessionOwed, bookingOwed, eventTotals, eventOwed } = await import('../payments/session-totals')
  // Business clock, not DB wall time: matches bookings.mine so provider and
  // player scopes agree under the fixture clock too.
  const now = businessNow()
  const rows = await db.query<{ id: string; offeringId: string; title: string; kind: OfferingKind; startsAt: Date; endsAt: Date; timezone: string; status: 'scheduled' | 'cancelled' | 'completed' }>(
    `SELECT s.id, s.offering_id AS "offeringId", o.title, o.kind, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.timezone, s.status
     FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.provider_id = $1
       AND ${scope === 'upcoming' ? `s.ends_at > $2::timestamptz AND s.status <> 'cancelled'` : `s.ends_at <= $2::timestamptz`}
     ORDER BY s.starts_at ${scope === 'upcoming' ? 'ASC' : 'DESC'}, s.id ${scope === 'upcoming' ? 'ASC' : 'DESC'} LIMIT 100`, [providerId, now])
  const totals = await sessionTotals(db, providerId, rows.map((r) => r.id))
  const owed = await sessionOwed(db, providerId, rows.map((r) => r.id))
  const solo = rows.filter((r) => r.kind === 'private' || r.kind === 'hitting')
  const parts = solo.length ? await db.query<{ sessionId: string; bookingId: string; name: string }>(
    `SELECT DISTINCT ON (b.session_id) b.session_id AS "sessionId", b.id AS "bookingId", b.player_name AS name
     FROM bookings b WHERE b.session_id = ANY($1::text[]) AND b.status NOT IN ('cancelled', 'expired', 'declined')
     ORDER BY b.session_id, b.created_at DESC, b.id DESC`, [solo.map((r) => r.id)]) : []
  const amounts = await bookingTotals(db, providerId, parts.map((p) => p.bookingId))
  const soloOwed = await bookingOwed(db, providerId, parts.map((p) => p.bookingId))
  const bySession = new Map(parts.map((p) => [p.sessionId, p]))
  // D-web: camps/tournaments as per-event rows (never split by day) in the
  // same time scope, drafts excluded. Bounds come from non-cancelled days.
  const events = await db.query<{ id: string; title: string; kind: 'camp' | 'tournament'; startsAt: Date; endsAt: Date; timezone: string; status: 'published' | 'cancelled' | 'completed' }>(
    `SELECT e.id, e.title, CASE WHEN e.kind = 'match' THEN 'tournament' ELSE 'camp' END AS kind,
       COALESCE(min(d.starts_at) FILTER (WHERE d.status <> 'cancelled'), min(d.starts_at)) AS "startsAt",
       COALESCE(max(d.ends_at) FILTER (WHERE d.status <> 'cancelled'), max(d.ends_at)) AS "endsAt",
       e.timezone, e.status
     FROM events e JOIN event_days d ON d.event_id = e.id
     WHERE e.creator_provider_id = $1 AND e.status <> 'draft'
     GROUP BY e.id
     HAVING ${scope === 'upcoming' ? `COALESCE(max(d.ends_at) FILTER (WHERE d.status <> 'cancelled'), max(d.ends_at)) > $2::timestamptz` : `COALESCE(max(d.ends_at) FILTER (WHERE d.status <> 'cancelled'), max(d.ends_at)) <= $2::timestamptz`}
     ORDER BY ${scope === 'upcoming' ? 'COALESCE(max(d.ends_at) FILTER (WHERE d.status <> \'cancelled\'), max(d.ends_at)) ASC' : 'COALESCE(max(d.ends_at) FILTER (WHERE d.status <> \'cancelled\'), max(d.ends_at)) DESC'}, e.id ${scope === 'upcoming' ? 'ASC' : 'DESC'} LIMIT 100`, [providerId, now])
  const eventSums = await eventTotals(db, providerId, events.map((e) => e.id))
  const eventDue = await eventOwed(db, providerId, events.map((e) => e.id))
  const out: OfferedSession[] = rows.map((r) => {
    const one = r.kind === 'private' || r.kind === 'hitting' ? bySession.get(r.id) ?? null : null
    return {
      id: r.id, offeringId: r.offeringId, eventId: null, title: r.title, kind: r.kind,
      startsAt: r.startsAt, endsAt: r.endsAt, timezone: r.timezone, status: r.status,
      totalCents: totals.get(r.id) ?? 0,
      counterpart: one?.name ?? null,
      bookingAmountCents: one ? (amounts.get(one.bookingId) ?? 0) : null,
      unsettled: one ? (soloOwed.get(one.bookingId) ?? 0) > 0 : (owed.get(r.id) ?? 0) > 0,
    }
  })
  for (const e of events) {
    out.push({
      id: e.id, offeringId: null, eventId: e.id, title: e.title, kind: e.kind,
      startsAt: e.startsAt, endsAt: e.endsAt, timezone: e.timezone, status: e.status,
      totalCents: eventSums.get(e.id) ?? 0,
      counterpart: null, bookingAmountCents: null,
      unsettled: (eventDue.get(e.id) ?? 0) > 0,
    })
  }
  out.sort((a, b) => scope === 'upcoming'
    ? (+new Date(a.startsAt) - +new Date(b.startsAt)) || (a.id < b.id ? -1 : 1)
    : (+new Date(b.startsAt) - +new Date(a.startsAt)) || (a.id < b.id ? -1 : 1))
  return out
}
