import { z } from 'zod'
import { AGE_RANGE_MAX, AGE_RANGE_MIN, audienceForAgeRange } from '@/lib/age-range'
import { BOOKING_COPY, ERROR_REASONS, MOVE_COPY, nameList, OFFERING_KINDS, PAY_METHOD_LABELS, SERIES_GAP_COPY, SERIES_MOVE_COPY, SERIES_STATUS_COPY, TIERS, type LevelSystem, type OfferingKind, type Tier } from '@/lib/format'
import { CARD_TIMINGS, PAY_METHODS, type OfferingCardTiming, type PayMethod } from '@/lib/pay-methods'
import { checkMethods } from '../payments/payhow'
import { addDays, datesList, formatDateTime, formatTime, todayIn, zonedParts, zonedToUtc } from '@/lib/time'
import { maybeOne, tx, updateRow, type Db } from '../../db'
import { forEachIsolated } from '../../isolate'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { isoDate, optionalText, sessionPrice, updateShape, wallTime } from '../../schemas'
import { getCourt } from '../providers/courts'
import { postGroupCourtChanged, postGroupLessonMoved } from '../messaging/group-events'
import { OPEN_SQL, OPEN_STATUSES } from '../bookings/status'

const LIVE_BOOKING_SQL = `('held','invited','confirmed','offered','attended','no_show')`
import { requireProvider, type ProviderSettings } from '../providers/profile'
import { expand, GENERATION_HORIZON_DAYS, type RecurrenceSpec } from './recurrence'
import { checkHolidays, checkOverlaps, type OverlapChoice } from './overlap'
import { cancelSession, lockSession, markMovedByCoach, placeBooking, recordMovedFrom, refreshOfferDeadlines, type Effects } from '../bookings/engine'
import { postBookingMovedUpdate } from '../bookings/booking-updates'
import { getPlayer } from '../users/players'
import { enqueue } from '../notifications/outbox'
import { bookingPath } from '../bookings/links'
import { clockText, daysText, familiesOf, lessonsNoun, moneyBackLine, namesOf, notifyFamilies, notifySeries, seriesFrom, whose } from './series-notice'
import { businessNow } from '../../business-clock'

const LEVEL_RANGES: Record<LevelSystem, [number, number]> = { utr: [1, 16.5], ntrp: [1, 7], wtn: [1, 40] }

export interface Offering {
  id: string
  providerId: string
  kind: OfferingKind
  title: string
  description: string | null
  discipline: 'singles' | 'doubles' | 'mens_doubles' | 'womens_doubles' | 'mixed_doubles' | null
  audience: 'adults' | 'juniors' | 'all'
  ageMin: number | null
  ageMax: number | null
  capacity: number
  priceCents: number
  methods: PayMethod[]
  cardTiming: OfferingCardTiming | null
  acceptsCredits: boolean
  levelSystem: LevelSystem | null
  levelMin: number | null
  levelMax: number | null
  levelTiers: Tier[] | null
  visibility: 'public' | 'clients' | 'invite'
  courtId: string | null
  locationName: string | null
  locationNote: string | null
  timezone: string
  startDate: string
  startTime: string
  durationMinutes: number
  slotsPerDay: number
  repeatWeekdays: number[] | null
  repeatEveryWeeks: number
  endDate: string | null
  status: 'active' | 'archived'
}

const OFFERING_COLUMNS = `o.id, o.provider_id AS "providerId", o.kind, o.title, o.description, o.discipline, o.audience,
  o.age_min AS "ageMin", o.age_max AS "ageMax",
  o.capacity, o.price_cents AS "priceCents", o.pay_methods AS methods, o.card_timing AS "cardTiming", o.accepts_credits AS "acceptsCredits",
  o.level_system AS "levelSystem", o.level_min AS "levelMin", o.level_max AS "levelMax", o.level_tiers AS "levelTiers", o.visibility,
  o.court_id AS "courtId", o.location_name AS "locationName", o.location_note AS "locationNote", o.timezone,
  o.start_date AS "startDate", to_char(o.start_time, 'HH24:MI') AS "startTime", o.duration_minutes AS "durationMinutes",
  o.slots_per_day AS "slotsPerDay", o.repeat_weekdays AS "repeatWeekdays", o.repeat_every_weeks AS "repeatEveryWeeks",
  o.end_date AS "endDate", o.status`

const scheduleFields = {
  startDate: isoDate,
  startTime: wallTime,
  durationMinutes: z.number().int().min(15).max(480),
  slotsPerDay: z.number().int().min(1).max(16).default(1),
  repeatWeekdays: z.array(z.number().int().min(0).max(6)).max(7).nullish().transform((v) => (v?.length ? [...new Set(v)].sort() : null)),
  repeatEveryWeeks: z.number().int().min(1).max(4).default(1),
  endDate: isoDate.nullish().transform((v) => v ?? null),
}

const detailFields = {
  title: z.string().trim().min(1).max(120),
  description: optionalText(2000),
  discipline: z.enum(['singles', 'doubles', 'mens_doubles', 'womens_doubles', 'mixed_doubles']).nullish().transform((v) => v ?? null),
  audience: z.enum(['adults', 'juniors', 'all']).default('adults'),
  ageMin: z.number().int().min(AGE_RANGE_MIN).max(AGE_RANGE_MAX).nullish().transform((v) => v ?? null),
  ageMax: z.number().int().min(AGE_RANGE_MIN).max(AGE_RANGE_MAX).nullish().transform((v) => v ?? null),
  capacity: z.number().int().min(1).max(40),
  priceCents: sessionPrice,
  methods: z.array(z.enum(PAY_METHODS)).max(PAY_METHODS.length).default([]),
  cardTiming: z.enum(CARD_TIMINGS).nullish().transform((v) => v ?? null),
  acceptsCredits: z.boolean().default(false),
  levelSystem: z.enum(['utr', 'ntrp', 'wtn']).nullish().transform((v) => v ?? null),
  levelMin: z.number().nullish().transform((v) => v ?? null),
  levelMax: z.number().nullish().transform((v) => v ?? null),
  levelTiers: z.array(z.enum(TIERS)).max(TIERS.length).nullish().transform((v) => (v?.length ? [...new Set(v)] : null)),
  visibility: z.enum(['public', 'clients', 'invite']).default('public'),
  courtId: z.string().nullish().transform((v) => v ?? null),
  locationName: optionalText(120),
  locationNote: optionalText(500),
}

export const offeringInput = z.object({ kind: z.enum(OFFERING_KINDS), ...detailFields, ...scheduleFields })
export const offeringUpdateInput = z.object({ offeringId: z.string(), ...updateShape({ ...detailFields, ...scheduleFields }) })

type OfferingFields = Omit<Offering, 'id' | 'providerId' | 'timezone' | 'status'>

