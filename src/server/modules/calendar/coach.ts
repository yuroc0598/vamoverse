import { eventDateRange, EVENT_STATUS_LABELS, refundRuleLabel } from '@/lib/events-format'
import { blocksBetween } from '../providers/hours'
import { HOURS_COPY } from '@/lib/format'
import { getEventRow } from '../events/events'
import { listOptions, toEventCard } from '../events/views'
import { seriesStatuses } from '../schedule/series-status'
import { sessionInvitees, type SessionInvitee } from '../schedule/sessions'
import { clockText, daysText } from '../schedule/series-notice'
import { CANCEL_RULE_COPY, FIND_CARD_COPY, formatMoney, KIND_LABELS, OFFERING_FACT_COPY, WEEKDAY_LABELS, type OfferingKind } from '@/lib/format'
import { addDays, formatDateTime, formatTime, todayIn, weekdayOf, zonedParts, zonedToUtc } from '@/lib/time'
import { CALENDAR_KIND_LABELS, COACH_ADD_LABELS, COACH_CALENDAR_COPY, COACH_MENU_LABELS, COACH_TAB_LABELS, MONEY_NOTICE, type CalendarKind } from '@/lib/calendar-format'
import { maybeOne, type Db } from '../../db'
import { COACH_PHOTO_SQL } from '../users/players'
import { businessNow, fixtureBusinessNow } from '../../business-clock'
import { fail } from '../../errors'
import { listOwed } from '../bookings/owed'
import { SEAT_SQL } from '../bookings/status'
import { listOwedRegistrations } from '../events/signups'
import { unclaimed, sentClaimOf } from '../payments/direct'
import { providerTimeZone } from '../providers/profile'
import { startOn, usualStart } from '../schedule/offerings'
import { regDaysSql } from '../events/coverage'
import { dayScopes, type DayScope } from './scopes'

export interface CalendarItem {
  id: string
  kind: CalendarKind
  kindLabel: string
  offeringKind?: OfferingKind | null
  title: string
  startsAt: Date
  endsAt: Date
  timeText: string
  place: string | null
  who: string | null
  dayText: string | null
  notPaid: string | null
  payTag: { kind: 'paid' | 'prepaid'; text: string } | null
  invitees?: SessionInvitee[]
  isInvite?: boolean
  photoUrl: string | null
  alerts: string[]
  open: boolean
  cancelled: boolean
  statusLabel: string | null
  link: { sessionId: string | null; eventId: string | null; dayId: string | null; bookingId: string | null; registrationId: string | null }
}

export type CalendarSide = 'teach' | 'play' | 'family' | 'other'
export type CalendarState = 'confirmed' | 'pending' | 'unbooked' | 'cancelled'

export interface CalendarDayItem extends CalendarItem { side: CalendarSide; state: CalendarState }

interface Entry { date: string; side: CalendarSide; state: CalendarState; counted: boolean; pending: boolean; eventId: string | null; eventTitle: string | null; offeringKind: OfferingKind | null; offeringId: string | null; weekly: boolean; slots: boolean; item: CalendarItem }

const MAX_DAYS = 42

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function dailySlots(startTime: string, durationMinutes: number, slotsPerDay: number): number {
  const [h, m] = startTime.split(':').map(Number)
  return Math.max(1, Math.min(slotsPerDay, Math.ceil((1440 - (h * 60 + m)) / durationMinutes)))
}

export function compactRange(startTime: string, durationMinutes: number): string {
  const [h, m] = startTime.split(':').map(Number)
  const end = (h * 60 + m + durationMinutes) % 1440
  const part = (minutes: number) => `${Math.floor(minutes / 60) % 12 || 12}${minutes % 60 ? `:${String(minutes % 60).padStart(2, '0')}` : ''}`
  const meridiem = (minutes: number) => (minutes < 720 ? 'AM' : 'PM')
  const start = h * 60 + m
  return meridiem(start) === meridiem(end) ? `${part(start)}–${part(end)} ${meridiem(end)}` : `${part(start)} ${meridiem(start)}–${part(end)} ${meridiem(end)}`
}

export function timeRangeText(startsAt: Date, endsAt: Date, timeZone: string): string {
  const a = formatTime(startsAt, timeZone).replace(/\u202f/g, ' ')
  const b = formatTime(endsAt, timeZone).replace(/\u202f/g, ' ')
  const m = /^(.*) ([AP]M)$/.exec(a)
  return m && b.endsWith(m[2]) ? `${m[1]} – ${b}` : `${a} – ${b}`
}

const dayLabel = (date: string, timeZone: string) => formatDateTime(zonedToUtc(date, '12:00', timeZone), timeZone, { hour: undefined, minute: undefined })

export function weekRangeText(start: string, end: string): string {
  const d = (s: string) => { const [y, m, day] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, day)) }
  const month = (date: Date) => date.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short' })
  const a = d(start)
  const b = d(end)
  return a.getUTCMonth() === b.getUTCMonth() ? `${month(a)} ${a.getUTCDate()} – ${b.getUTCDate()}` : `${month(a)} ${a.getUTCDate()} – ${month(b)} ${b.getUTCDate()}`
}

export function hoursText(ms: number): string | null {
  if (ms <= 0) return null
  const quarters = Math.max(1, Math.round((ms / 3_600_000) * 4))
  const hours = Math.floor(quarters / 4)
  const minutes = (quarters % 4) * 15
  if (!minutes) return `${hours} h on court`
  return `${hours ? `${hours} h ` : ''}${minutes} min on court`
}

export function coveredMs(ranges: { startsAt: Date; endsAt: Date }[]): number {
  const sorted = ranges.map((r) => [new Date(r.startsAt).getTime(), new Date(r.endsAt).getTime()] as const).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
  let total = 0
  let curStart = -Infinity
  let curEnd = -Infinity
  for (const [a, b] of sorted) {
    if (a > curEnd) { if (curEnd > curStart) total += curEnd - curStart; curStart = a; curEnd = b } else curEnd = Math.max(curEnd, b)
  }
  if (curEnd > curStart) total += curEnd - curStart
  return total
}

const kindOf = (k: OfferingKind): CalendarKind => (k === 'group' ? 'group_lesson' : k === 'hitting' ? 'hitting' : 'lesson')

