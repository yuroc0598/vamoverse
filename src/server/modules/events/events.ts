import { z } from 'zod'
import { nameList, PAY_METHOD_LABELS, SERIES_MOVE_COPY, TIERS, type LevelSystem, type Tier } from '@/lib/format'
import { addDays, weekdayOf, zonedToUtc } from '@/lib/time'
import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { isoDate, optionalText, price, updateShape, wallTime } from '../../schemas'
import { PAY_METHODS, type PayMethod } from '@/lib/pay-methods'
import { checkMethods } from '../payments/payhow'
import { getCourt } from '../providers/courts'
import { requireProvider, type ProviderSettings } from '../providers/profile'
import { refuseMatchPlan, saveDayPlans, skillList } from '../progress/progress'
import { regDaysSql } from './coverage'

export type EventKind = 'camp' | 'match'
export type PricingMode = 'options' | 'full' | 'per_day'
export type EventStatus = 'draft' | 'published' | 'cancelled' | 'completed'
export type HostRole = 'creator' | 'cohost'

export const REG_SEAT_SQL = `('held','confirmed','offered','invited')`
export const REG_OPEN_SQL = `('held','confirmed','waitlisted','offered','invited')`
export const REG_OWED_SQL = `r.status = 'confirmed' AND r.payment_status IN ('due','failed')`

const LEVEL_RANGES: Record<LevelSystem, [number, number]> = { utr: [1, 16.5], ntrp: [1, 7], wtn: [1, 40] }
export const MAX_EVENT_CAPACITY = 500
export const MAX_OPTIONS = 10
const MAX_DAYS = 120

export interface EventLevelLimit { system: LevelSystem | null; min: number | null; max: number | null; tiers: Tier[] | null; requireLinkedRating: boolean }

export interface EventRow {
  id: string; creatorProviderId: string; creatorUserId: string; creatorName: string; creatorSlug: string
  kind: EventKind; status: EventStatus; title: string; description: string | null; audience: 'adults' | 'juniors' | 'all'
  timezone: string; courtId: string | null; locationName: string | null; locationAddress: string | null; locationNote: string | null
  methods: PayMethod[]; takesCards: boolean; capacity: number | null; ageMin: number | null; ageMax: number | null
  levelSystem: LevelSystem | null; levelMin: number | null; levelMax: number | null; levelTiers: Tier[] | null; requireLinkedRating: boolean
  signupDeadline: Date | null; refundFullDaysBefore: number; lateRefundPct: number; listed: boolean; cancelReason: string | null
  publishedAt: Date | null; pricingMode: PricingMode; pricePerDayCents: number | null; bring: string | null
}

const EVENT_COLUMNS = `e.id, e.creator_provider_id AS "creatorProviderId", pr.user_id AS "creatorUserId", u.display_name AS "creatorName",
  pr.slug AS "creatorSlug", e.kind, e.status, e.title, e.description, e.audience, e.timezone, e.court_id AS "courtId",
  COALESCE(c.name, e.location_name) AS "locationName", c.address AS "locationAddress",
  NULLIF(concat_ws(' · ', c.notes, e.location_note), '') AS "locationNote", e.pay_methods AS methods, (pr.charges_enabled AND pr.stripe_account_id IS NOT NULL) AS "takesCards", e.capacity,
  e.age_min AS "ageMin", e.age_max AS "ageMax", e.level_system AS "levelSystem", e.level_min AS "levelMin", e.level_max AS "levelMax",
  e.level_tiers AS "levelTiers", e.require_linked_rating AS "requireLinkedRating", e.signup_deadline AS "signupDeadline",
  e.refund_full_days_before AS "refundFullDaysBefore", e.late_refund_pct AS "lateRefundPct", e.listed, e.cancel_reason AS "cancelReason",
  e.published_at AS "publishedAt", e.pricing_mode AS "pricingMode", e.price_per_day_cents AS "pricePerDayCents", e.bring`
const EVENT_FROM = `FROM events e JOIN providers pr ON pr.id = e.creator_provider_id JOIN users u ON u.id = pr.user_id LEFT JOIN courts c ON c.id = e.court_id`

export async function getEventRow(db: Db, eventId: string, opts: { forUpdate?: boolean } = {}): Promise<EventRow | null> {
  return maybeOne<EventRow>(db, `SELECT ${EVENT_COLUMNS} ${EVENT_FROM} WHERE e.id = $1${opts.forUpdate ? ' FOR UPDATE OF e' : ''}`, [eventId])
}