async function validate(db: Db, provider: ProviderSettings, o: OfferingFields): Promise<void> {
  if (o.kind === 'hitting' ? !provider.offersHitting : !provider.offersCoaching) {
    throw fail.forbidden(o.kind === 'hitting' ? 'Turn on paid hitting in your settings first.' : 'Turn on coaching in your settings first.')
  }
  if (o.priceCents > 0 && o.priceCents < 100) throw fail.badRequest('Set a price of at least $1, or make it free.')
  if (o.acceptsCredits && o.priceCents === 0) throw fail.badRequest('Free lessons don’t use packages.')
  if (o.kind === 'private' && o.capacity !== 1) throw fail.badRequest('Private lessons are for one player.')
  if (o.kind === 'semi_private' && (o.capacity < 2 || o.capacity > 4)) throw fail.badRequest('A lesson of this size takes 2–4 players.')
  if (o.slotsPerDay > 1 && o.capacity !== 1) throw fail.badRequest('Open slots are one player each.')
  if (o.discipline && ['mens_doubles', 'womens_doubles', 'mixed_doubles'].includes(o.discipline) && o.kind !== 'group' && o.kind !== 'semi_private') {
    throw fail.badRequest('Men’s, women’s, and mixed formats are for groups.')
  }
  if (o.levelSystem) {
    const [lo, hi] = LEVEL_RANGES[o.levelSystem]
    for (const v of [o.levelMin, o.levelMax]) if (v !== null && (v < lo || v > hi)) throw fail.badRequest(`${o.levelSystem.toUpperCase()} levels run ${lo}–${hi}.`)
    if (o.levelMin !== null && o.levelMax !== null && o.levelMin > o.levelMax) throw fail.badRequest('Minimum level is above the maximum.')
  } else if (o.levelMin !== null || o.levelMax !== null) {
    throw fail.badRequest('Choose a rating system for the level range.')
  }
  if (o.ageMin !== null && o.ageMax !== null && o.ageMin > o.ageMax) throw fail.badRequest('Minimum age is above the maximum.')
  if (o.audience !== 'adults' && provider.safetyStatus !== 'verified') {
    throw fail.forbidden('Sessions for juniors need a completed safety check (Settings → Coaching & paid hitting).')
  }
  if (o.courtId && !(await getCourt(db, provider.id, o.courtId))) throw fail.notFound('Court')
  if (o.endDate && o.endDate < o.startDate) throw fail.badRequest('End date is before the start date.')
}

function toSpec(o: Pick<Offering, 'timezone' | 'startDate' | 'startTime' | 'durationMinutes' | 'slotsPerDay' | 'repeatWeekdays' | 'repeatEveryWeeks' | 'endDate'>): RecurrenceSpec {
  return { ...o }
}

async function studentsOf(t: Db, offeringId: string): Promise<{ playerId: string }[]> {
  return t.query<{ playerId: string }>(`SELECT DISTINCT b.player_id AS "playerId" FROM bookings b JOIN sessions s ON s.id = b.session_id
    WHERE b.offering_id = $1 AND b.player_id IS NOT NULL AND b.status IN ${OPEN_SQL} AND s.starts_at > $2::timestamptz AND s.status = 'scheduled'`, [offeringId, businessNow()])
}

async function cancelledDays(db: Db, offering: Pick<Offering, 'id' | 'timezone'>): Promise<Set<string>> {
  return new Set((await db.query<{ startsAt: Date }>(
    `SELECT starts_at AS "startsAt" FROM sessions WHERE offering_id = $1 AND status = 'cancelled' AND NOT series_cancel AND starts_at > $2::timestamptz
     UNION ALL SELECT original_starts_at FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND original_starts_at IS NOT NULL AND original_starts_at > $2::timestamptz`, [offering.id, businessNow()]))
    .map((c) => zonedParts(new Date(c.startsAt), offering.timezone).date))
}

export async function generateSessions(db: Db, offering: Offering, from: string, through: string, skipDays?: Set<string>): Promise<number> {
  const now = businessNow().getTime()
  const skip = skipDays ?? await cancelledDays(db, offering)
  const keptDays = new Set((await db.query<{ startsAt: Date }>(
    `SELECT starts_at AS "startsAt" FROM sessions WHERE offering_id = $1 AND detached AND status = 'scheduled' AND starts_at > $2::timestamptz`, [offering.id, businessNow()]))
    .map((k) => zonedParts(new Date(k.startsAt), offering.timezone).date))
  const occurrences = expand(toSpec(offering), from, through).filter((o) => {
    const day = zonedParts(o.startsAt, offering.timezone).date
    return o.startsAt.getTime() > now && !keptDays.has(day) && !skip.has(day)
  })
  for (const o of occurrences) {
    await db.query(
      `INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (offering_id, starts_at) WHERE status <> 'cancelled' DO NOTHING`,
      [newId('ses'), offering.id, offering.providerId, o.startsAt, o.endsAt, offering.capacity, offering.priceCents])
  }
  await db.query(`UPDATE offerings SET generated_through = $2 WHERE id = $1`, [offering.id, through])
  return occurrences.length
}

export interface SeriesGap { startsAt: Date; text: string; date: string; addBackLabel: string | null }

export async function seriesGaps(db: Db, offering: Offering, through: Date | null): Promise<SeriesGap[]> {
  if (!offering.repeatWeekdays?.length || !through) return []
  const fmt = (at: Date) => formatDateTime(at, offering.timezone, { hour: undefined, minute: undefined })
  const rows = await db.query<{ startsAt: Date; status: string; seriesCancel: boolean; reason: string | null }>(
    `SELECT starts_at AS "startsAt", status, series_cancel AS "seriesCancel", cancel_reason AS reason FROM sessions WHERE offering_id = $1 AND starts_at > $3::timestamptz AND starts_at <= $2`, [offering.id, through, businessNow()])
  const dayOf = (at: Date | string) => zonedParts(new Date(at), offering.timezone).date
  const live = new Set(rows.filter((r) => r.status === 'scheduled').map((r) => dayOf(r.startsAt)))
  const cancelled = rows.filter((r) => r.status === 'cancelled' && !r.seriesCancel && !live.has(dayOf(r.startsAt)))
  const removed = rows.filter((r) => r.status === 'cancelled' && r.seriesCancel && !live.has(dayOf(r.startsAt)))
  const anyRow = new Set(rows.map((r) => dayOf(r.startsAt)))
  const why = new Map((await db.query<{ date: string; reason: string; detail: string | null }>(`SELECT date::text, reason, detail FROM series_skips WHERE offering_id = $1`, [offering.id])).map((r) => [r.date, r]))
  const add = offering.status === 'active' ? SERIES_GAP_COPY.addBack : null
  const today = todayIn(offering.timezone, businessNow())
  const last = zonedParts(through, offering.timezone).date
  const skipped = expand(toSpec(offering), today, last).filter((o) => o.startsAt.getTime() > businessNow().getTime())
    .filter((o) => !anyRow.has(zonedParts(o.startsAt, offering.timezone).date))
  const skippedText = (at: Date) => {
    const r = why.get(dayOf(at))
    if (r?.reason === 'holiday') return SERIES_GAP_COPY.skippedHoliday.replace('{date}', fmt(at))
    return r?.reason === 'event' && r.detail ? SERIES_GAP_COPY.skippedEvent.replace('{date}', fmt(at)).replace('{event}', r.detail) : SERIES_GAP_COPY.skipped.replace('{date}', fmt(at))
  }
  return [
    ...cancelled.map((r) => ({ startsAt: new Date(r.startsAt), text: `${SERIES_GAP_COPY.cancelled.replace('{date}', fmt(new Date(r.startsAt)))}${r.reason ? ` · ${r.reason}` : ''}`, date: dayOf(r.startsAt), addBackLabel: add })),
    ...removed.map((r) => ({ startsAt: new Date(r.startsAt), text: SERIES_GAP_COPY.removed.replace('{date}', fmt(new Date(r.startsAt))), date: dayOf(r.startsAt), addBackLabel: add })),
    ...skipped.map((o) => ({ startsAt: o.startsAt, text: skippedText(o.startsAt), date: dayOf(o.startsAt), addBackLabel: add })),
    ...[...why.keys()].filter((d) => d > last && d >= today && !live.has(d)).map((d) => {
      const at = zonedToUtc(d, offering.startTime.slice(0, 5), offering.timezone)
      return { startsAt: at, text: skippedText(at), date: d, addBackLabel: add }
    }),
  ].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
}