async function unpaidBy(db: Db, providerId: string, at?: Date | null): Promise<{ sessions: Map<string, Set<string>>; events: Map<string, Set<string>> }> {
  const sessions = new Map<string, Set<string>>()
  const events = new Map<string, Set<string>>()
  const add = (map: Map<string, Set<string>>, key: string, name: string) => map.set(key, (map.get(key) ?? new Set()).add(name.trim().toLowerCase()))
  for (const o of await listOwed(db, providerId, 100, at)) if (unclaimed(o.amountCents, o.playerOwes ? sentClaimOf(o) : null) > 0) add(sessions, o.sessionId, o.playerName)
  for (const o of await listOwedRegistrations(db, providerId)) if (o.amountCents > 0) add(events, o.eventId, o.playerName)
  return { sessions, events }
}

const notPaidText = (names: Set<string> | undefined) => (names?.size ? `${names.size} ${names.size === 1 ? 'hasn’t' : 'haven’t'} paid` : null)
const OWN_PAID = new Set(['paid', 'paid_external', 'credit', 'refunded', 'waived'])

export async function loadEntries(db: Db, providerId: string, userId: string, from: string, toInclusive: string, timeZone: string): Promise<Entry[]> {
  const start = zonedToUtc(from, '00:00', timeZone)
  const end = zonedToUtc(addDays(toInclusive, 1), '00:00', timeZone)
  const unpaid = await unpaidBy(db, providerId, fixtureBusinessNow())
  const now = businessNow().getTime()
  const settled = new Map<string, { credit: boolean; paid: boolean }>()
  for (const r of await db.query<{ sessionId: string; credit: boolean; paid: boolean }>(
    `SELECT b.session_id AS "sessionId", bool_or(b.payment_status = 'credit') AS credit,
       bool_or(b.payment_status IN ('paid', 'paid_external')) AS paid
     FROM bookings b JOIN sessions s ON s.id = b.session_id
     WHERE b.provider_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3 AND b.status IN ('confirmed', 'attended', 'no_show')
     GROUP BY b.session_id`, [providerId, start, end])) settled.set(r.sessionId, { credit: r.credit, paid: r.paid })
  // Paid/Prepaid tags are 1-on-1 only: group clinics never show them when
  // settled (an amount anyone owes still surfaces via the notPaid cue).
  const payTag = (s: { id: string; kind: OfferingKind; capacity: number }): { kind: 'paid' | 'prepaid'; text: string } | null => {
    if (s.kind === 'group' || s.capacity !== 1) return null
    const id = s.id
    if (unpaid.sessions.has(id)) return null
    const st = settled.get(id)
    if (!st) return null
    if (st.credit) return { kind: 'prepaid', text: COACH_CALENDAR_COPY.prepaidTag }
    if (st.paid) return { kind: 'paid', text: COACH_CALENDAR_COPY.paidTag }
    return null
  }
  const sessions = await db.query<{
    id: string; offeringId: string; kind: OfferingKind; title: string; startsAt: Date; endsAt: Date; status: string; capacity: number
    courtStatus: string; place: string | null; names: string | null; cancelledNames: string | null; lateNames: string | null; seats: number; invitedSeats: number; confirmed: number; requested: number; offered: number; weekly: boolean; slots: boolean
  }>(
    `SELECT s.id, o.id AS "offeringId", o.kind, o.title, s.starts_at AS "startsAt", s.ends_at AS "endsAt", s.status, s.capacity,
       s.court_status AS "courtStatus", COALESCE(c.name, o.location_name) AS place, o.repeat_weekdays IS NOT NULL AS weekly, o.slots_per_day > 1 AS slots,
       CASE WHEN s.status = 'cancelled' THEN (SELECT string_agg(DISTINCT b.player_name, ', ') FROM bookings b WHERE b.session_id = s.id AND b.status = 'cancelled')
         ELSE (SELECT string_agg(b.player_name || CASE WHEN b.status = 'invited' THEN ' · ' || $4 WHEN b.status = 'offered' THEN ' · ' || $5 ELSE '' END, ', ' ORDER BY b.created_at, b.id) FROM bookings b WHERE b.session_id = s.id AND (b.status IN ${SEAT_SQL} OR b.status = 'invited')) END AS names,
       CASE WHEN o.visibility = 'invite' AND s.status = 'scheduled' THEN (SELECT string_agg(DISTINCT split_part(b.player_name, ' ', 1), ', ') FROM bookings b WHERE b.session_id = s.id AND b.status IN ('cancelled','late_cancelled','declined')) END AS "cancelledNames",
       CASE WHEN s.status = 'scheduled' THEN (SELECT string_agg(DISTINCT split_part(b.player_name, ' ', 1), ', ') FROM bookings b WHERE b.session_id = s.id AND b.status = 'late_cancelled') END AS "lateNames",
       (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN ${SEAT_SQL})::int AS seats,
       (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'invited')::int AS "invitedSeats",
       (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','attended','no_show'))::int AS confirmed,
       (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'requested')::int AS requested,
       (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status = 'offered')::int AS offered
     FROM sessions s JOIN offerings o ON o.id = s.offering_id LEFT JOIN courts c ON c.id = o.court_id
     WHERE s.provider_id = $1 AND s.starts_at >= $2 AND s.starts_at < $3
       AND (s.status <> 'cancelled' OR (NOT s.series_cancel AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status = 'cancelled')
         AND NOT EXISTS (SELECT 1 FROM sessions l WHERE l.offering_id = s.offering_id AND l.status = 'scheduled' AND (l.starts_at AT TIME ZONE o.timezone)::date = (s.starts_at AT TIME ZONE o.timezone)::date)))
     ORDER BY s.starts_at, s.created_at, s.id`, [providerId, start, end, COACH_CALENDAR_COPY.invitedWho, COACH_CALENDAR_COPY.offeredWho])
  const inviteMap = await sessionInvitees(db, sessions.map((x) => x.id))
  const solo = new Map<string, string>()
  for (const r of await db.query<{ sessionId: string; playerId: string }>(
    `SELECT b.session_id AS "sessionId", min(b.player_id) AS "playerId"
     FROM bookings b WHERE b.session_id = ANY($1) AND b.status IN ('confirmed', 'attended', 'no_show') AND b.player_id IS NOT NULL
     GROUP BY b.session_id HAVING count(*) = 1`, [sessions.map((x) => x.id)])) solo.set(r.sessionId, r.playerId)
  const photos = new Map<string, string | null>()
  if (solo.size) for (const r of await db.query<{ id: string; photoUrl: string | null }>(
    `SELECT p.id, ${COACH_PHOTO_SQL('$1', 'p')} AS "photoUrl" FROM players p WHERE p.id = ANY($2)`, [providerId, [...solo.values()]])) photos.set(r.id, r.photoUrl)
  const photoUrl = (id: string): string | null => {
    const playerId = solo.get(id)
    return playerId ? (photos.get(playerId) ?? null) : null
  }
  const entries: Entry[] = sessions.map((s) => {
    const kind = kindOf(s.kind)
    const cancelled = s.status === 'cancelled'
    const named = kind !== 'group_lesson' && s.capacity <= 4
    const open = !cancelled && s.seats === 0 && s.invitedSeats === 0 && named
    const alerts = [
      ...(s.requested > 0 && !cancelled ? [`${s.requested} asking to join`] : []),
      ...(s.offered > 0 && !cancelled && !named ? [COACH_CALENDAR_COPY.offeredWho] : []),
      ...(s.courtStatus === 'needs_booking' && !cancelled && new Date(s.startsAt).getTime() > now ? [COACH_CALENDAR_COPY.bookCourt] : []),
    ]
    return {
      date: zonedParts(new Date(s.startsAt), timeZone).date, side: 'teach', state: cancelled ? 'cancelled' : s.confirmed > 0 ? 'confirmed' : s.seats > 0 || s.invitedSeats > 0 ? 'pending' : 'unbooked',
      counted: !cancelled && s.confirmed > 0, pending: !cancelled && (s.seats > 0 || s.invitedSeats > 0) && s.confirmed === 0, eventId: null, eventTitle: null, offeringKind: s.kind, offeringId: s.offeringId, weekly: s.weekly, slots: s.slots,
      item: {
        id: `session:${s.id}`, kind, kindLabel: CALENDAR_KIND_LABELS[kind], ...(open && s.kind === 'private' ? { offeringKind: s.kind } : {}), title: s.title, startsAt: s.startsAt, endsAt: s.endsAt,
        timeText: timeRangeText(s.startsAt, s.endsAt, timeZone), place: s.place,
        who: named ? (s.names ?? (s.lateNames ? COACH_CALENDAR_COPY.cancelledLateBy.replace('{name}', s.lateNames) : s.cancelledNames ? COACH_CALENDAR_COPY.cancelledBy.replace('{name}', s.cancelledNames) : COACH_CALENDAR_COPY.noOneBooked)) : `${s.seats} of ${Math.max(s.seats, s.capacity)}`,
        dayText: null, notPaid: cancelled ? null : notPaidText(unpaid.sessions.get(s.id)),
        invitees: inviteMap.get(s.id) ?? [], isInvite: (inviteMap.get(s.id) ?? []).length > 0,
        payTag: cancelled ? null : payTag(s), photoUrl: cancelled ? null : photoUrl(s.id), alerts, open, cancelled,
        statusLabel: cancelled ? COACH_CALENDAR_COPY.cancelled : !s.seats && s.lateNames ? COACH_CALENDAR_COPY.cancelledLate : s.offered > 0 && s.confirmed === 0 ? COACH_CALENDAR_COPY.offeredWho : null, link: { sessionId: s.id, eventId: null, dayId: null, bookingId: null, registrationId: null },
      },
    }
  })
  const days = await db.query<{
    id: string; eventId: string; kind: 'camp' | 'match'; title: string; startsAt: Date; endsAt: Date; cancelled: boolean; place: string | null
    capacity: number | null; signedUp: number; dayNumber: number; dayCount: number
  }>(
    `SELECT d.id, e.id AS "eventId", e.kind, e.title, d.starts_at AS "startsAt", d.ends_at AS "endsAt",
       (d.status = 'cancelled' OR e.status = 'cancelled') AS cancelled, COALESCE(c.name, e.location_name) AS place, e.capacity,
       (SELECT count(*) FROM event_registrations r JOIN event_options o ON o.id = r.option_id WHERE r.event_id = e.id AND d.id = ANY(${regDaysSql('r', 'o')}) AND r.status = 'confirmed')::int AS "signedUp",
       (SELECT count(*) FROM event_days d2 WHERE d2.event_id = e.id AND d2.status = 'scheduled' AND d2.starts_at <= d.starts_at)::int AS "dayNumber",
       (SELECT count(*) FROM event_days d2 WHERE d2.event_id = e.id AND d2.status = 'scheduled')::int AS "dayCount"
     FROM event_days d JOIN events e ON e.id = d.event_id
     JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted'
     LEFT JOIN courts c ON c.id = e.court_id
     WHERE e.status IN ('published','completed','cancelled') AND d.starts_at >= $2 AND d.starts_at < $3
     ORDER BY d.starts_at, d.id`, [userId, start, end])
  for (const d of days) {
    const kind: CalendarKind = d.kind === 'match' ? 'tournament' : 'camp'
    entries.push({
      date: zonedParts(new Date(d.startsAt), timeZone).date, side: 'teach', state: d.cancelled ? 'cancelled' : d.signedUp > 0 ? 'confirmed' : 'unbooked',
      counted: !d.cancelled && d.signedUp > 0, pending: false, eventId: d.eventId, eventTitle: d.title, offeringKind: null, offeringId: null, weekly: false, slots: false,
      item: {
        id: `eventday:${d.id}`, kind, kindLabel: CALENDAR_KIND_LABELS[kind], offeringKind: null, title: d.title, startsAt: d.startsAt, endsAt: d.endsAt,
        timeText: timeRangeText(d.startsAt, d.endsAt, timeZone), place: d.place,
        who: d.capacity ? `${d.signedUp} of ${Math.max(d.signedUp, d.capacity)}` : `${d.signedUp} signed up`,
        dayText: !d.cancelled && d.dayCount > 1 ? `Day ${d.dayNumber} of ${d.dayCount}` : null,
        notPaid: d.cancelled ? null : notPaidText(unpaid.events.get(d.eventId)), payTag: null, photoUrl: null, alerts: [], open: false, cancelled: d.cancelled,
        statusLabel: d.cancelled ? COACH_CALENDAR_COPY.cancelled : null, link: { sessionId: null, eventId: d.eventId, dayId: d.id, bookingId: null, registrationId: null },
      },
    })
  }
  const own = await db.query<{ id: string; kind: 'booking' | 'signup'; title: string; coach: string; player: string; startsAt: Date; endsAt: Date; cancelled: boolean; place: string | null; self: boolean; guardian: boolean; payStatus: string }>(
    `SELECT b.id, 'booking' AS kind, o.title, u.display_name AS coach, b.player_name AS player, s.starts_at AS "startsAt", s.ends_at AS "endsAt",
       (s.status = 'cancelled') AS cancelled, COALESCE(c.name, o.location_name) AS place,
       COALESCE(p.user_id = $1 OR (b.player_id IS NULL AND b.booked_by_user_id = $1), false) AS self, COALESCE(p.guardian_user_id = $1, false) AS guardian, b.payment_status AS "payStatus"
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id JOIN providers pr ON pr.id = b.provider_id
     JOIN users u ON u.id = pr.user_id LEFT JOIN players p ON p.id = b.player_id LEFT JOIN courts c ON c.id = o.court_id
     WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND pr.user_id <> $1
       AND b.status IN ('confirmed','attended','no_show') AND s.starts_at >= $2 AND s.starts_at < $3
     UNION ALL
     SELECT r.id || ':' || d.id, 'signup', e.title, (SELECT hu.display_name FROM event_hosts h JOIN users hu ON hu.id = h.user_id WHERE h.event_id = e.id AND h.role = 'creator' LIMIT 1),
       r.player_name, d.starts_at, d.ends_at, (d.status = 'cancelled' OR e.status = 'cancelled'), COALESCE(c.name, e.location_name),
       COALESCE(p.user_id = $1 OR (r.player_id IS NULL AND r.booked_by_user_id = $1), false), COALESCE(p.guardian_user_id = $1, false), r.payment_status
     FROM event_registrations r JOIN event_options o ON o.id = r.option_id JOIN event_days d ON d.id = ANY(${regDaysSql('r', 'o')}) JOIN events e ON e.id = r.event_id
     LEFT JOIN players p ON p.id = r.player_id LEFT JOIN courts c ON c.id = e.court_id
     WHERE (r.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1) AND r.status = 'confirmed'
       AND NOT EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted')
       AND d.starts_at >= $2 AND d.starts_at < $3`, [userId, start, end])
  for (const b of own) {
    const [registrationId] = b.kind === 'signup' ? b.id.split(':') : [null]
    entries.push({
      date: zonedParts(new Date(b.startsAt), timeZone).date, side: b.self ? 'play' : b.guardian ? 'family' : 'other', state: b.cancelled ? 'cancelled' : 'confirmed',
      counted: false, pending: false, eventId: null, eventTitle: null, offeringKind: null, offeringId: null, weekly: false, slots: false,
      item: {
        id: `${b.kind}:${b.id}`, kind: 'booking', kindLabel: CALENDAR_KIND_LABELS.booking, offeringKind: null, title: `${b.title} · ${b.coach}`, startsAt: b.startsAt, endsAt: b.endsAt,
        timeText: timeRangeText(b.startsAt, b.endsAt, timeZone), place: b.place, who: b.player, dayText: null, notPaid: b.cancelled || OWN_PAID.has(b.payStatus) ? null : notPaidText(new Set([b.player])), payTag: null, photoUrl: null, alerts: [], open: false, cancelled: b.cancelled,
        statusLabel: b.cancelled ? COACH_CALENDAR_COPY.cancelled : null,
        link: { sessionId: null, eventId: null, dayId: null, bookingId: b.kind === 'booking' ? b.id : null, registrationId },
      },
    })
  }
  return entries.sort((a, b) => new Date(a.item.startsAt).getTime() - new Date(b.item.startsAt).getTime())
}