export async function requireEventRow(db: Db, eventId: string, opts: { forUpdate?: boolean } = {}): Promise<EventRow> {
  const row = await getEventRow(db, eventId, opts)
  if (!row) throw fail.notFound('Event')
  return row
}

// Camp 'View camp' deep link: the camp day page (/events/<id>/days/<day>)
// with the next upcoming scheduled day id; fallback the event's first day.
// Non-camp events and day-less camps return null (callers keep /events/<id>).
export async function campDayViewPath(db: Db, eventId: string, now: Date): Promise<string | null> {
  const [ev] = await db.query<{ kind: string }>(`SELECT kind FROM events WHERE id = $1`, [eventId])
  if (!ev || ev.kind !== 'camp') return null
  const upcoming = await db.query<{ id: string }>(
    `SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' AND ends_at > $2::timestamptz ORDER BY starts_at LIMIT 1`,
    [eventId, now])
  const days = upcoming.length ? upcoming : await db.query<{ id: string }>(
    `SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1`, [eventId])
  return days.length ? `/events/${eventId}/days/${days[0].id}` : null
}

const levelFields = z.object({
  system: z.enum(['utr', 'ntrp', 'wtn']).nullish().transform((v) => v ?? null),
  min: z.number().nullish().transform((v) => v ?? null),
  max: z.number().nullish().transform((v) => v ?? null),
  tiers: z.array(z.enum(TIERS)).max(TIERS.length).nullish().transform((v) => (v?.length ? [...new Set(v)] : null)),
  requireLinkedRating: z.boolean().default(false),
})

export const MAX_DIVISION_CAPACITY = 128

const divisionInput = z.object({
  format: z.enum(['singles', 'doubles']),
  gender: z.enum(['boys', 'girls', 'men', 'women', 'mixed', 'open']),
  ageMin: z.number().int().min(3).max(99).nullish().transform((v) => v ?? null),
  ageMax: z.number().int().min(3).max(99).nullish().transform((v) => v ?? null),
  level: levelFields.nullish().transform((v) => v ?? null),
})

const optionInput = z.object({
  id: z.string().optional(),
  label: z.string().trim().min(1).max(80),
  priceCents: price,
  earlyPriceCents: price.nullish().transform((v) => v ?? null),
  earlyUntil: isoDate.nullish().transform((v) => v ?? null),
  dates: z.array(isoDate).max(MAX_DAYS).nullish().transform((v) => (v?.length ? [...new Set(v)].sort() : null)),
  capacity: z.number().int().min(1).max(MAX_EVENT_CAPACITY).nullish().transform((v) => v ?? null),
  division: divisionInput.nullish().transform((v) => v ?? null),
})

const scheduleInput = z.object({
  startDate: isoDate,
  endDate: isoDate,
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).nullish().transform((v) => (v?.length ? [...new Set(v)] : null)),
  startTime: wallTime,
  endTime: wallTime,
})

const detailFields = {
  title: z.string().trim().min(1).max(120),
  description: optionalText(4000),
  audience: z.enum(['adults', 'juniors', 'all']).default('adults'),
  courtId: z.string().nullish().transform((v) => v ?? null),
  locationName: optionalText(120),
  locationNote: optionalText(500),
  methods: z.array(z.enum(PAY_METHODS)).max(PAY_METHODS.length).default([]),
  capacity: z.number().int().min(1).max(MAX_EVENT_CAPACITY),
  ageMin: z.number().int().min(3).max(99).nullish().transform((v) => v ?? null),
  ageMax: z.number().int().min(3).max(99).nullish().transform((v) => v ?? null),
  level: levelFields.nullish().transform((v) => v ?? null),
  signupDeadline: z.iso.datetime({ offset: true }).nullish().transform((v) => (v ? new Date(v) : null)),
  refund: z.object({ fullRefundDaysBefore: z.number().int().min(0).max(60), lateRefundPct: z.number().int().min(0).max(100) }),
  listed: z.boolean().default(true),
  bring: optionalText(1000),
}

const pricingInput = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('full'), priceCents: price }),
  z.object({ mode: z.literal('per_day'), pricePerDayCents: price }),
])
export type PricingInput = z.output<typeof pricingInput>

const dayPlanInput = z.object({ date: isoDate, skills: skillList })

export const eventInput = z.object({
  kind: z.enum(['camp', 'match']).default('camp'),
  ...detailFields,
  schedule: scheduleInput,
  options: z.array(optionInput).min(1).max(MAX_OPTIONS).optional(),
  pricing: pricingInput.optional(),
  waiverBody: z.string().trim().max(20000).nullish().transform((v) => v || null),
  dayPlan: z.array(dayPlanInput).max(MAX_DAYS).optional(),
})
export type EventInput = z.output<typeof eventInput>