export async function getOffering(db: Db, offeringId: string): Promise<Offering | null> {
  return maybeOne<Offering>(db, `SELECT ${OFFERING_COLUMNS} FROM offerings o WHERE o.id = $1`, [offeringId])
}

export async function requireOwnOffering(db: Db, providerId: string, offeringId: string): Promise<Offering> {
  const offering = await getOffering(db, offeringId)
  if (!offering || offering.providerId !== providerId) throw fail.notFound('Session series')
  return offering
}

export async function listOfferings(db: Db, providerId: string): Promise<Offering[]> {
  return db.query<Offering>(`SELECT ${OFFERING_COLUMNS} FROM offerings o WHERE o.provider_id = $1 AND o.status = 'active' ORDER BY o.created_at DESC, o.id DESC`, [providerId])
}

export interface EventOverlap { eventId: string; title: string; date: string }

async function eventOverlaps(db: Db, providerId: string, offeringId: string): Promise<EventOverlap[]> {
  return db.query<EventOverlap>(
    `SELECT DISTINCT e.id AS "eventId", e.title, d.date::text AS date
     FROM sessions s JOIN event_days d ON d.starts_at < s.ends_at AND d.ends_at > s.starts_at AND d.status = 'scheduled'
     JOIN events e ON e.id = d.event_id AND e.status IN ('draft','published')
     JOIN event_hosts h ON h.event_id = e.id AND h.status = 'accepted' JOIN providers hp ON hp.user_id = h.user_id AND hp.id = $1
     WHERE s.offering_id = $2 AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz
     ORDER BY date LIMIT 20`, [providerId, offeringId, businessNow()])
}

const DEFAULT_START_TIME = '18:00'

function lastSlotStart(o: { startDate: string; startTime: string; slotsPerDay: number; durationMinutes: number }, timeZone: string): number {
  const first = zonedToUtc(o.startDate, o.startTime, timeZone).getTime()
  const step = o.durationMinutes * 60_000
  const midnight = zonedToUtc(addDays(o.startDate, 1), '00:00', timeZone).getTime()
  const slots = Math.max(1, Math.min(o.slotsPerDay, Math.ceil((midnight - first) / step)))
  return first + (slots - 1) * step
}

const CLOSE_MINUTES = 22 * 60
const EARLIEST_MINUTES = 7 * 60

type Busy = { startsAt: Date | string; endsAt: Date | string }

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const minutesOf = (time: string) => { const [h, m] = time.split(':').map(Number); return h * 60 + m }

export function startOn(date: string, timeZone: string, now = new Date(), busy: Busy[] = [], usual: string = DEFAULT_START_TIME): { date: string; time: string } | null {
  const today = zonedParts(now, timeZone).date
  if (date < today) return null
  let earliest = 0
  if (date === today) {
    const inAnHour = zonedParts(new Date(now.getTime() + 3_600_000), timeZone)
    if (inAnHour.date !== today) return null
    earliest = Math.ceil(minutesOf(inAnHour.time) / 60) * 60
  }
  const sameDay = busy.filter((b) => zonedParts(new Date(b.startsAt), timeZone).date === date)
  if (!sameDay.length) {
    const at = Math.max(minutesOf(usual.slice(0, 5)), earliest)
    return at + 60 <= CLOSE_MINUTES ? { date, time: clock(at) } : null
  }
  const first = Math.min(...sameDay.map((b) => minutesOf(zonedParts(new Date(b.startsAt), timeZone).time)))
  const free = (at: number) => {
    const start = zonedToUtc(date, clock(at), timeZone).getTime()
    const end = start + 3_600_000
    return !sameDay.some((b) => new Date(b.startsAt).getTime() < end && new Date(b.endsAt).getTime() > start)
  }
  for (let at = Math.max(Math.ceil(first / 60) * 60, earliest); at + 60 <= CLOSE_MINUTES; at += 60) if (free(at)) return { date, time: clock(at) }
  const usualAt = minutesOf(usual.slice(0, 5))
  if (usualAt >= earliest && usualAt + 60 <= first && free(usualAt)) return { date, time: clock(usualAt) }
  for (let at = Math.max(EARLIEST_MINUTES, earliest); at + 60 <= Math.min(first, CLOSE_MINUTES); at += 60) if (free(at)) return { date, time: clock(at) }
  return null
}

export function defaultStart(timeZone: string, now = new Date(), busy: Busy[] = [], usual: string = DEFAULT_START_TIME): { date: string; time: string } {
  const today = zonedParts(now, timeZone).date
  return startOn(today, timeZone, now, busy, usual) ?? startOn(addDays(today, 1), timeZone, now, busy, usual) ?? { date: addDays(today, 1), time: usual.slice(0, 5) }
}

export async function usualStart(db: Db, providerId: string): Promise<string> {
  const booked = await maybeOne<{ time: string }>(db,
    `SELECT to_char(s.starts_at AT TIME ZONE pr.timezone, 'HH24:MI') AS time, count(*) AS n FROM sessions s JOIN providers pr ON pr.id = s.provider_id
     WHERE s.provider_id = $1 AND s.status <> 'cancelled' AND s.starts_at > $2::timestamptz - interval '60 days' AND s.starts_at < $2::timestamptz + interval '60 days'
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ${LIVE_BOOKING_SQL})
     GROUP BY 1 ORDER BY n DESC, time LIMIT 1`, [providerId, businessNow()])
  if (booked) return booked.time
  const row = await maybeOne<{ time: string }>(db,
    `SELECT time FROM (
       SELECT to_char(s.starts_at AT TIME ZONE pr.timezone, 'HH24:MI') AS time FROM sessions s JOIN providers pr ON pr.id = s.provider_id
       WHERE s.provider_id = $1 AND s.status <> 'cancelled' AND s.starts_at > $2::timestamptz - interval '60 days' AND s.starts_at <= $2::timestamptz
       UNION ALL
       SELECT to_char(o.start_time, 'HH24:MI') FROM offerings o WHERE o.provider_id = $1 AND o.status = 'active' AND o.repeat_weekdays IS NOT NULL
     ) t GROUP BY time ORDER BY count(*) DESC, time LIMIT 1`, [providerId, businessNow()])
  return row?.time ?? DEFAULT_START_TIME
}