function checkRange(from: string, to: string): number {
  const span = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  if (span < 1 || span > MAX_DAYS) throw fail.badRequest(`Choose 1 to ${MAX_DAYS} days.`, { reason: 'range_invalid' })
  return span
}

function dayTitle(date: string, today: string, timeZone: string): string {
  const label = dayLabel(date, timeZone)
  return date === today ? COACH_CALENDAR_COPY.today.replace('{date}', label) : date === addDays(today, 1) ? COACH_CALENDAR_COPY.tomorrow.replace('{date}', label) : label
}

interface CalendarBlock { id: string; title: string; hasNote: boolean; startsAt: Date; endsAt: Date; timeText: string; weekly: boolean; repeatText: string | null }

export interface CalendarDay { date: string; title: string; isToday: boolean; canAdd: boolean; addStart: { date: string; time: string } | null; emptyText: string; items: CalendarDayItem[]; blocks: CalendarBlock[] }

export async function calendarDays(db: Db, providerId: string, userId: string, from: string, to: string): Promise<{ timezone: string; today: string; title: string; days: CalendarDay[]; scopes: DayScope[] }> {
  const span = checkRange(from, to)
  const timeZone = await providerTimeZone(db, providerId)
  const now = businessNow()
  const today = todayIn(timeZone, now)
  const tomorrow = addDays(today, 1)
  const entries = await loadEntries(db, providerId, userId, from, to, timeZone)
  const blocks = await blocksBetween(db, providerId, zonedToUtc(from, '00:00', timeZone), zonedToUtc(addDays(to, 1), '00:00', timeZone), timeZone)
  const blockRows = blocks.map((b) => ({
    date: zonedParts(new Date(b.startsAt), timeZone).date,
    block: { id: b.id, title: HOURS_COPY.busy, hasNote: b.note !== null, startsAt: b.startsAt, endsAt: b.endsAt, timeText: timeRangeText(b.startsAt, b.endsAt, timeZone), weekly: b.weekly, repeatText: b.weekly ? HOURS_COPY.weekly : null },
  }))
  const days: CalendarDay[] = []
  const usual = await usualStart(db, providerId)
  for (let i = 0; i < span; i++) {
    const date = addDays(from, i)
    const addStart = startOn(date, timeZone, now, entries.filter((e) => e.date === date && !e.item.cancelled).map((e) => e.item), usual)
    days.push({
      date, isToday: date === today, canAdd: addStart !== null, addStart,
      title: dayTitle(date, today, timeZone),
      emptyText: date === today ? COACH_CALENDAR_COPY.nothingToday : date === tomorrow ? COACH_CALENDAR_COPY.nothingTomorrow : COACH_CALENDAR_COPY.free,
      items: entries.filter((e) => e.date === date).map((e) => ({ ...e.item, side: e.side, state: e.state })),
      blocks: blockRows.filter((b) => b.date === date).map((b) => b.block),
    })
  }
  return { timezone: timeZone, today, title: weekRangeText(from, to), days, scopes: await dayScopes(db, userId, providerId) }
}