type NormalizedEventInput = Omit<EventInput, 'options'> & { options: z.output<typeof optionInput>[] }

const PER_DAY_UNAVAILABLE = 'Per-day camp pricing isn’t available yet.'

export function refuseUnfinishedPricing(event: { pricingMode: PricingMode }): void {
  if (event.pricingMode === 'per_day') throw fail.conflict(PER_DAY_UNAVAILABLE, { reason: 'per_day_unavailable' })
}

const pricedOption = (p: PricingInput, id?: string): z.output<typeof optionInput> => ({
  ...(id ? { id } : {}), label: p.mode === 'full' ? 'Whole camp' : 'Per day', priceCents: p.mode === 'full' ? p.priceCents : p.pricePerDayCents,
  earlyPriceCents: null, earlyUntil: null, dates: null, capacity: null, division: null,
})

function normalizeEventInput(raw: EventInput): NormalizedEventInput {
  if (raw.options && raw.pricing) throw fail.badRequest('Send either price options or a camp price, not both.', { reason: 'pricing_invalid' })
  if (!raw.options && !raw.pricing) throw fail.badRequest('Set a price or add price options.', { reason: 'pricing_invalid' })
  if (raw.pricing && raw.kind !== 'camp') throw fail.badRequest('A camp price is for camps.', { reason: 'pricing_invalid' })
  if (raw.bring && raw.kind !== 'camp') throw fail.badRequest('What to bring is for camps.', { reason: 'bring_invalid' })
  if (raw.pricing?.mode === 'per_day') throw fail.conflict(PER_DAY_UNAVAILABLE, { reason: 'per_day_unavailable' })
  return { ...raw, options: raw.options ?? [pricedOption(raw.pricing!)] }
}

const optionUpdateInput = optionInput.extend({
  capacity: z.number().int().min(1).max(MAX_EVENT_CAPACITY).nullish(),
  dates: z.array(isoDate).max(MAX_DAYS).nullish().transform((v) => (v === undefined ? undefined : v?.length ? [...new Set(v)].sort() : null)),
})

export const eventUpdateInput = z.object({ eventId: z.string(), ...updateShape(detailFields), options: z.array(optionUpdateInput).min(1).max(MAX_OPTIONS).optional(), pricing: pricingInput.optional(), dayPlan: z.array(dayPlanInput).max(MAX_DAYS).optional() })

async function keepCapacities(db: Db, eventId: string, options: z.output<typeof optionUpdateInput>[]): Promise<z.output<typeof optionInput>[]> {
  const rows = await db.query<{ id: string; capacity: number | null; dates: string[]; allDays: boolean }>(
    `SELECT o.id, o.capacity, ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY(o.day_ids) ORDER BY d.date) AS dates,
       NOT EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = o.event_id AND NOT (d.id = ANY(o.day_ids))) AS "allDays"
     FROM event_options o WHERE o.event_id = $1`, [eventId])
  const current = new Map(rows.map((o) => [o.id, o]))
  return options.map((o) => {
    const was = o.id ? current.get(o.id) : undefined
    return { ...o, capacity: o.capacity !== undefined ? o.capacity : was?.capacity ?? null, dates: o.dates !== undefined ? o.dates : was && !was.allDays ? was.dates : null }
  })
}
export type EventUpdateInput = z.output<typeof eventUpdateInput>

export function createBlocker(provider: ProviderSettings | null): { reason: 'not_provider' | 'not_coach'; message: string } | null {
  if (!provider) return { reason: 'not_provider', message: 'Set up your coaching profile first.' }
  if (!provider.offersCoaching) return { reason: 'not_coach', message: 'Only coaches can create camps and tournaments. Turn on coaching in Settings.' }
  return null
}
export const audienceBlocker = (provider: ProviderSettings, audience: string) =>
  audience !== 'adults' && provider.safetyStatus !== 'verified'
    ? { reason: 'safety_required' as const, message: 'Events for juniors need your safety check first (Settings → Coaching & paid hitting).' } : null
interface Checked { kind: EventKind; title: string; audience: string; methods: PayMethod[]; capacity: number; ageMin: number | null; ageMax: number | null; level: z.output<typeof levelFields> | null; courtId: string | null; options: z.output<typeof optionInput>[] }