export async function busyBetween(db: Db, providerId: string, from: Date, to: Date, opts: { skipEmptyVirtual?: boolean } = {}): Promise<Busy[]> {
  return db.query<Busy>(
    `SELECT s.starts_at AS "startsAt", s.ends_at AS "endsAt" FROM sessions s JOIN offerings so ON so.id = s.offering_id
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at < $3 AND s.ends_at > $2
       AND NOT ($4::boolean AND so.booked_from_availability AND NOT EXISTS (SELECT 1 FROM bookings sb WHERE sb.session_id = s.id AND sb.status NOT IN ('cancelled','late_cancelled','expired','declined')))
     UNION ALL
     SELECT d.starts_at, d.ends_at FROM event_days d JOIN events e ON e.id = d.event_id
     WHERE d.status = 'scheduled' AND e.status IN ('draft','published') AND d.starts_at < $3 AND d.ends_at > $2
       AND EXISTS (SELECT 1 FROM event_hosts h JOIN providers pr ON pr.user_id = h.user_id WHERE h.event_id = e.id AND h.status = 'accepted' AND pr.id = $1)`,
    [providerId, from, to, Boolean(opts.skipEmptyVirtual)])
}

export async function createOffering<T = null>(db: Db, providerId: string, raw: z.output<typeof offeringInput>, inSameTx?: (t: Db, offering: Offering) => Promise<T>, beforeInsert?: (t: Db) => Promise<void>): Promise<{ offering: Offering; sessionsCreated: number; eventOverlaps: EventOverlap[]; extra: T | null }> {
  const provider = await requireProvider(db, providerId)
  const input = { ...raw, ...(await checkMethods(db, providerId, raw.priceCents, raw.methods, raw.cardTiming)) }
  input.audience = audienceForAgeRange(input.ageMin ?? null, input.ageMax ?? null, input.audience)
  await validate(db, provider, input)
  if (!input.repeatWeekdays && lastSlotStart(input, provider.timezone) <= businessNow().getTime()) {
    throw fail.badRequest(ERROR_REASONS.start_passed, { reason: 'start_passed' })
  }
  const id = newId('off')
  return tx(async (t) => {
    if (beforeInsert) await beforeInsert(t)
    await t.query(
      `INSERT INTO offerings (id, provider_id, kind, title, description, discipline, audience, capacity, price_cents,
         pay_methods, accepts_credits, level_system, level_min, level_max, visibility, court_id, location_name,
         location_note, timezone, start_date, start_time, duration_minutes, slots_per_day, repeat_weekdays,
         repeat_every_weeks, end_date, level_tiers, card_timing, age_min, age_max)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30)`,
      [id, providerId, input.kind, input.title, input.description, input.discipline, input.audience, input.capacity,
        input.priceCents, input.methods, input.acceptsCredits, input.levelSystem, input.levelMin, input.levelMax,
        input.visibility, input.courtId, input.locationName, input.locationNote, provider.timezone, input.startDate,
        input.startTime, input.durationMinutes, input.slotsPerDay, input.repeatWeekdays, input.repeatEveryWeeks, input.endDate, input.levelTiers, input.cardTiming,
        input.ageMin ?? null, input.ageMax ?? null])
    const offering = (await getOffering(t, id))!
    const today = todayIn(provider.timezone, businessNow())
    const sessionsCreated = await generateSessions(t, offering, today, addDays(today, GENERATION_HORIZON_DAYS))
    if (sessionsCreated === 0) throw fail.badRequest('That schedule has no upcoming dates. Check the start date, days, and end date.')
    const extra = inSameTx ? await inSameTx(t, offering) : null
    return { offering, sessionsCreated, eventOverlaps: await eventOverlaps(t, providerId, id), extra }
  })
}


const SCHEDULE_KEYS = ['startDate', 'startTime', 'durationMinutes', 'slotsPerDay', 'repeatWeekdays', 'repeatEveryWeeks', 'endDate'] as const

export type OfferingUpdate = { offering: Offering; keptWithBookings: number; notice: string | null; eventOverlaps: EventOverlap[]; effects: Effects; told: string[]; timeChanged: boolean }

export async function updateOffering(db: Db, providerId: string, input: z.output<typeof offeringUpdateInput>, choice: OverlapChoice = {}, opts: { allowMove?: boolean; fromStart?: Date } = {}): Promise<OfferingUpdate> {
  return tx((t) => applyOfferingUpdate(t, providerId, input, choice, opts))
}