export interface CalendarWeek { start: string; end: string; title: string; hours: string | null; counts: string | null; notBooked: string | null; openTimes: number | null; notConfirmed: number | null; events: string | null; emptyText: string | null }

export const weekStartOf = (date: string, weekStart: number) => addDays(date, -((weekdayOf(date) - weekStart + 7) % 7))

function kindCounts(entries: Pick<Entry, 'item'>[]): string | null {
  const n = (k: CalendarKind) => entries.filter((e) => e.item.kind === k).length
  return [
    n('lesson') && plural(n('lesson'), 'lesson', 'lessons'),
    n('group_lesson') && plural(n('group_lesson'), 'group lesson', 'group lessons'),
    n('hitting') && plural(n('hitting'), 'paid hitting session', 'paid hitting sessions'),
  ].filter(Boolean).join(' · ') || null
}

function notBookedText(entries: Pick<Entry, 'counted' | 'pending' | 'offeringKind' | 'slots' | 'item' | 'eventId' | 'eventTitle'>[], now: number): string | null {
  const ahead = entries.filter((e) => e.offeringKind && !e.counted && !e.item.cancelled && new Date(e.item.startsAt).getTime() > now)
  const withSignUps = new Set(entries.filter((e) => e.eventId && e.counted).map((e) => e.eventId))
  const emptyEvents = [...new Set(entries.filter((e) => e.eventId && !withSignUps.has(e.eventId) && !e.item.cancelled && new Date(e.item.endsAt).getTime() > now).map((e) => e.eventTitle!))]
  const open = ahead.filter((e) => !e.pending)
  const slots = open.filter((e) => e.slots).length
  const pending = ahead.length - open.length
  const parts = [kindCounts(open.filter((e) => !e.slots)), slots ? plural(slots, 'open time', 'open times') : null, pending ? `${pending} ${COACH_CALENDAR_COPY.notConfirmed}` : null,
    ...emptyEvents.map((title) => COACH_CALENDAR_COPY.noSignUps.replace('{title}', title))].filter(Boolean).join(' · ')
  return parts ? COACH_CALENDAR_COPY.notBookedYet.replace('{counts}', parts) : null
}