function checkLevel(level: z.output<typeof levelFields>): void {
  const { system, min, max, tiers } = level
  if (!system && (min !== null || max !== null)) throw fail.badRequest('Choose a rating system for the level range.', { reason: 'level_invalid' })
  if (system) {
    const [lo, hi] = LEVEL_RANGES[system]
    for (const v of [min, max]) if (v !== null && (v < lo || v > hi)) throw fail.badRequest(`${system.toUpperCase()} levels run ${lo}–${hi}.`, { reason: 'level_invalid' })
    if (min !== null && max !== null && min > max) throw fail.badRequest('Minimum level is above the maximum.', { reason: 'level_invalid' })
  }
  if (!system && !tiers?.length && level.requireLinkedRating) throw fail.badRequest('A linked-rating rule needs a UTR range.', { reason: 'level_invalid' })
}

async function validate(db: Db, provider: ProviderSettings, e: Checked): Promise<void> {
  const blocked = createBlocker(provider)
  if (blocked) throw fail.forbidden(blocked.message, { reason: blocked.reason })
  const audience = audienceBlocker(provider, e.audience)
  if (audience) throw fail.forbidden(audience.message, { reason: audience.reason })
  if (e.courtId && !(await getCourt(db, provider.id, e.courtId))) throw fail.notFound('Court')
  if (e.ageMin !== null && e.ageMax !== null && e.ageMin > e.ageMax) throw fail.badRequest('The minimum age is above the maximum.', { reason: 'age_invalid' })
  if (e.level) checkLevel(e.level)
  for (const o of e.options) {
    if (!e.methods.length && (o.priceCents !== 0 || o.earlyPriceCents)) throw fail.badRequest('Free events have no price.', { reason: 'price_invalid' })
    if (e.methods.length && o.priceCents < 100) throw fail.badRequest('Set a price of at least $1, or make it free.', { reason: 'price_invalid' })
    if ((o.earlyPriceCents === null) !== (o.earlyUntil === null)) throw fail.badRequest('An early-bird price needs an end date (and the other way round).', { reason: 'option_invalid' })
    if (o.earlyPriceCents !== null && (o.earlyPriceCents >= o.priceCents || o.earlyPriceCents < 100)) {
      throw fail.badRequest('The early-bird price must be at least $1 and below the regular price.', { reason: 'option_invalid' })
    }
    if (o.capacity !== null && o.capacity > e.capacity) throw fail.badRequest('A group can’t hold more people than the whole camp.', { reason: 'option_invalid' })
    if (e.kind === 'camp' && o.division) throw fail.badRequest('Divisions are for matches.', { reason: 'option_invalid' })
    if (e.kind === 'match') {
      const d = o.division
      if (!d) throw fail.badRequest('Each division needs singles or doubles and who it’s for.', { reason: 'division_invalid' })
      if (o.capacity === null || o.capacity > MAX_DIVISION_CAPACITY) throw fail.badRequest(`Give each division a player limit of ${MAX_DIVISION_CAPACITY} or fewer.`, { reason: 'division_invalid' })
      if (d.format === 'doubles' && o.capacity % 2) throw fail.badRequest('A doubles division needs an even player limit.', { reason: 'division_invalid' })
      if (d.ageMin !== null && d.ageMax !== null && d.ageMin > d.ageMax) throw fail.badRequest('The division’s minimum age is above its maximum.', { reason: 'age_invalid' })
      if (d.level) checkLevel(d.level)
      if ((d.gender === 'boys' || d.gender === 'girls') && e.audience === 'adults') throw fail.badRequest('Boys’ and girls’ divisions need a juniors (or all-ages) event.', { reason: 'division_invalid' })
      if ((d.gender === 'men' || d.gender === 'women') && e.audience === 'juniors') throw fail.badRequest('Men’s and women’s divisions need an adults (or all-ages) event.', { reason: 'division_invalid' })
    }
  }
}

function scheduleDates(s: z.output<typeof scheduleInput>): string[] {
  if (s.endDate < s.startDate) throw fail.badRequest('The end date is before the start date.', { reason: 'schedule_invalid' })
  if (s.endTime <= s.startTime) throw fail.badRequest('The end time must be after the start time.', { reason: 'schedule_invalid' })
  const dates: string[] = []
  for (let d = s.startDate; d <= s.endDate; d = addDays(d, 1)) {
    if (!s.weekdays || s.weekdays.includes(weekdayOf(d))) dates.push(d)
    if (dates.length > MAX_DAYS) throw fail.badRequest(`An event can have at most ${MAX_DAYS} days.`, { reason: 'schedule_invalid' })
  }
  if (!dates.length) throw fail.badRequest('That schedule has no days. Check the dates and weekdays.', { reason: 'schedule_empty' })
  return dates
}