export async function applyOfferingUpdate(t: Db, providerId: string, input: z.output<typeof offeringUpdateInput>, choice: OverlapChoice = {}, opts: { allowMove?: boolean; fromStart?: Date } = {}): Promise<OfferingUpdate> {
  const current = await requireOwnOffering(t, providerId, input.offeringId)
  const provider = await requireProvider(t, providerId)
  const { offeringId, ...changes } = input
  const merged = { ...current, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) } as Offering
  const next = { ...merged, ...(await checkMethods(t, providerId, merged.priceCents, merged.methods, changes.cardTiming ?? merged.cardTiming)) }
  next.audience = audienceForAgeRange(next.ageMin ?? null, next.ageMax ?? null, next.audience)
  await validate(t, provider, next)
  if (next.capacity < current.capacity) {
    const [worst] = await t.query<{ n: number; startsAt: Date }>(
      `SELECT count(*)::int AS n, s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz AND b.status IN ${OPEN_SQL}
       GROUP BY s.id ORDER BY n DESC, s.starts_at LIMIT 1`, [offeringId, businessNow()])
    if (worst && worst.n > next.capacity) {
      const date = formatDateTime(worst.startsAt, current.timezone, { hour: undefined, minute: undefined }).replace(',', '')
      throw fail.conflict(SERIES_STATUS_COPY.capacityFloor.replace('{n}', String(worst.n)).replace('{date}', date).replace('{n}', String(worst.n)), { reason: 'capacity_below_booked' })
    }
  }
  const scheduleChanged = SCHEDULE_KEYS.some((k) => JSON.stringify(next[k]) !== JSON.stringify(current[k]))

  const timeOnly = scheduleChanged && SCHEDULE_KEYS.every((k) => k === 'startTime' || k === 'durationMinutes' || JSON.stringify(next[k]) === JSON.stringify(current[k]))
  const moveBooked = current.visibility === 'invite' && timeOnly

  const endOnly = scheduleChanged && SCHEDULE_KEYS.every((k) => k === 'endDate' || JSON.stringify(next[k]) === JSON.stringify(current[k]))
  const effects: Effects = { refunds: [], charges: [] }
  const collect = (e: Effects) => { effects.refunds.push(...e.refunds); effects.charges.push(...e.charges) }

  if (scheduleChanged && !endOnly && !opts.allowMove && await maybeOne(t,
    `SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz AND b.status IN ${OPEN_SQL}${opts.fromStart ? ` AND s.starts_at >= $3::timestamptz` : ''}`, opts.fromStart ? [offeringId, businessNow(), opts.fromStart] : [offeringId, businessNow()])) {
    throw fail.conflict(MOVE_COPY.needPreview, { reason: 'move_needed', preview: 'offering', id: offeringId })
  }
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [providerId])
  const [{ since }] = await t.query<{ since: Date }>(`SELECT clock_timestamp() AS since`)
  const skipDays = await cancelledDays(t, current)
  await updateRow(t, 'offerings', offeringId, {
    title: next.title, description: next.description, discipline: next.discipline, audience: next.audience,
    age_min: next.ageMin, age_max: next.ageMax,
    capacity: next.capacity, price_cents: next.priceCents, pay_methods: next.methods, card_timing: next.cardTiming, accepts_credits: next.acceptsCredits,
    level_system: next.levelSystem, level_min: next.levelMin, level_max: next.levelMax, level_tiers: next.levelTiers, visibility: next.visibility,
    court_id: next.courtId, location_name: next.locationName, location_note: next.locationNote, start_date: next.startDate,
    start_time: next.startTime, duration_minutes: next.durationMinutes, slots_per_day: next.slotsPerDay,
    repeat_weekdays: next.repeatWeekdays, repeat_every_weeks: next.repeatEveryWeeks, end_date: next.endDate,
  })
  await t.query(`SELECT id FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz${opts.fromStart ? ` AND starts_at >= $3::timestamptz` : ''} AND status = 'scheduled' FOR UPDATE`, opts.fromStart ? [offeringId, businessNow(), opts.fromStart] : [offeringId, businessNow()])
  await t.query(
    `UPDATE sessions SET capacity = $2, price_cents = $3, updated_at = now()
     WHERE offering_id = $1 AND starts_at > $4::timestamptz${opts.fromStart ? ` AND starts_at >= $5::timestamptz` : ''} AND status = 'scheduled' AND NOT detached`,
    opts.fromStart ? [offeringId, next.capacity, next.priceCents, businessNow(), opts.fromStart] : [offeringId, next.capacity, next.priceCents, businessNow()])
  let keptWithBookings = 0
  const notices: string[] = []
  const told = new Set<string>()
  const tell = (ids: string[]) => { for (const id of ids) told.add(id) }
  if (moveBooked) {
    const future = await t.query<{ id: string; startsAt: Date }>(`SELECT id, starts_at AS "startsAt" FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz${opts.fromStart ? ` AND starts_at >= $3::timestamptz` : ''} AND status = 'scheduled' ORDER BY starts_at`, opts.fromStart ? [offeringId, businessNow(), opts.fromStart] : [offeringId, businessNow()])
    const moved: string[] = []
    const movedFrom = new Map<string, Date>()
    for (const f of future) {
      const startsAt = zonedToUtc(zonedParts(new Date(f.startsAt), current.timezone).date, next.startTime.slice(0, 5), current.timezone)
      if (startsAt.getTime() <= businessNow().getTime()) {
        notices.push(`Today’s lesson stays at ${formatTime(f.startsAt, current.timezone)} because ${formatTime(startsAt, current.timezone)} has already passed.`)
        continue
      }
      if (startsAt.getTime() !== new Date(f.startsAt).getTime() && await maybeOne(t, `SELECT 1 FROM sessions WHERE offering_id = $1 AND starts_at = $2 AND id <> $3 AND status <> 'cancelled'`, [offeringId, startsAt, f.id])) {
        notices.push(`${formatDateTime(f.startsAt, current.timezone, { weekday: undefined, hour: undefined, minute: undefined })} stays at ${formatTime(f.startsAt, current.timezone)} because ${formatTime(startsAt, current.timezone)} is already taken that day.`)
        continue
      }
      await t.query(`UPDATE sessions SET starts_at = $2, ends_at = $3, detached = false, updated_at = now() WHERE id = $1`, [f.id, startsAt, new Date(startsAt.getTime() + next.durationMinutes * 60_000)])
      moved.push(f.id)
      movedFrom.set(f.id, f.startsAt)
    }
    await checkOverlaps(t, providerId, moved, choice)
    await recordMovedFrom(t, movedFrom)
    await markMovedByCoach(t, moved)
    if (next.capacity === 1) {
      for (const id of moved) {
        const sess = await lockSession(t, id)
        const bs = await t.query<{ id: string; providerId: string; playerId: string | null; playerName: string; bookedByUserId: string }>(
          `SELECT id, provider_id AS "providerId", player_id AS "playerId", player_name AS "playerName", booked_by_user_id AS "bookedByUserId"
           FROM bookings WHERE session_id = $1 AND status = ANY($2)`, [id, OPEN_STATUSES])
        for (const b of bs) await postBookingMovedUpdate(t, b, sess, movedFrom.get(id)!)
      }
    }
    for (const id of moved) await refreshOfferDeadlines(t, await lockSession(t, id))
    for (const id of moved) {
      const [g] = await t.query<{ id: string; offeringId: string; title: string; providerName: string; timezone: string; startsAt: Date }>(
        `SELECT s.id, s.offering_id AS "offeringId", o.title, u.display_name AS "providerName", o.timezone, s.starts_at AS "startsAt"
         FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id
         WHERE s.id = $1`, [id])
      if (g) await postGroupLessonMoved(t, g, movedFrom.get(id)!)
    }
    const ids = moved
    const from = await seriesFrom(t, ids, current.timezone)
    const days = next.repeatWeekdays?.length ? `${daysText(next.repeatWeekdays, false)} ` : ''
    tell(await notifySeries(t, ids, 'session.moved', (who) => `${whose(who)} ${days}${lessonsNoun(next.kind)} now start at ${clockText(next.startTime)}${from ? `, from ${from}` : ''}.${who.pending ? ' Still waiting for you to confirm.' : ''}`,
      `Same days, new time. ${SERIES_MOVE_COPY.cantMake}`, `${offeringId}:${next.startTime}:${from}`))
  } else if (endOnly && next.slotsPerDay === 1) {
    const students = current.visibility === 'invite' ? await studentsOf(t, offeringId) : []
    const cutoff = next.endDate ? zonedToUtc(addDays(next.endDate, 1), '00:00', current.timezone) : null
    if (cutoff) {
      const after = (await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at >= $2 AND starts_at > $3::timestamptz ORDER BY starts_at`, [offeringId, cutoff, businessNow()])).map((r) => r.id)
      const families = await familiesOf(t, after)
      tell(families.map((f) => f.userId))
      for (const id of after) {
        const res = await cancelSession(t, providerId, id, null, { quiet: true, bySeries: true })
        collect(res.effects)
      }
      const [last] = await t.query<{ startsAt: Date | null }>(`SELECT max(starts_at) AS "startsAt" FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz`, [offeringId, businessNow()])
      const endText = last?.startsAt ? formatDateTime(last.startsAt, current.timezone, { hour: undefined, minute: undefined }) : formatDateTime(zonedToUtc(next.endDate!, '12:00', current.timezone), current.timezone, { hour: undefined, minute: undefined })
      const days = next.repeatWeekdays?.length ? `${daysText(next.repeatWeekdays, false)} ` : ''
      await notifyFamilies(t, families, 'session.cancelled',
        (f) => `${whose(f)} ${days}${lessonsNoun(next.kind)} now end on ${endText}. ${f.bookingIds.length === 1 ? 'The lesson after that is cancelled.' : `The ${f.bookingIds.length} lessons after that are cancelled.`}`,
        (f) => moneyBackLine(t, f), `${offeringId}:end:${next.endDate}`)
    }
    const before = new Set((await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [offeringId])).map((r) => r.id))
    const today = todayIn(current.timezone, businessNow())
    await generateSessions(t, (await getOffering(t, offeringId))!, today, addDays(today, GENERATION_HORIZON_DAYS), skipDays)
    const generated = (await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at > $2::timestamptz ORDER BY starts_at`, [offeringId, businessNow()])).map((r) => r.id).filter((id) => !before.has(id))
    const holidaySkipped = next.repeatWeekdays?.length ? await checkHolidays(t, generated, choice) : []
    const skippedAdded = await checkOverlaps(t, providerId, generated.filter((id) => !holidaySkipped.includes(id)), { ...choice, events: true })
    const added = generated.filter((id) => !skippedAdded.includes(id) && !holidaySkipped.includes(id))
    if (added.length) {
      for (const { playerId } of students) {
        const player = (await getPlayer(t, playerId))!
        for (const id of added) await placeBooking(t, { session: await lockSession(t, id), player, bookedByUserId: player.userId ?? player.guardianUserId!, useCredit: true, byProvider: true, quiet: true })
      }
      const first = await lockSession(t, added[0])
      tell(await notifySeries(t, added, 'booking.invited', (who) => `${whose(who)} ${lessonsNoun(next.kind)} with ${first.providerName} now continue${next.endDate ? ` through ${formatDateTime(zonedToUtc(next.endDate, '12:00', current.timezone), current.timezone, { hour: undefined, minute: undefined })}` : ''}.`,
        `${BOOKING_COPY.confirmAll.replace('{n}', String(added.length))}.`, `${offeringId}:end:${next.endDate}`))
    }
  } else if (scheduleChanged && current.visibility === 'invite' && (current.slotsPerDay !== 1 || next.slotsPerDay !== 1)) {
    const students = await t.query<{ playerId: string }>(
      `SELECT DISTINCT b.player_id AS "playerId" FROM bookings b JOIN sessions s ON s.id = b.session_id
       WHERE b.offering_id = $1 AND b.player_id IS NOT NULL AND b.status IN ${OPEN_SQL} AND s.starts_at > $2::timestamptz AND s.status = 'scheduled'`, [offeringId, businessNow()])
    const old = await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled' ORDER BY starts_at`, [offeringId, businessNow()])
    const oldFamilies = new Map((await familiesOf(t, old.map((o) => o.id))).map((f) => [f.userId, f]))
    for (const o of old) {
      const res = await cancelSession(t, providerId, o.id, null, { quiet: true, bySeries: true })
      collect(res.effects)
    }
    const today = todayIn(current.timezone, businessNow())
    await generateSessions(t, (await getOffering(t, offeringId))!, today, addDays(today, GENERATION_HORIZON_DAYS), skipDays)
    const fresh = await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled' ORDER BY starts_at`, [offeringId, businessNow()])
    const generatedIds = fresh.map((r) => r.id)
    if (!generatedIds.length) throw fail.badRequest('That schedule has no upcoming dates. Check the start date, days, and end date.', { reason: 'no_upcoming_dates' })
    const skippedFresh = await checkOverlaps(t, providerId, generatedIds, { ...choice, events: true })
    const freshIds = generatedIds.filter((id) => !skippedFresh.includes(id))
    for (const { playerId } of students) {
      const player = (await getPlayer(t, playerId))!
      for (const id of freshIds) await placeBooking(t, { session: await lockSession(t, id), player, bookedByUserId: player.userId ?? player.guardianUserId!, useCredit: true, byProvider: true, quiet: true })
    }
    if (freshIds.length) {
      const first = await lockSession(t, freshIds[0])
      const from = await seriesFrom(t, freshIds, current.timezone)
      const days = next.repeatWeekdays?.length ? `on ${daysText(next.repeatWeekdays, true)} ` : ''
      tell(await notifySeries(t, freshIds, 'session.moved', (who) => `${whose(who)} ${lessonsNoun(next.kind)} with ${first.providerName} are now ${days}at ${clockText(next.startTime)}${from ? `, from ${from}` : ''}. ${BOOKING_COPY.confirmAll.replace('{n}', String(who.count))}.`,
        'The old times are cancelled.', `${offeringId}:${JSON.stringify(next.repeatWeekdays)}:${next.startTime}:${from}`,
        async (userId) => (oldFamilies.has(userId) ? moneyBackLine(t, oldFamilies.get(userId)!) : '')))
    }
  } else if (scheduleChanged && current.slotsPerDay === 1 && next.slotsPerDay === 1) {
    const students = current.visibility === 'invite' ? await studentsOf(t, offeringId) : []
    const moved = await movePublicSeries(t, providerId, current, next, skipDays, choice)
    collect(moved.effects)
    tell(moved.told)
    if (students.length && moved.fresh.length) {
      for (const { playerId } of students) {
        const player = (await getPlayer(t, playerId))!
        for (const id of moved.fresh) await placeBooking(t, { session: await lockSession(t, id), player, bookedByUserId: player.userId ?? player.guardianUserId!, useCredit: true, byProvider: true, quiet: true })
      }
      const first = await lockSession(t, moved.fresh[0])
      tell(await notifySeries(t, moved.fresh, 'booking.invited', (who) => `${whose(who)} ${lessonsNoun(next.kind)} with ${first.providerName} have new dates.`,
        `${BOOKING_COPY.confirmAll.replace('{n}', String(moved.fresh.length))}.`, `${offeringId}:added:${JSON.stringify(next.repeatWeekdays)}:${next.startTime}`))
    }
  } else if (scheduleChanged) {
    const kept = await t.query<{ id: string }>(
      `UPDATE sessions SET detached = true WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled'
         AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = sessions.id AND b.status IN ${OPEN_SQL})
       RETURNING id`, [offeringId, businessNow()])
    keptWithBookings = kept.length
    await t.query(
      `DELETE FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled' AND NOT detached
         AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = sessions.id)`, [offeringId, businessNow()])
    const today = todayIn(current.timezone, businessNow())
    await generateSessions(t, (await getOffering(t, offeringId))!, today, addDays(today, GENERATION_HORIZON_DAYS), skipDays)
    const fresh = await t.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled' AND NOT detached ORDER BY starts_at`, [offeringId, businessNow()])
    const freshIds = fresh.map((r) => r.id)
    await checkOverlaps(t, providerId, freshIds, { ...choice, ignoreKeptOf: offeringId, events: true })
  }
  if (next.courtId && next.courtId !== current.courtId) await postGroupCourtChangedForOffering(t, providerId, offeringId, next)
  if (PLACE_KEYS.some((k) => JSON.stringify(next[k]) !== JSON.stringify(current[k]))) tell(await tellPlace(t, offeringId, next, next.courtId !== current.courtId || (next.locationName ?? null) !== (current.locationName ?? null)))
  const goneMethods = current.methods.filter((m) => m !== 'card' && !next.methods.includes(m))
  if (goneMethods.length) tell(await tellMethodsGone(t, offeringId, goneMethods, next))
  await mergeSaveNotices(t, offeringId, since)
  return { offering: (await getOffering(t, offeringId))!, keptWithBookings, notice: notices.length ? notices.join(' ') : null, eventOverlaps: await eventOverlaps(t, providerId, offeringId), effects,
    told: await namesOf(t, told), timeChanged: scheduleChanged && !endOnly }
}