function weekSummary(entries: Pick<Entry, 'date' | 'counted' | 'pending' | 'eventId' | 'eventTitle' | 'offeringKind' | 'slots' | 'item'>[], now: number): Pick<CalendarWeek, 'hours' | 'counts' | 'notBooked' | 'openTimes' | 'notConfirmed' | 'events' | 'emptyText'> {
  const counted = entries.filter((e) => e.counted)
  const notBooked = notBookedText(entries, now)
  const ahead = entries.filter((e) => e.offeringKind && !e.counted && !e.item.cancelled && new Date(e.item.startsAt).getTime() > now)
  const openTimes = ahead.filter((e) => !e.pending && e.slots).length || null
  const notConfirmed = ahead.filter((e) => e.pending).length || null
  if (!counted.length) return { hours: null, counts: null, notBooked, openTimes, notConfirmed, events: null, emptyText: notBooked ? null : COACH_CALENDAR_COPY.nothingBooked }
  const byEvent = new Map<string, { title: string; dates: string[] }>()
  for (const e of counted) if (e.eventId) byEvent.set(e.eventId, { title: e.eventTitle!, dates: [] })
  for (const e of entries) if (e.eventId && byEvent.has(e.eventId) && !e.item.cancelled) byEvent.get(e.eventId)!.dates.push(e.date)
  const events = [...byEvent.values()].map((e) => { const d = [...e.dates].sort(); return d.length ? `${e.title} · ${eventDateRange(d[0], d.at(-1)!)}` : e.title }).join(' · ')
  return { hours: hoursText(coveredMs(counted.map((e) => e.item))), counts: kindCounts(counted), notBooked, openTimes, notConfirmed, events: events || null, emptyText: null }
}

export async function calendarWeeks(db: Db, providerId: string, userId: string, from: string, count: number, weekStart: number): Promise<{ weeks: CalendarWeek[] }> {
  const timeZone = await providerTimeZone(db, providerId)
  const first = weekStartOf(from, weekStart)
  const last = addDays(first, count * 7 - 1)
  const now = businessNow()
  const thisWeek = weekStartOf(todayIn(timeZone, now), weekStart)
  const entries = await loadEntries(db, providerId, userId, first, last, timeZone)
  const weeks: CalendarWeek[] = []
  for (let i = 0; i < count; i++) {
    const start = addDays(first, i * 7)
    const end = addDays(start, 6)
    const range = weekRangeText(start, end)
    const offset = Math.round((Date.parse(`${start}T00:00:00Z`) - Date.parse(`${thisWeek}T00:00:00Z`)) / (7 * 86_400_000))
    const title = offset === 0 ? COACH_CALENDAR_COPY.thisWeek.replace('{range}', range) : offset === 1 ? COACH_CALENDAR_COPY.nextWeek.replace('{range}', range) : offset === -1 ? COACH_CALENDAR_COPY.lastWeek.replace('{range}', range) : range
    weeks.push({ start, end, title, ...weekSummary(entries.filter((e) => e.date >= start && e.date <= end), now.getTime()) })
  }
  return { weeks }
}

const TAB_KINDS = { lessons: ['private', 'semi_private', 'group'], hitting: ['hitting'] } as const

const WEEKDAY_NAMES = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']

function weekdaysText(days: number[]): string {
  if (days.length === 1) return WEEKDAY_NAMES[days[0]]
  if (days.length === 7) return 'Every day'
  return days.map((d) => WEEKDAY_LABELS[d]).join(', ')
}