async function insertDay(db: Db, eventId: string, timezone: string, date: string, startTime: string, endTime: string): Promise<string> {
  const id = newId('evd')
  await db.query(`INSERT INTO event_days (id, event_id, date, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5)`,
    [id, eventId, date, zonedToUtc(date, startTime, timezone), zonedToUtc(date, endTime, timezone)])
  return id
}

async function saveOptions(db: Db, eventId: string, options: z.output<typeof optionInput>[]): Promise<void> {
  const days = await db.query<{ id: string; date: string }>(`SELECT id, date FROM event_days WHERE event_id = $1 ORDER BY date`, [eventId])
  const byDate = new Map(days.map((d) => [d.date, d.id]))
  const keep: string[] = []
  for (const [position, o] of options.entries()) {
    const dayIds = o.dates ? o.dates.map((date) => {
      const id = byDate.get(date)
      if (!id) throw fail.badRequest(`${date} isn’t one of its days.`, { reason: 'option_invalid' })
      return id
    }) : days.map((d) => d.id)
    const d = o.division
    const division = [d?.format ?? null, d?.gender ?? null, d?.ageMin ?? null, d?.ageMax ?? null, d?.level?.system ?? null, d?.level?.min ?? null,
      d?.level?.max ?? null, d?.level?.tiers ?? null, d?.level?.requireLinkedRating ?? false]
    if (o.id) {
      const current = await maybeOne<{ format: string | null }>(db, `SELECT format FROM event_options WHERE id = $1 AND event_id = $2`, [o.id, eventId])
      if (!current) throw fail.notFound('Option')
      if (current.format && current.format !== d?.format && await maybeOne(db, `SELECT 1 FROM event_registrations WHERE option_id = $1 AND status IN ${REG_OPEN_SQL}`, [o.id])) {
        throw fail.conflict('Singles or doubles can’t change once people have signed up.', { reason: 'division_locked' })
      }
      await db.query(
        `UPDATE event_options SET label = $3, price_cents = $4, early_price_cents = $5, early_until = $6, capacity = $7, day_ids = $8, position = $9,
           format = $10, gender = $11, age_min = $12, age_max = $13, level_system = $14, level_min = $15, level_max = $16, level_tiers = $17, require_linked_rating = $18
         WHERE id = $1 AND event_id = $2`, [o.id, eventId, o.label, o.priceCents, o.earlyPriceCents, o.earlyUntil, o.capacity, dayIds, position, ...division])
      keep.push(o.id)
    } else {
      const id = newId('eop')
      await db.query(
        `INSERT INTO event_options (id, event_id, label, price_cents, early_price_cents, early_until, capacity, day_ids, position,
           format, gender, age_min, age_max, level_system, level_min, level_max, level_tiers, require_linked_rating)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
        [id, eventId, o.label, o.priceCents, o.earlyPriceCents, o.earlyUntil, o.capacity, dayIds, position, ...division])
      keep.push(id)
    }
  }
  const dropped = await db.query<{ id: string }>(`SELECT id FROM event_options WHERE event_id = $1 AND NOT (id = ANY($2))`, [eventId, keep])
  for (const { id } of dropped) {
    const used = await maybeOne(db, `SELECT 1 FROM event_registrations WHERE option_id = $1`, [id])
    if (used) throw fail.conflict('An option people already signed up for can’t be removed.', { reason: 'option_in_use' })
    await db.query(`DELETE FROM event_options WHERE id = $1`, [id])
  }
}

const topPrice = (options: { priceCents: number }[]) => Math.max(0, ...options.map((o) => o.priceCents))

export async function createEvent(db: Db, providerId: string, userId: string, given: EventInput): Promise<string> {
  const raw = normalizeEventInput(given)
  const provider = await requireProvider(db, providerId)
  const { methods } = await checkMethods(db, providerId, topPrice(raw.options), raw.methods)
  const input = { ...raw, methods }
  refuseMatchPlan(input.kind, input.dayPlan)
  await validate(db, provider, { ...input, level: input.level })
  const dates = scheduleDates(input.schedule)
  const id = newId('evt')
  const level = input.level
  await db.query(
    `INSERT INTO events (id, creator_provider_id, kind, title, description, audience, timezone, court_id, location_name, location_note,
       pay_methods, capacity, age_min, age_max, level_system, level_min, level_max, level_tiers, require_linked_rating, signup_deadline,
       refund_full_days_before, late_refund_pct, listed, pricing_mode, price_per_day_cents, bring)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)`,
    [id, providerId, input.kind, input.title, input.description, input.audience, provider.timezone, input.courtId, input.courtId ? null : input.locationName,
      input.locationNote, input.methods, input.capacity, input.ageMin, input.ageMax, level?.system ?? null, level?.min ?? null, level?.max ?? null,
      level?.tiers ?? null, level?.requireLinkedRating ?? false, input.signupDeadline, input.refund.fullRefundDaysBefore, input.refund.lateRefundPct, input.listed,
      given.pricing?.mode ?? 'options', given.pricing?.mode === 'per_day' ? given.pricing.pricePerDayCents : null, input.bring])
  for (const date of dates) await insertDay(db, id, provider.timezone, date, input.schedule.startTime, input.schedule.endTime)
  await saveOptions(db, id, input.options)
  await saveDayPlans(db, id, input.dayPlan ?? [])
  await db.query(`INSERT INTO event_hosts (id, event_id, user_id, role, status, invited_by_user_id, responded_at) VALUES ($1, $2, $3, 'creator', 'accepted', $3, now())`,
    [newId('eho'), id, userId])
  if (input.waiverBody) await db.query(`INSERT INTO event_waivers (id, event_id, version, body, created_by_user_id) VALUES ($1, $2, 1, $3, $4)`, [newId('ewv'), id, input.waiverBody, userId])
  return id
}

interface SeatLoad { busiest: number; groups: Map<string, number | null> }

const BUSIEST_SQL = `SELECT COALESCE(max(n), 0)::int AS n FROM (SELECT count(*) AS n FROM event_days d JOIN event_options o ON o.event_id = d.event_id
  JOIN event_registrations r ON r.option_id = o.id AND d.id = ANY(${regDaysSql('r', 'o')}) AND r.status IN ${REG_SEAT_SQL} WHERE d.event_id = $1 AND d.status = 'scheduled' GROUP BY d.id) t`

async function busiestDay(db: Db, eventId: string): Promise<number> {
  return (await maybeOne<{ n: number }>(db, BUSIEST_SQL, [eventId]))?.n ?? 0
}

async function seatLoad(db: Db, eventId: string): Promise<SeatLoad> {
  const rows = await db.query<{ id: string; capacity: number | null }>(`SELECT id, capacity FROM event_options WHERE event_id = $1`, [eventId])
  return { busiest: await busiestDay(db, eventId), groups: new Map(rows.map((r) => [r.id, r.capacity])) }
}

async function checkDaily(db: Db, eventId: string, capacity: number, busiestBefore: number | null): Promise<void> {
  const busiest = await busiestDay(db, eventId)
  if (busiest <= capacity || (busiestBefore !== null && busiest <= busiestBefore)) return
  if (busiestBefore === null) throw fail.conflict(`${busiest} people are signed up on the busiest day; capacity can’t go below that.`, { reason: 'capacity_below_taken' })
  throw fail.conflict(`With those days, ${busiest} people would be there on the busiest day. The daily limit is ${capacity}.`, { reason: 'capacity_below_taken' })
}

async function checkGroups(db: Db, eventId: string, before: SeatLoad): Promise<void> {
  const rows = await db.query<{ id: string; label: string; capacity: number | null; taken: number }>(
    `SELECT o.id, o.label, o.capacity, (SELECT count(*) FROM event_registrations r WHERE r.option_id = o.id AND r.status IN ${REG_SEAT_SQL})::int AS taken
     FROM event_options o WHERE o.event_id = $1 AND o.capacity IS NOT NULL`, [eventId])
  for (const o of rows) {
    const was = before.groups.get(o.id)
    if (o.taken <= o.capacity! || (was !== undefined && was !== null && o.capacity! >= was)) continue
    throw fail.conflict(`${o.taken} ${o.taken === 1 ? 'person is' : 'people are'} in ${o.label}; its limit can’t go below that.`, { reason: 'capacity_below_taken' })
  }
}

export async function updateEvent(db: Db, event: EventRow, input: EventUpdateInput): Promise<number> {
  const provider = await requireProvider(db, event.creatorProviderId)
  refuseMatchPlan(event.kind, input.dayPlan)
  const level = input.level !== undefined ? input.level : event.levelSystem || event.levelTiers
    ? { system: event.levelSystem, min: event.levelMin, max: event.levelMax, tiers: event.levelTiers, requireLinkedRating: event.requireLinkedRating } : null
  if (input.pricing && input.options) throw fail.badRequest('Send either price options or a camp price, not both.', { reason: 'pricing_invalid' })
  if (input.pricing && event.kind !== 'camp') throw fail.badRequest('A camp price is for camps.', { reason: 'pricing_invalid' })
  if (input.bring && event.kind !== 'camp') throw fail.badRequest('What to bring is for camps.', { reason: 'bring_invalid' })
  let anchor: z.output<typeof optionInput>[] | null = null
  if (input.pricing) {
    if (input.pricing.mode === 'per_day') throw fail.conflict(PER_DAY_UNAVAILABLE, { reason: 'per_day_unavailable' })
    if (event.pricingMode !== 'full') throw fail.conflict('This camp uses its existing price options. Change them there.', { reason: 'pricing_unsupported' })
    const only = await db.query<{ id: string }>(`SELECT id FROM event_options WHERE event_id = $1 ORDER BY position`, [event.id])
    anchor = [pricedOption(input.pricing, only[0]?.id)]
  }
  if (input.options && event.pricingMode !== 'options') throw fail.conflict('This camp is priced as a whole camp. Change its price instead.', { reason: 'pricing_managed' })
  const given = anchor ?? (input.options ? await keepCapacities(db, event.id, input.options) : null)
  const options = given ?? (await db.query<z.output<typeof optionInput>>(
    `SELECT id, label, price_cents AS "priceCents", early_price_cents AS "earlyPriceCents", early_until AS "earlyUntil", capacity, NULL::text[] AS dates,
       CASE WHEN format IS NULL THEN NULL ELSE jsonb_build_object('format', format, 'gender', gender, 'ageMin', age_min, 'ageMax', age_max,
         'level', CASE WHEN level_system IS NULL AND level_tiers IS NULL THEN NULL ELSE jsonb_build_object('system', level_system, 'min', level_min,
           'max', level_max, 'tiers', level_tiers, 'requireLinkedRating', require_linked_rating) END) END AS division
     FROM event_options WHERE event_id = $1`, [event.id]))
  const next = {
    kind: event.kind, title: input.title ?? event.title, audience: input.audience ?? event.audience,
    methods: (await checkMethods(db, event.creatorProviderId, topPrice(options), input.methods ?? event.methods)).methods,
    capacity: input.capacity ?? event.capacity ?? 1, ageMin: input.ageMin !== undefined ? input.ageMin : event.ageMin,
    ageMax: input.ageMax !== undefined ? input.ageMax : event.ageMax, level, courtId: input.courtId !== undefined ? input.courtId : event.courtId, options,
  }
  await validate(db, provider, next)
  const signedUp = await maybeOne<{ n: number }>(db, `SELECT count(*)::int AS n FROM event_registrations WHERE event_id = $1 AND status IN ${REG_OPEN_SQL}`, [event.id])
  if (signedUp?.n && Boolean(next.methods.length) !== Boolean(event.methods.length)) {
    throw fail.conflict('An event can’t switch between free and paid once people have signed up.', { reason: 'free_locked' })
  }
  const before = given ? await seatLoad(db, event.id) : null
  const lowering = input.capacity !== undefined && event.capacity !== null && input.capacity < event.capacity
  if (lowering && !given) await checkDaily(db, event.id, next.capacity, null)
  await db.query(
    `UPDATE events SET title = $2, description = $3, audience = $4, court_id = $5, location_name = $6, location_note = $7, pay_methods = $8,
       capacity = $9, age_min = $10, age_max = $11, level_system = $12, level_min = $13, level_max = $14, level_tiers = $15,
       require_linked_rating = $16, signup_deadline = $17, refund_full_days_before = $18, late_refund_pct = $19, listed = $20,
       pricing_mode = $21, price_per_day_cents = $22, bring = $23, updated_at = now()
     WHERE id = $1`,
    [event.id, next.title, input.description !== undefined ? input.description : event.description, next.audience, next.courtId,
      next.courtId ? null : input.locationName !== undefined ? input.locationName : event.courtId ? null : event.locationName,
      input.locationNote !== undefined ? input.locationNote : event.locationNote, next.methods, next.capacity, next.ageMin, next.ageMax,
      level?.system ?? null, level?.min ?? null, level?.max ?? null, level?.tiers ?? null, level?.requireLinkedRating ?? false,
      input.signupDeadline !== undefined ? input.signupDeadline : event.signupDeadline,
      input.refund?.fullRefundDaysBefore ?? event.refundFullDaysBefore, input.refund?.lateRefundPct ?? event.lateRefundPct, input.listed ?? event.listed,
      event.pricingMode, event.pricePerDayCents,
      input.bring !== undefined ? input.bring : event.bring])
  if (given && before) {
    await saveOptions(db, event.id, given)
    await checkGroups(db, event.id, before)
    await checkDaily(db, event.id, next.capacity, lowering ? null : before.busiest)
  }
  await saveDayPlans(db, event.id, input.dayPlan ?? [])
  const nextCourt = next.courtId
  const nextPlace = next.courtId ? null : input.locationName !== undefined ? input.locationName : event.courtId ? null : event.locationName
  const movedPlace = nextCourt !== event.courtId || (!nextCourt && nextPlace !== (event.courtId ? null : event.locationName))
  let told = 0
  if (movedPlace && event.status === 'published') {
    const where = nextCourt ? (await maybeOne<{ name: string }>(db, `SELECT name FROM courts WHERE id = $1`, [nextCourt]))?.name : nextPlace
    const people = await db.query<{ id: string; userId: string }>(
      `SELECT DISTINCT ON (booked_by_user_id) id, booked_by_user_id AS "userId" FROM event_registrations WHERE event_id = $1 AND status IN ${REG_OPEN_SQL} ORDER BY booked_by_user_id, created_at, id`, [event.id])
    const { registrationPath } = await import('./links')
    const { enqueue } = await import('../notifications/outbox')
    for (const p of people) {
      await enqueue(db, { userId: p.userId, kind: 'event.location_changed', title: `${event.title}: new location`, body: `Now at ${where ?? 'a new place'}.`,
        link: registrationPath(p.id), dedupeKey: `location:${event.id}:${p.userId}:${nextCourt ?? nextPlace}` })
    }
    told += people.length
  }
  const gone = event.methods.filter((m) => m !== 'card' && !next.methods.includes(m))
  if (gone.length && event.status === 'published') told += await tellEventMethodsGone(db, event, gone, next.methods)
  return told
}

async function tellEventMethodsGone(db: Db, event: EventRow, gone: PayMethod[], methods: PayMethod[]): Promise<number> {
  const rows = await db.query<{ id: string; userId: string; coach: string }>(
    `SELECT DISTINCT ON (r.booked_by_user_id) r.id, r.booked_by_user_id AS "userId", u.display_name AS coach
     FROM event_registrations r JOIN providers pr ON pr.id = r.provider_id JOIN users u ON u.id = pr.user_id
     WHERE r.event_id = $1 AND r.pay_method = ANY($2) AND r.payment_status IN ('due','failed') AND r.sent_at IS NULL AND r.status IN ${REG_OPEN_SQL}
     ORDER BY r.booked_by_user_id, r.created_at, r.id`, [event.id, gone])
  const { registrationPath } = await import('./links')
  const { enqueue } = await import('../notifications/outbox')
  const how: Record<PayMethod, string> = { card: 'by card', venmo: 'by Venmo', zelle: 'by Zelle', cash: 'in cash' }
  for (const r of rows) {
    const coach = r.coach.trim().split(/\s+/)[0] || r.coach
    await enqueue(db, {
      userId: r.userId, kind: 'event.location_changed', link: registrationPath(r.id), dedupeKey: `methods:${event.id}:${gone.join(',')}:${r.userId}`,
      title: SERIES_MOVE_COPY.methodGoneTitle.replace('{title}', event.title),
      body: (methods.length ? SERIES_MOVE_COPY.methodGoneBody.replace('{how}', nameList(methods.map((m) => how[m]), 'or')) : SERIES_MOVE_COPY.methodGoneNone).replaceAll('{coach}', coach).replace('{methods}', nameList(gone.map((m) => PAY_METHOD_LABELS[m]), 'or')),
    })
  }
  return rows.length
}

export async function eventSpan(db: Db, eventId: string): Promise<{ startDate: string; endDate: string; firstStartsAt: Date; lastEndsAt: Date; dayCount: number } | null> {
  return maybeOne(db,
    `SELECT min(date)::text AS "startDate", max(date)::text AS "endDate", min(starts_at) AS "firstStartsAt", max(ends_at) AS "lastEndsAt",
       count(*)::int AS "dayCount" FROM event_days WHERE event_id = $1 AND status = 'scheduled' HAVING count(*) > 0`, [eventId])
}

export { refundRuleLabel } from '@/lib/events-format'