export async function extendAllSessions(db: Db): Promise<number> {
  const offerings = await db.query<Offering & { generatedThrough: string | null }>(
    `SELECT ${OFFERING_COLUMNS}, o.generated_through AS "generatedThrough" FROM offerings o
     WHERE o.status = 'active' AND o.repeat_weekdays IS NOT NULL AND (o.end_date IS NULL OR o.end_date >= CURRENT_DATE)`)
  let created = 0
  await forEachIsolated(offerings, 'offerings.extend_failed', (o) => o.id, async (offering) => {
    const today = todayIn(offering.timezone, businessNow())
    const through = addDays(today, GENERATION_HORIZON_DAYS)
    if (offering.generatedThrough && offering.generatedThrough >= through) return
    created += await tx((t) => generateSessions(t, offering, offering.generatedThrough ? addDays(offering.generatedThrough, 1) : today, through))
  })
  return created
}

const PLACE_KEYS = ['courtId', 'locationName', 'locationNote'] as const

async function placeText(t: Db, o: Pick<Offering, 'courtId' | 'locationName' | 'locationNote'>): Promise<string> {
  const court = o.courtId ? (await maybeOne<{ name: string }>(t, `SELECT name FROM courts WHERE id = $1`, [o.courtId]))?.name ?? null : null
  return [o.locationName || court, o.locationNote].filter(Boolean).join(' · ') || SERIES_MOVE_COPY.noPlace
}