function seriesText(o: { repeatWeekdays: number[] | null; startTime: string; everyWeeks: number; weeksLeft: number; endDate: string | null; students: string | null }): string {
  const days = daysText(o.repeatWeekdays!, false)
  const every = o.everyWeeks === 2 ? `Every other ${days}` : o.everyWeeks > 2 ? `Every ${o.everyWeeks} weeks on ${days}` : `Every ${days}`
  const span = !o.endDate ? COACH_CALENDAR_COPY.noEndDate : o.weeksLeft ? plural(o.weeksLeft, 'week', 'weeks') : null
  return [`${every} ${clockText(o.startTime)}`, o.students, span].filter(Boolean).join(' · ')
}

interface OfferingFacts { capacity: number; durationMinutes: number; priceCents: number | null; perPlayer: boolean; audience: 'adults' | 'juniors' | 'all'; recurring: boolean }

interface OfferingCard { id: string; title: string; displayTitle: string; kind: OfferingKind; kindLabel: string; summary: string; priceText: string; cancelText: string; seriesText: string | null; statusLabel: string | null; facts: OfferingFacts; factLines: string[]; cancelLine: string;
// Build 81: amount-free schedule text for Me → Sessions (the schedule
// without the price). Per-row booker names stay out: session rows carry
// ledger totals, 1:1 rows their counterpart (see sessions.offered).
whenText: string }

type OfferingRow = { id: string; title: string; kind: OfferingKind; capacity: number; slotsPerDay: number; audience: 'adults' | 'juniors' | 'all'; startDate: string; startTime: string; durationMinutes: number; repeatWeekdays: number[] | null; priceCents: number; methods: string[]; everyWeeks: number; weeksLeft: number; endDate: string | null; students: string | null }

const OFFERING_CARD_SQL = (today: string, fixtureTime: string) => `o.id, o.title, o.kind, o.capacity, o.slots_per_day AS "slotsPerDay", o.audience, o.start_date::text AS "startDate", o.start_time::text AS "startTime", o.duration_minutes AS "durationMinutes",
       o.repeat_weekdays AS "repeatWeekdays", o.price_cents AS "priceCents", o.pay_methods AS methods, o.repeat_every_weeks AS "everyWeeks",
       CASE WHEN o.end_date IS NULL OR o.end_date < ${today}::date THEN 0
         ELSE ceil((((o.end_date - GREATEST(${today}::date, o.start_date)) / 7) + 1)::numeric / GREATEST(o.repeat_every_weeks, 1))::int END AS "weeksLeft",
       o.end_date::text AS "endDate",
       CASE WHEN o.visibility = 'invite' THEN (SELECT string_agg(DISTINCT b.player_name, ', ') FROM bookings b JOIN sessions s ON s.id = b.session_id
         WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.starts_at > COALESCE(${fixtureTime}::timestamptz, now()) AND b.status IN ('held','invited','confirmed','offered')) END AS students`

const freeUntilHours = (hours: number) => (hours > 0 ? CANCEL_RULE_COPY.freeUntil.replace('{when}', `${hours} ${hours === 1 ? 'hour' : 'hours'} before`) : CANCEL_RULE_COPY.free)

async function offeringCards(db: Db, rows: OfferingRow[], timeZone: string, providerId: string): Promise<OfferingCard[]> {
  const statuses = await seriesStatuses(db, rows.map((o) => o.id))
  const windowHours = (await maybeOne<{ hours: number }>(db, `SELECT cancel_window_hours AS hours FROM providers WHERE id = $1`, [providerId]))?.hours ?? 0
  return rows.map((o) => {
    const startsAt = zonedToUtc(o.startDate, o.startTime.slice(0, 5), timeZone)
    const endsAt = new Date(startsAt.getTime() + o.durationMinutes * 60_000)
    const when = o.repeatWeekdays ? weekdaysText(o.repeatWeekdays) : dayLabel(o.startDate, timeZone)
    const whenText = `${when} · ${timeRangeText(startsAt, endsAt, timeZone)}`
    const price = o.priceCents > 0 && o.methods.length ? formatMoney(o.priceCents) : 'Free'
    const kind = kindOf(o.kind)
    const cancelText = price === 'Free' ? CANCEL_RULE_COPY.free : freeUntilHours(windowHours)
    const recurring = Boolean(o.repeatWeekdays?.length)
    const series = recurring ? seriesText(o) : null
    const free = price === 'Free'
    const perPlayer = !free && o.capacity > 1
    const facts: OfferingFacts = { capacity: o.capacity, durationMinutes: o.durationMinutes, priceCents: free ? null : o.priceCents, perPlayer, audience: o.audience, recurring }
    const priceLine = perPlayer ? OFFERING_FACT_COPY.perPlayer.replace('{price}', price) : price
    const single = o.kind === 'private' || o.kind === 'hitting'
    const cadence = o.everyWeeks === 1 ? OFFERING_FACT_COPY.weekly : o.everyWeeks === 2 ? OFFERING_FACT_COPY.everyOtherWeek : OFFERING_FACT_COPY.everyNWeeks.replace('{n}', String(o.everyWeeks))
    const groupSize = o.capacity === 2 ? OFFERING_FACT_COPY.twoPlayers : OFFERING_FACT_COPY.upTo.replace('{n}', String(o.capacity))
    const days = recurring ? o.repeatWeekdays!.map((d) => WEEKDAY_LABELS[d]).join('/') : null
    const hittingSchedule = recurring && o.kind === 'hitting' ? `${o.everyWeeks > 1 ? `${cadence} ` : ''}${days} ${compactRange(o.startTime, o.durationMinutes * dailySlots(o.startTime, o.durationMinutes, o.slotsPerDay))}` : null
    const factLines = [single
      ? [OFFERING_FACT_COPY.minutes.replace('{n}', String(o.durationMinutes)), priceLine, hittingSchedule]
      : [OFFERING_FACT_COPY.groupLesson, o.audience === 'juniors' ? OFFERING_FACT_COPY.juniors : null, recurring ? cadence : null, groupSize, recurring ? `${days} ${compactRange(o.startTime, o.durationMinutes)}` : null, priceLine],
    ].map((parts) => parts.filter(Boolean).join(' · '))
    const displayTitle = o.kind === 'private' && o.title.trim() === KIND_LABELS.private ? OFFERING_FACT_COPY.private : o.title
    return { id: o.id, title: o.title, displayTitle, kind: o.kind, kindLabel: CALENDAR_KIND_LABELS[kind], summary: `${whenText} · ${price}`, priceText: price, cancelText, seriesText: series, statusLabel: statuses.get(o.id) ?? null, facts, factLines, cancelLine: cancelText.replace(/\.$/, ''), whenText }
  })
}