async function postGroupCourtChangedForOffering(t: Db, providerId: string, offeringId: string, next: Offering): Promise<void> {
  const [sess] = await t.query<{ id: string; startsAt: Date }>(
    `SELECT s.id, s.starts_at AS "startsAt" FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ${OPEN_SQL}) ORDER BY s.starts_at LIMIT 1`, [offeringId, businessNow()])
  if (!sess) return
  const court = (await maybeOne<{ name: string }>(t, `SELECT name FROM courts WHERE id = $1 AND provider_id = $2`, [next.courtId, providerId]))?.name
  const place = await placeText(t, next)
  if (!court || !place) return
  const [coach] = await t.query<{ name: string }>(
    `SELECT u.display_name AS name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId])
  if (!coach?.name) return
  await postGroupCourtChanged(t,
    { id: sess.id, offeringId, title: next.title, providerName: coach.name, timezone: next.timezone, startsAt: sess.startsAt }, court, place)
}

async function tellPlace(t: Db, offeringId: string, next: Offering, newPlace: boolean): Promise<string[]> {
  const ids = (await t.query<{ id: string }>(
    `SELECT s.id FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at > $2::timestamptz
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ${OPEN_SQL}) ORDER BY s.starts_at`, [offeringId, businessNow()])).map((r) => r.id)
  if (!ids.length) return []
  if (newPlace) await markMovedByCoach(t, ids)
  const families = await familiesOf(t, ids)
  const place = await placeText(t, next)
  const from = await seriesFrom(t, ids, next.timezone)
  await notifyFamilies(t, families, 'session.moved',
    (f) => SERIES_MOVE_COPY.placeTitle.replace('{whose}', whose(f)).replace('{lessons}', lessonsNoun(next.kind)).replace('{coach}', f.providerName).replace('{place}', place),
    async () => [from ? SERIES_MOVE_COPY.placeFrom.replace('{date}', from) : '', newPlace ? SERIES_MOVE_COPY.cantMake : ''].filter(Boolean).join(' '), `${offeringId}:place:${place}`)
  return families.map((f) => f.userId)
}

const weekOf = (date: string) => addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7))

async function movePublicSeries(t: Db, providerId: string, current: Offering, next: Offering, skipDays: Set<string>, choice: OverlapChoice): Promise<{ effects: Effects; told: string[]; fresh: string[] }> {
  const tz = current.timezone
  const effects: Effects = { refunds: [], charges: [] }
  const booked = await t.query<{ id: string; startsAt: Date; endsAt: Date }>(
    `SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt" FROM sessions s WHERE s.offering_id = $1 AND s.starts_at > $2::timestamptz AND s.status = 'scheduled'
       AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ${OPEN_SQL}) ORDER BY s.starts_at`, [current.id, businessNow()])
  const today = todayIn(tz, businessNow())
  const occurrences = expand(toSpec(next), today, addDays(today, GENERATION_HORIZON_DAYS))
    .filter((o) => o.startsAt.getTime() > businessNow().getTime() && !skipDays.has(zonedParts(o.startsAt, tz).date))
  if (!occurrences.length) throw fail.badRequest('That schedule has no upcoming dates. Check the start date, days, and end date.', { reason: 'no_upcoming_dates' })
  const families = await familiesOf(t, booked.map((b) => b.id))
  const sessionOf = new Map((await t.query<{ bookingId: string; sessionId: string }>(
    `SELECT id AS "bookingId", session_id AS "sessionId" FROM bookings WHERE session_id = ANY($1)`, [booked.map((b) => b.id)])).map((r) => [r.bookingId, r.sessionId]))
  await t.query(
    `DELETE FROM sessions WHERE offering_id = $1 AND starts_at > $2::timestamptz AND status = 'scheduled'
       AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = sessions.id)`, [current.id, businessNow()])
  const oldDays = [...(current.repeatWeekdays ?? [])].sort()
  const used = new Set<number>()
  const moved = new Map<string, Date>()
  const cancelled: string[] = []
  for (const b of booked) {
    const day = zonedParts(new Date(b.startsAt), tz).date
    const week = next.repeatWeekdays?.length ? occurrences.filter((o) => weekOf(zonedParts(o.startsAt, tz).date) === weekOf(day)) : occurrences.slice(0, 1)
    const position = Math.max(0, oldDays.indexOf(new Date(`${day}T12:00:00Z`).getUTCDay()))
    const target = [week[position], ...week].find((o) => o && !used.has(o.startsAt.getTime()))
    if (!target) {
      cancelled.push(b.id)
      continue
    }
    used.add(target.startsAt.getTime())
    if (target.startsAt.getTime() === new Date(b.startsAt).getTime()) {
      await t.query(`UPDATE sessions SET ends_at = $2, detached = false, updated_at = now() WHERE id = $1`, [b.id, target.endsAt])
      if (target.endsAt.getTime() !== new Date(b.endsAt).getTime()) moved.set(b.id, target.startsAt)
      continue
    }
    await t.query(`UPDATE sessions SET starts_at = $2, ends_at = $3, detached = false, updated_at = now() WHERE id = $1`, [b.id, target.startsAt, target.endsAt])
    moved.set(b.id, target.startsAt)
  }
  for (const id of cancelled) {
    const res = await cancelSession(t, providerId, id, null, { quiet: true, bySeries: true })
    effects.refunds.push(...res.effects.refunds)
    effects.charges.push(...res.effects.charges)
  }
  if (moved.size) await checkOverlaps(t, providerId, [...moved.keys()], choice)
  await recordMovedFrom(t, new Map(booked.filter((b) => moved.has(b.id) && new Date(b.startsAt).getTime() !== moved.get(b.id)!.getTime()).map((b) => [b.id, b.startsAt])))
  await markMovedByCoach(t, [...moved.keys()])
  for (const id of moved.keys()) await refreshOfferDeadlines(t, await lockSession(t, id))
  await generateSessions(t, (await getOffering(t, current.id))!, today, addDays(today, GENERATION_HORIZON_DAYS), skipDays)
  const fresh = (await t.query<{ id: string }>(
    `SELECT id FROM sessions s WHERE s.offering_id = $1 AND s.starts_at > $2::timestamptz AND s.status = 'scheduled' AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id) ORDER BY starts_at`, [current.id, businessNow()])).map((r) => r.id)
  const skippedFresh = await checkOverlaps(t, providerId, fresh, { ...choice, events: true })
  const fmt = (at: Date) => formatDateTime(at, tz, { hour: undefined, minute: undefined })
  const told: string[] = []
  for (const f of families) {
    const mine = f.bookingIds.map((id) => sessionOf.get(id)!).filter(Boolean)
    const movedMine = mine.filter((id) => moved.has(id)).map((id) => moved.get(id)!)
    const cancelledMine = f.bookingIds.filter((id) => cancelled.includes(sessionOf.get(id)!))
    if (!movedMine.length && !cancelledMine.length) continue
    const head = next.repeatWeekdays?.length
      ? SERIES_MOVE_COPY.weeklyTitle.replace('{days}', daysText(next.repeatWeekdays, true)).replace('{time}', clockText(next.startTime))
      : SERIES_MOVE_COPY.onceTitle.replace('{when}', formatDateTime(movedMine[0] ?? new Date(), tz))
    const cancelledDates = booked.filter((b) => cancelledMine.some((id) => sessionOf.get(id) === b.id)).map((b) => new Date(b.startsAt))
    const body = [
      next.repeatWeekdays?.length && movedMine.length ? SERIES_MOVE_COPY.newDates.replace('{dates}', movedMine.length === 1 ? fmt(movedMine[0]) : datesList(movedMine, tz)) : '',
      cancelledDates.length === 1 ? SERIES_MOVE_COPY.cancelledOne.replace('{date}', fmt(cancelledDates[0])) : cancelledDates.length ? SERIES_MOVE_COPY.cancelledMany.replace('{dates}', datesList(cancelledDates, tz)) : '',
      cancelledMine.length ? await moneyBackLine(t, { ...f, bookingIds: cancelledMine }) : '',
      movedMine.length && next.durationMinutes !== current.durationMinutes ? SERIES_MOVE_COPY.duration.replace('{n}', String(next.durationMinutes)) : '',
      movedMine.length ? SERIES_MOVE_COPY.cantMake : '',
    ].filter(Boolean).join(' ')
    await notifyFamilies(t, [f], movedMine.length ? 'session.moved' : 'session.cancelled',
      () => `${whose(f)} ${lessonsNoun(next.kind)} with ${f.providerName} ${head}`, async () => body, `${current.id}:move:${JSON.stringify(next.repeatWeekdays)}:${next.startTime}:${next.startDate}`)
    told.push(f.userId)
  }
  return { effects, told, fresh: fresh.filter((id) => !skippedFresh.includes(id)) }
}

async function tellMethodsGone(t: Db, offeringId: string, gone: PayMethod[], next: Offering): Promise<string[]> {
  const rows = await t.query<{ userId: string; bookingId: string; coach: string }>(
    `SELECT DISTINCT ON (b.booked_by_user_id) b.booked_by_user_id AS "userId", b.id AS "bookingId", u.display_name AS coach
     FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
     WHERE b.offering_id = $1 AND b.pay_method = ANY($2) AND b.payment_status IN ('due','failed') AND b.sent_at IS NULL
       AND b.status IN ('confirmed','invited','attended','late_cancelled','no_show')
     ORDER BY b.booked_by_user_id, s.starts_at`, [offeringId, gone])
  const coachFirst = (name: string) => name.trim().split(/\s+/)[0] || name
  const how = (methods: PayMethod[]) => nameList(methods.map((m) => METHOD_HOW[m]), 'or')
  for (const r of rows) {
    await enqueue(t, {
      userId: r.userId, kind: 'session.moved', link: bookingPath(r.bookingId), dedupeKey: `methods:${offeringId}:${gone.join(',')}:${r.userId}`,
      title: SERIES_MOVE_COPY.methodGoneTitle.replace('{title}', next.title),
      body: (next.methods.length ? SERIES_MOVE_COPY.methodGoneBody.replace('{how}', how(next.methods)) : SERIES_MOVE_COPY.methodGoneNone).replaceAll('{coach}', coachFirst(r.coach)).replace('{methods}', nameList(gone.map((m) => PAY_METHOD_LABELS[m]), 'or')),
    })
  }
  return rows.map((r) => r.userId)
}

const METHOD_HOW: Record<PayMethod, string> = { card: 'by card', venmo: 'by Venmo', zelle: 'by Zelle', cash: 'in cash' }

export async function addDateBack(db: Db, providerId: string, offeringId: string, date: string, choice: OverlapChoice = {}): Promise<{ sessionId: string; told: string[] }> {
  const offering = await requireOwnOffering(db, providerId, offeringId)
  if (offering.status !== 'active') throw fail.conflict(SERIES_GAP_COPY.stopped, { reason: 'series_stopped' })
  const startsAt = zonedToUtc(date, offering.startTime.slice(0, 5), offering.timezone)
  if (startsAt.getTime() <= businessNow().getTime()) throw fail.badRequest('Pick a time in the future.', { reason: 'start_passed' })
  return tx(async (t) => {
    await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [providerId])
    const taken = await maybeOne(t, `SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND (starts_at AT TIME ZONE $2)::date = $3::date`, [offeringId, offering.timezone, date])
    if (taken) throw fail.conflict(SERIES_GAP_COPY.already, { reason: 'series_time_taken' })
    const id = newId('ses')
    await t.query(`INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, offeringId, providerId, startsAt, new Date(startsAt.getTime() + offering.durationMinutes * 60_000), offering.capacity, offering.priceCents])
    await t.query(`DELETE FROM series_skips WHERE offering_id = $1 AND date = $2`, [offeringId, date])
    await checkOverlaps(t, providerId, [id], { ...choice, events: true, skipEventDays: false })
    const told: string[] = []
    if (offering.visibility === 'invite') {
      const students = await studentsOf(t, offeringId)
      for (const { playerId } of students) {
        const player = (await getPlayer(t, playerId))!
        await placeBooking(t, { session: await lockSession(t, id), player, bookedByUserId: player.userId ?? player.guardianUserId!, useCredit: true, byProvider: true })
        told.push(player.userId ?? player.guardianUserId!)
      }
    }
    return { sessionId: id, told }
  })
}