interface LessonFacets { lessonType: 'private' | 'group' | 'camps' | null; startYear: number | null }
type LessonItem = ((OfferingCard & { type: 'offering' }) | (EventItem & { type: 'event' })) & LessonFacets & {
  // Build 81: income marker for Me → Sessions (I offer). True when the
  // provider has taken or is owed money here; absent/false = no $ badge.
  // Never an amount — amounts live only in detail endpoints.
  hasIncome: boolean
}
interface EventItem { id: string; kind: 'camp' | 'match'; kindLabel: string; title: string; summary: string; priceText: string; cancelText: string; cancelLine: string; statusLabel: string | null; whenText: string | null }

async function hostedEvents(db: Db, userId: string): Promise<{ item: EventItem; past: boolean; at: string }[]> {
  const fixtureTime = fixtureBusinessNow()
  const rows = await db.query<{ id: string; past: boolean; first: string | null; last: string | null }>(
    `SELECT e.id, (SELECT min(d.date)::text FROM event_days d WHERE d.event_id = e.id) AS first, (SELECT max(d.date)::text FROM event_days d WHERE d.event_id = e.id) AS last,
       (e.status IN ('cancelled','completed') OR NOT EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.status = 'scheduled' AND d.ends_at > COALESCE($2::timestamptz, now()))) AS past
     FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.user_id = $1 AND h.status = 'accepted'
     WHERE e.status IN ('draft','published','cancelled','completed')`, [userId, fixtureTime])
  const out = []
  for (const r of rows) {
    const e = (await getEventRow(db, r.id))!
    const card = await toEventCard(db, e)
    const options = await listOptions(db, e)
    const free = !e.methods.length || card.priceFromCents <= 0
    const varied = new Set(options.map((o) => o.currentPriceCents)).size > 1
    const priceText = free ? 'Free' : varied ? FIND_CARD_COPY.from.replace('{price}', formatMoney(card.priceFromCents)) : formatMoney(card.priceFromCents)
    const when = r.first && r.last ? eventDateRange(r.first, r.last) : null
    const deadline = card.firstStartsAt ? new Date(new Date(card.firstStartsAt).getTime() - e.refundFullDaysBefore * 86_400_000) : null
    const cancelText = free ? CANCEL_RULE_COPY.free
      : deadline && deadline.getTime() > (fixtureTime?.getTime() ?? Date.now()) ? CANCEL_RULE_COPY.freeUntil.replace('{when}', formatDateTime(deadline, e.timezone, { hour: undefined, minute: undefined }))
        : refundRuleLabel(e.refundFullDaysBefore, e.lateRefundPct)
    out.push({
      past: r.past, at: r.first ?? '',
      item: {
        id: e.id, kind: e.kind, kindLabel: CALENDAR_KIND_LABELS[e.kind === 'camp' ? 'camp' : 'tournament'], title: e.title,
        summary: [when, priceText].filter(Boolean).join(' · '), priceText, cancelText, cancelLine: cancelText.replace(/\.$/, ''),
        statusLabel: e.status === 'published' ? null : EVENT_STATUS_LABELS[e.status],
        whenText: when,
      },
    })
  }
  return out
}

const startYearOf = (civilStart: string): number | null => (/^\d{4}-\d{2}-\d{2}/.test(civilStart) ? Number(civilStart.slice(0, 4)) : null)
const lessonTypeOf = (kind: OfferingKind): 'private' | 'group' | null => (kind === 'private' ? 'private' : kind === 'semi_private' || kind === 'group' ? 'group' : null)