async function mergeSaveNotices(t: Db, offeringId: string, since: Date): Promise<void> {
  const rows = await t.query<{ id: string; userId: string; title: string; body: string; dedupe: string }>(
    `SELECT id, user_id AS "userId", title, body, dedupe_key AS dedupe FROM notifications
     WHERE created_at >= $3 AND (dedupe_key LIKE $1 OR dedupe_key LIKE $2)`, [`series:${offeringId}:%`, `methods:${offeringId}:%`, since])
  const byUser = new Map<string, typeof rows>()
  for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r])
  for (const list of byUser.values()) {
    if (list.length < 2) continue
    list.sort((a, b) => Number(a.dedupe.startsWith('methods:')) - Number(b.dedupe.startsWith('methods:')))
    const [first, ...rest] = list
    const parts = [first.body, ...rest.map((r) => (r.dedupe.startsWith('methods:') ? r.body : `${r.title} ${r.body}`))].join(' ')
    const hasCantMake = parts.includes(SERIES_MOVE_COPY.cantMake)
    const sentences = [...new Set(parts.split(SERIES_MOVE_COPY.cantMake).join(' ').split(/(?<=[.?!])\s+/).map((x) => x.trim()).filter(Boolean))]
    const body = [...sentences, ...(hasCantMake ? [SERIES_MOVE_COPY.cantMake] : [])].join(' ')
    await t.query(`UPDATE notifications SET body = $2 WHERE id = $1`, [first.id, body])
    await t.query(`DELETE FROM notifications WHERE id = ANY($1)`, [rest.map((r) => r.id)])
  }
}