export async function allOfferings(db: Db, providerId: string, userId: string, tab: 'lessons' | 'hitting'): Promise<{ current: LessonItem[]; past: LessonItem[] }> {
  const timeZone = await providerTimeZone(db, providerId)
  const rows = await db.query<OfferingRow & { past: boolean; visibility: 'public' | 'clients' | 'invite' }>(
    `SELECT ${OFFERING_CARD_SQL('$3', '$4')}, o.visibility, (o.status = 'archived' OR NOT EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.ends_at > COALESCE($4::timestamptz, now()))) AS past
     FROM offerings o WHERE o.provider_id = $1 AND o.kind = ANY($2)`, [providerId, TAB_KINDS[tab], todayIn(timeZone, businessNow()), fixtureBusinessNow()])
  const cards = await offeringCards(db, rows, timeZone, providerId)
  const hosted = tab === 'lessons' ? await hostedEvents(db, userId) : []
  const income = await incomeFlags(db, rows.map((r) => r.id), hosted.map((e) => e.item.id))
  const all = [
    ...rows.map((r, i) => ({ past: r.past, at: `${r.startDate} ${r.startTime}`, lead: r.kind === 'private' && r.title.trim() === KIND_LABELS.private && r.visibility !== 'invite' && r.audience !== 'juniors', item: { ...cards[i], type: 'offering' as const, lessonType: lessonTypeOf(r.kind), startYear: startYearOf(r.startDate), hasIncome: income.offerings.has(r.id) } })),
    ...hosted.map((e) => ({ ...e, lead: false, item: { ...e.item, type: 'event' as const, lessonType: 'camps' as const, startYear: startYearOf(e.at), hasIncome: income.events.has(e.item.id) } })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.item.id.localeCompare(b.item.id))
  const open = all.filter((x) => !x.past)
  return { current: [...open.filter((x) => x.lead), ...open.filter((x) => !x.lead)].map((x) => x.item), past: all.filter((x) => x.past).reverse().map((x) => x.item) }
}

// Build 81: income marker for Me → Sessions (I offer), past + upcoming.
// True when the provider has taken or is owed money on the offering/event:
// a priced, live booking (kept late-cancel/no-show fees count) or any card
// payment, outside receipt or live claim behind it. Scoped to this provider's
// own rows only — the caller already filters by provider/host.
async function incomeFlags(db: Db, offeringIds: string[], eventIds: string[]): Promise<{ offerings: Set<string>; events: Set<string> }> {
  const offerings = new Set((await db.query<{ id: string }>(`
    SELECT DISTINCT b.offering_id AS id FROM bookings b WHERE b.offering_id = ANY($1::text[])
      AND b.price_cents > 0
      AND b.status NOT IN ('cancelled', 'expired', 'declined')
      AND b.payment_status NOT IN ('refunded', 'waived')
    UNION
    SELECT DISTINCT b.offering_id AS id FROM payments p JOIN bookings b ON b.id = p.booking_id
      WHERE b.offering_id = ANY($1::text[]) AND p.purpose <> 'card_setup'
      AND p.status IN ('succeeded', 'partially_refunded', 'disputed') AND p.amount_cents - p.refunded_cents > 0
    UNION
    SELECT DISTINCT b.offering_id AS id FROM outside_receipts r JOIN bookings b ON b.id = r.booking_id WHERE b.offering_id = ANY($1::text[])
    UNION
    SELECT DISTINCT b.offering_id AS id FROM claim_checks c JOIN bookings b ON b.id = c.booking_id
      WHERE b.offering_id = ANY($1::text[]) AND c.claim_cents > c.back_cents`, [offeringIds])).map((r) => r.id))
  const events = new Set((await db.query<{ id: string }>(`
    SELECT DISTINCT r.event_id AS id FROM event_registrations r WHERE r.event_id = ANY($1::text[])
      AND r.price_cents > 0
      AND r.status NOT IN ('cancelled', 'expired', 'declined', 'withdrawn')
      AND r.payment_status NOT IN ('refunded', 'waived')
    UNION
    SELECT DISTINCT r.event_id AS id FROM outside_receipts o JOIN event_registrations r ON r.id = o.registration_id WHERE r.event_id = ANY($1::text[])
    UNION
    SELECT DISTINCT r.event_id AS id FROM claim_checks c JOIN event_registrations r ON r.id = c.registration_id
      WHERE r.event_id = ANY($1::text[]) AND c.claim_cents > c.back_cents`, [eventIds])).map((r) => r.id))
  return { offerings, events }
}

export async function offeringsTab(db: Db, providerId: string, userId: string, tab: 'lessons' | 'hitting', schedule: 'weekly' | 'once') {
  const timeZone = await providerTimeZone(db, providerId)
  const fixtureTime = fixtureBusinessNow()
  const today = todayIn(timeZone, fixtureTime ?? new Date())
  const kinds = TAB_KINDS[tab] as readonly string[]
  const weekly = schedule === 'weekly'
  const entries = (await loadEntries(db, providerId, userId, today, addDays(today, 13), timeZone))
    .filter((e) => e.offeringKind && kinds.includes(e.offeringKind) && e.weekly === weekly).slice(0, 30)
  const upcoming: { date: string; title: string; items: CalendarItem[] }[] = []
  for (const e of entries) {
    const last = upcoming.at(-1)
    if (last?.date === e.date) last.items.push(e.item)
    else upcoming.push({ date: e.date, title: dayTitle(e.date, today, timeZone), items: [e.item] })
  }
  const rows = await db.query<OfferingRow>(
    `SELECT ${OFFERING_CARD_SQL('$4', '$5')}
     FROM offerings o WHERE o.provider_id = $1 AND o.status = 'active' AND o.kind = ANY($2) AND (o.repeat_weekdays IS NOT NULL) = $3
       AND (o.repeat_weekdays IS NOT NULL OR o.start_date >= $4::date)
     ORDER BY o.start_date, o.start_time, o.id`, [providerId, kinds, weekly, today, fixtureTime])
  const shown = new Set(weekly ? [] : entries.filter((e) => !e.item.cancelled).map((e) => e.offeringId))
  const offerings = await offeringCards(db, rows.filter((o) => !shown.has(o.id)), timeZone, providerId)
  const noun = tab === 'hitting' ? 'paid hitting times' : 'lessons'
  return {
    upcoming, offerings,
    upcomingEmpty: COACH_CALENDAR_COPY.nothingComingUp,
    offeringsEmpty: !weekly && upcoming.length ? null : `No ${weekly ? 'weekly' : 'one-time'} ${noun} yet.`,
    emptyText: upcoming.length || offerings.length ? null : weekly ? `No weekly ${noun} yet.` : `No one-time ${noun} coming up.`,
    addLabel: tab === 'hitting' ? 'Add paid hitting times' : 'Add a lesson',
  }
}

type TabKey = keyof typeof COACH_TAB_LABELS

async function notPaidPlayers(db: Db, providerId: string): Promise<number> {
  const { sessions, events } = await unpaidBy(db, providerId, fixtureBusinessNow())
  return new Set([...sessions.values(), ...events.values()].flatMap((s) => [...s])).size
}

export async function coachNav(db: Db, providerId: string, userId: string) {
  const row = await maybeOne<{ coaching: boolean; hitting: boolean; charges: boolean; hosts: boolean; unread: number; timezone: string }>(db,
    `SELECT pr.timezone, pr.offers_coaching AS coaching, pr.offers_hitting AS hitting, (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL) AS charges,
       EXISTS (SELECT 1 FROM event_hosts h WHERE h.user_id = $2 AND h.status = 'accepted') AS hosts,
       (SELECT count(*) FROM notifications n WHERE n.user_id = $2 AND n.read_at IS NULL)::int AS unread
     FROM providers pr WHERE pr.id = $1`, [providerId, userId])
  if (!row) throw fail.notFound('Coach')
  const unpaid = await notPaidPlayers(db, providerId)
  const keys: TabKey[] = ['calendar', ...(row.coaching ? ['lessons' as const] : []), ...(row.hitting ? ['hitting' as const] : []), ...(row.coaching || row.hosts ? ['events' as const] : []), 'money']
  const add = [...(row.coaching ? ['lesson' as const, 'group' as const] : []), ...(row.hitting ? ['hitting' as const] : []), ...(row.coaching ? ['camp' as const, 'tournament' as const] : [])]
  return {
    tabs: keys.map((key) => ({ key, label: COACH_TAB_LABELS[key], badge: key === 'money' && unpaid > 0 ? unpaid : null })),
    add: add.map((key) => ({ key, label: COACH_ADD_LABELS[key] })),
    menu: (Object.keys(COACH_MENU_LABELS) as (keyof typeof COACH_MENU_LABELS)[]).map((key) => ({ key, label: COACH_MENU_LABELS[key] })),
    unreadNotifications: row.unread,
    today: todayIn(row.timezone, businessNow()),
    moneyNotice: row.charges ? null : MONEY_NOTICE,
  }
}
