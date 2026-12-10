import { z } from 'zod'
import { addDays, formatDateTime, formatTime, todayIn, weekdayOf, zonedParts, zonedToUtc } from '@/lib/time'
import { HOURS_COPY } from '@/lib/format'
import { maybeOne, tx, type Db } from '../../db'
import { fail, type Reason } from '../../errors'
import { newId } from '../../ids'
import { isoDate, optionalText } from '../../schemas'
import { blocksBetween } from '../providers/hours'
import { listCourts } from '../providers/courts'
import { providerTimeZone } from '../providers/profile'
import { personalSpans, readAvailability, readAvailabilitySnapshot, resolveRole, ROLES, type AvailabilityDay, type Occurrence, type Role } from './derive'
import { boundary, planReplace, type CourtChoice, type CourtIntent, type Endpoint, type PlanRefusal, type PlanRule, type RawPlan } from './plan'
import { dayBounds, wallToInstant } from './wall'

export const availabilityBlockInput = z.object({ date: isoDate, startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/, 'Use an ISO time ending in Z'), endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/, 'Use an ISO time ending in Z'), recurrence: z.enum(['once', 'weekly']), until: isoDate.nullish(), note: optionalText(200).optional(), revision: z.number().int().min(0), role: z.enum(['private', 'hitting']).optional(), range: z.object({ from: isoDate, to: isoDate }).optional() })

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
const MINUTE = 60_000
const SCAN_WEEKS = 52
const MAX_DAYS = 42

const instant = z.string().regex(INSTANT, 'Use an ISO time ending in Z')
const span = z.object({ startsAt: instant, endsAt: instant })
const court = z.discriminatedUnion('mode', [z.object({ mode: z.literal('default') }), z.object({ mode: z.literal('explicit'), courtId: z.string().min(1).max(100) })])
const range = z.object({ from: isoDate, to: isoDate }).optional()
const common = { revision: z.number().int().min(0), role: z.enum(ROLES).optional(), range }

export const availabilityAddInput = z.object({ date: isoDate, startsAt: instant, endsAt: instant, recurrence: z.enum(['once', 'weekly']), court, ...common })
export const availabilityEditInput = z.object({ occurrenceRef: z.string().min(3).max(200), scope: z.enum(['once', 'every_week']), visible: span, next: span, court, ...common })
export const availabilityGapInput = z.object({
  gapMinutes: z.union([z.literal(0), z.literal(15), z.literal(30)]),
  revision: z.number().int().min(0),
  role: z.enum(ROLES).optional(),
  range,
  chatBoundary: z.unknown().optional(),
}).strict()

export const availabilityRemoveInput = z.object({ occurrenceRef: z.string().min(3).max(200), scope: z.enum(['once', 'every_week']), visible: span, ...common })

type Field = 'start' | 'end' | 'court' | 'recurrence' | 'until' | 'none'

const fieldOf = (endpoint?: Endpoint): Field => (endpoint ? (endpoint.endsWith('startsAt') ? 'start' : 'end') : 'none')

interface Ctx { t: Db; providerId: string; role: Role | undefined; now: Date; clock: () => Date }

type RunTx = typeof tx

interface Refusal { code: 'bad_request' | 'conflict'; reason: string; field: Field; message: string; extra?: Record<string, unknown> }

class Refused extends Error {
  constructor(readonly refusal: Refusal) { super(refusal.reason) }
}

const refuse = (code: Refusal['code'], reason: string, field: Field, message: string, extra: Record<string, unknown> = {}) => new Refused({ code, reason, field, message, extra })

async function refusalError(providerId: string, role: Role | undefined, r: { from: string; to: string }, clock: () => Date, runTx: RunTx, refusal: Refusal) {
  const read = await readAvailabilitySnapshot(providerId, { from: r.from, to: r.to, role }, clock(), runTx)
  const details: Reason = { reason: refusal.reason, field: refusal.field, ...refusal.extra, revision: read.revision, asOf: read.asOf, days: read.days }
  return refusal.code === 'conflict' ? fail.conflict(refusal.message, details) : fail.badRequest(refusal.message, details)
}

const MESSAGES: Record<string, string> = {
  not_minute_aligned: 'Use whole minutes.',
  scope_unsupported: 'That change isn’t available for this time.',
  end_before_start: HOURS_COPY.endAfterStart,
  visible_outside_source: 'That time isn’t part of this block.',
  fold_unrepresentable: 'That time can’t be saved on this day.',
  boundary_outside_day: 'Pick a time within the day.',
  stale_revision: 'Your calendar changed. Try again.',
  stale_fragment: 'This time changed. Try again.',
  target_not_active_on_date: 'This time is no longer there.',
  target_past: 'That time has already passed.',
  day_unknown: 'This day can’t be changed right now.',
  start_passed: 'Pick a time that hasn’t passed.',
  court_unavailable: 'Pick a court.',
  courts_none_listed: 'Pick a court from Calendar settings.',
  length_missing: 'Set your lesson length first.',
  role_required: 'Choose lessons or hitting first.',
}

const plannerRefusal = (r: PlanRefusal): Refused => {
  const field: Field = r.reason === 'scope_unsupported' ? 'recurrence' : fieldOf(r.field)
  const extra: Record<string, unknown> = {}
  if (r.field) extra.endpoint = r.field
  if (r.role) extra.role = r.role
  if (r.instant) extra.instant = r.instant
  if (r.wall) extra.wall = r.wall
  return refuse('bad_request', r.reason, field, MESSAGES[r.reason] ?? r.reason, extra)
}

function parseRef(ref: string): { ruleRef: string; date: string } | null {
  const at = ref.lastIndexOf('@')
  if (at < 1) return null
  const date = ref.slice(at + 1)
  return isoDate.safeParse(date).success ? { ruleRef: ref.slice(0, at), date } : null
}

const toDate = (v: string) => new Date(v)

function gate(entries: [string, string | null][]): void {
  for (const [field, value] of entries) {
    if (value === null) continue
    const ms = new Date(value).getTime()
    if (!(ms % MINUTE === 0)) throw fail.badRequest(MESSAGES.not_minute_aligned, { reason: 'not_minute_aligned', field: field.endsWith('startsAt') ? 'start' : 'end', endpoint: field, instant: Number.isNaN(ms) ? 'invalid' : new Date(ms).toISOString() })
  }
}

interface RuleRow { kind: 'weekly' | 'once'; id: string | null; weekday: number; startTime: string; endTime: string; courtId: string | null; courtExplicit: boolean; startsOn: string | null }

async function loadRule(t: Db, providerId: string, ruleRef: string): Promise<RuleRow | null> {
  const hours = `SELECT id, weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime", court_id AS "courtId", court_explicit AS "courtExplicit", starts_on::text AS "startsOn" FROM provider_hours`
  if (ruleRef.startsWith('r:')) {
    const row = await maybeOne<Omit<RuleRow, 'kind'>>(t, `${hours} WHERE provider_id = $1 AND id = $2`, [providerId, ruleRef.slice(2)])
    return row ? { kind: 'weekly', ...row } : null
  }
  if (ruleRef.startsWith('legacy:')) {
    const [, weekday, hh, mm] = ruleRef.split(':')
    const row = await maybeOne<Omit<RuleRow, 'kind'>>(t, `${hours} WHERE provider_id = $1 AND weekday = $2 AND start_time = ($3 || ':00')::time`, [providerId, Number(weekday), `${hh}:${mm}`])
    return row ? { kind: 'weekly', ...row } : null
  }
  if (ruleRef.startsWith('o:')) {
    const row = await maybeOne<{ id: string; date: string; startTime: string; endTime: string; courtId: string | null; courtExplicit: boolean }>(t,
      `SELECT id, on_date::text AS date, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime", court_id AS "courtId", court_explicit AS "courtExplicit" FROM provider_availability_once WHERE provider_id = $1 AND id = $2`, [providerId, ruleRef.slice(2)])
    return row ? { kind: 'once', id: row.id, weekday: weekdayOf(row.date), startTime: row.startTime, endTime: row.endTime, courtId: row.courtId, courtExplicit: row.courtExplicit, startsOn: row.date } : null
  }
  return null
}

const intentOf = (row: { courtId: string | null; courtExplicit: boolean }): CourtIntent => ({ explicit: row.courtId !== null || row.courtExplicit, courtId: row.courtId })

const overlap = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end

async function courtError(ctx: Ctx, choice: CourtChoice): Promise<Refused | null> {
  const courts = await listCourts(ctx.t, ctx.providerId)
  if (choice.mode === 'explicit') return courts.some((c) => c.id === choice.courtId) ? null : refuse('bad_request', 'court_unavailable', 'court', MESSAGES.court_unavailable, { courtId: choice.courtId })
  return courts.length ? null : refuse('bad_request', 'courts_none_listed', 'court', MESSAGES.courts_none_listed)
}

interface Window { start: number; end: number }

type Source = 'session' | 'event_day' | 'time_off' | 'personal_booking' | 'occupied' | 'available_weekly' | 'available_once' | 'available_other'

const collision = (title: string, kind: string, zone: string, w: Window, date: string, source: Source, firstDate = date): Refused => refuse('conflict', kind === 'available' ? 'overlaps_available' : 'overlaps_busy', 'end',
  `This overlaps ${title} at ${formatTime(new Date(w.start), zone)}${date === firstDate ? '' : ` on ${shortDate(date, zone)}`}.`,
  { kind, source, startsAt: new Date(w.start).toISOString(), endsAt: new Date(w.end).toISOString(), date })

function dayCollisions(day: AvailabilityDay, zone: string, next: Window, others: Occurrence[], retained: Window[], date: string): Refused | null {
  for (const o of others) {
    const w = { start: Date.parse(o.source.startsAt), end: Date.parse(o.source.endsAt) }
    if (overlap(next, w)) return collision('Available', 'available', zone, w, date, 'available_other')
  }
  for (const w of retained) if (overlap(next, w)) return collision('Available', 'available', zone, w, date, 'available_other')
  for (const [list, source] of [[day.busy, 'time_off'], [day.occupied, 'occupied']] as const) {
    for (const b of list) {
      const w = { start: Date.parse(b.startsAt), end: Date.parse(b.endsAt) }
      if (overlap(next, w)) return collision('Busy', 'busy', zone, w, date, source)
    }
  }
  return null
}

async function weeklyScan(ctx: Ctx, zone: string, userId: string, date: string, wall: { start: string; end: string }, weekday: number, skipDates: Set<string>, exceptRule: string | null): Promise<Refused | null> {
  const first = addDays(date, 7)
  const last = addDays(date, SCAN_WEEKS * 7)
  const from = dayBounds(first, zone).startsAt
  const to = dayBounds(addDays(last, 1), zone).startsAt
  const span = (x: { start: Date; end: Date }, source: Source) => ({ start: new Date(x.start).getTime(), end: new Date(x.end).getTime(), source })
  const sessions = await ctx.t.query<{ start: Date; end: Date }>(`SELECT starts_at AS start, ends_at AS "end" FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at < $3 AND ends_at > $2`, [ctx.providerId, from, to])
  const eventDays = await ctx.t.query<{ start: Date; end: Date }>(
    `SELECT d.starts_at AS start, d.ends_at AS "end" FROM event_days d JOIN events e ON e.id = d.event_id
     WHERE d.status = 'scheduled' AND e.status IN ('draft','published') AND d.starts_at < $3 AND d.ends_at > $2
       AND EXISTS (SELECT 1 FROM event_hosts h JOIN providers pr ON pr.user_id = h.user_id WHERE h.event_id = e.id AND h.status = 'accepted' AND pr.id = $1)`, [ctx.providerId, from, to])
  const personal = await personalSpans(ctx.t, userId, from, to)
  const off = await blocksBetween(ctx.t, ctx.providerId, from, to, zone)
  const busy = [
    ...sessions.map((x) => span(x, 'session')), ...eventDays.map((x) => span(x, 'event_day')),
    ...personal.map((x) => span({ start: x.startsAt, end: x.endsAt }, 'personal_booking')), ...off.map((x) => span({ start: x.startsAt, end: x.endsAt }, 'time_off')),
  ]
  const others = await ctx.t.query<{ id: string | null; weekday: number; startTime: string; endTime: string }>(
    `SELECT id, weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime" FROM provider_hours WHERE provider_id = $1 AND weekday = $2`, [ctx.providerId, weekday])
  const onces = await ctx.t.query<{ date: string; startTime: string; endTime: string }>(
    `SELECT on_date::text AS date, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime" FROM provider_availability_once WHERE provider_id = $1 AND on_date >= $2 AND on_date <= $3`, [ctx.providerId, first, last])
  for (let d = first; d <= last; d = addDays(d, 7)) {
    if (skipDates.has(d)) continue
    const w = { start: wallToInstant(d, wall.start, zone).getTime(), end: wallToInstant(d, wall.end, zone).getTime() }
    const hit = busy.filter((b) => overlap(w, b)).sort((x, y) => x.start - y.start)[0]
    if (hit) return collision('Busy', 'busy', zone, hit, d, hit.source, date)
    for (const o of others) {
      if (exceptRule !== null && (o.id ? `r:${o.id}` : `legacy:${o.weekday}:${o.startTime}`) === exceptRule) continue
      if (wall.start < o.endTime && o.startTime < wall.end) return collision('Available', 'available', zone, { start: wallToInstant(d, o.startTime, zone).getTime(), end: wallToInstant(d, o.endTime, zone).getTime() }, d, 'available_weekly', date)
    }
    for (const o of onces.filter((x) => x.date === d)) if (wall.start < o.endTime && o.startTime < wall.end) return collision('Available', 'available', zone, { start: wallToInstant(d, o.startTime, zone).getTime(), end: wallToInstant(d, o.endTime, zone).getTime() }, d, 'available_once', date)
  }
  return null
}

async function insertPieces(t: Db, providerId: string, ruleWeekday: number, date: string, plan: RawPlan): Promise<void> {
  for (const row of plan.inserts) {
    if (row.recurrence === 'weekly') {
      await t.query(`INSERT INTO provider_hours (provider_id, weekday, start_time, end_time, court_id, court_explicit, starts_on, id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [providerId, ruleWeekday, row.startTime, row.endTime, row.court.courtId, row.court.explicit, row.anchor, newId('avr')])
      for (const skip of row.copySkips) await t.query(`INSERT INTO provider_availability_skips (provider_id, weekday, rule_start_time, on_date) VALUES ($1, $2, $3, $4)`, [providerId, ruleWeekday, row.startTime, skip])
    } else {
      await t.query(`INSERT INTO provider_availability_once (id, provider_id, on_date, start_time, end_time, court_id, court_explicit) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [newId('avo'), providerId, row.date ?? date, row.startTime, row.endTime, row.court.courtId, row.court.explicit])
    }
  }
}

async function lock(ctx: Ctx, revision: number): Promise<{ userId: string; zone: string }> {
  await ctx.t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [ctx.providerId])
  ctx.now = ctx.clock()
  const row = (await maybeOne<{ revision: string; userId: string; zone: string }>(ctx.t, `SELECT availability_revision::text AS revision, user_id AS "userId", timezone AS zone FROM providers WHERE id = $1 FOR UPDATE`, [ctx.providerId]))!
  if (Number(row.revision) !== revision) throw refuse('conflict', 'stale_revision', 'none', MESSAGES.stale_revision)
  return { userId: row.userId, zone: row.zone }
}

async function prerequisite(ctx: Ctx): Promise<void> {
  const p = (await maybeOne<{ offersCoaching: boolean; offersHitting: boolean; privateMinutes: number | null; hittingMinutes: number | null; gapMinutes: number; userId: string; revision: string }>(ctx.t,
    `SELECT offers_coaching AS "offersCoaching", offers_hitting AS "offersHitting", private_minutes AS "privateMinutes", hitting_minutes AS "hittingMinutes", gap_minutes AS "gapMinutes", user_id AS "userId", availability_revision::text AS revision FROM providers WHERE id = $1`, [ctx.providerId]))!
  const resolved = resolveRole(p, ctx.role)
  if (resolved.unknown) throw refuse('bad_request', resolved.unknown, 'none', MESSAGES[resolved.unknown], { prerequisite: { step: 'offer', reason: resolved.unknown } })
}

function rangeOf(date: string, r: { from: string; to: string } | undefined): { from: string; to: string } {
  if (!r) return { from: date, to: date }
  const span = Math.round((Date.parse(`${r.to}T00:00:00Z`) - Date.parse(`${r.from}T00:00:00Z`)) / 86_400_000) + 1
  if (span < 1 || span > MAX_DAYS || date < r.from || date > r.to) throw fail.badRequest(`Choose 1 to ${MAX_DAYS} days that include the day you are changing.`, { reason: 'range_invalid', field: 'none' })
  return r
}

async function run(db: Db, providerId: string, date: string, input: { revision: number; role?: Role; range?: { from: string; to: string } }, clock: () => Date, runTx: RunTx, body: (ctx: Ctx, zone: string, userId: string) => Promise<{ unchanged: boolean }>, needsLength = true) {
  const r = rangeOf(date, input.range)
  let outcome: { unchanged: boolean }
  try {
    outcome = await runTx(async (t) => {
      const ctx: Ctx = { t, providerId, role: input.role, now: new Date(Number.NaN), clock }
      const { userId, zone } = await lock(ctx, input.revision)
      if (needsLength) await prerequisite(ctx)
      return body(ctx, zone, userId)
    })
  } catch (e) {
    if (e instanceof Refused) throw await refusalError(providerId, input.role, r, clock, runTx, e.refusal)
    throw e
  }
  const read = await readAvailabilitySnapshot(providerId, { from: r.from, to: r.to, role: input.role }, clock(), runTx)
  return { unchanged: outcome.unchanged, revision: read.revision, asOf: read.asOf, days: read.days }
}

export async function addAvailability(db: Db, providerId: string, input: z.output<typeof availabilityAddInput>, clock: () => Date = () => new Date(), runTx: RunTx = tx) {
  gate([['next.startsAt', input.startsAt], ['next.endsAt', input.endsAt]])
  const starts = toDate(input.startsAt)
  const ends = toDate(input.endsAt)
  return run(db, providerId, input.date, input, clock, runTx, async (ctx, zone, userId) => {
    if (ends.getTime() <= starts.getTime()) throw refuse('bad_request', 'end_before_start', 'end', MESSAGES.end_before_start)
    for (const [value, field] of [[starts, 'next.startsAt'], [ends, 'next.endsAt']] as const) {
      const bad = boundary(zone, input.date, value, field, 'new_endpoint')
      if (bad) throw plannerRefusal(bad)
    }
    const read = await readAvailability(ctx.t, providerId, { from: input.date, to: input.date, role: ctx.role }, ctx.now)
    const day = read.days[0]
    if (day.state === 'unknown') throw refuse('conflict', 'day_unknown', 'none', MESSAGES.day_unknown, { unknownBecause: day.unknownBecause })
    const minutes = read.minimum.minutes ?? 0
    if ((ends.getTime() - starts.getTime()) / MINUTE < minutes) throw refuse('bad_request', 'below_minimum', 'end', `Pick at least ${minutes} minutes.`, { minutes, role: read.role })
    if (starts.getTime() <= ctx.now.getTime()) throw refuse('bad_request', 'start_passed', 'start', MESSAGES.start_passed)
    const bad = await courtError(ctx, input.court)
    if (bad) throw bad
    const next = { start: starts.getTime(), end: ends.getTime() }
    const hit = dayCollisions(day, zone, next, day.occurrences, [], input.date)
    if (hit) throw hit
    const wall = { start: zonedParts(starts, zone).time, end: zonedParts(ends, zone).time }
    const weekday = weekdayOf(input.date)
    if (input.recurrence === 'weekly') {
      const scan = await weeklyScan(ctx, zone, userId, input.date, wall, weekday, new Set(), null)
      if (scan) throw scan
      await ctx.t.query(`INSERT INTO provider_hours (provider_id, weekday, start_time, end_time, court_id, court_explicit, starts_on, id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [providerId, weekday, wall.start, wall.end, input.court.mode === 'explicit' ? input.court.courtId : null, input.court.mode === 'explicit', input.date, newId('avr')])
    } else {
      await ctx.t.query(`INSERT INTO provider_availability_once (id, provider_id, on_date, start_time, end_time, court_id, court_explicit) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [newId('avo'), providerId, input.date, wall.start, wall.end, input.court.mode === 'explicit' ? input.court.courtId : null, input.court.mode === 'explicit'])
    }
    await ctx.t.query(`UPDATE providers SET availability_revision = availability_revision + 1 WHERE id = $1`, [providerId])
    return { unchanged: false }
  })
}

function gapWindow(input: { range?: { from: string; to: string } }, zone: string, now: Date): { from: string; to: string } {
  if (!input.range) {
    const today = todayIn(zone, now)
    return { from: today, to: today }
  }
  const r = input.range
  const span = Math.round((Date.parse(`${r.to}T00:00:00Z`) - Date.parse(`${r.from}T00:00:00Z`)) / 86_400_000) + 1
  if (span < 1 || span > MAX_DAYS) throw fail.badRequest(`Choose 1 to ${MAX_DAYS} days to show.`, { reason: 'range_invalid', field: 'none' })
  return r
}

export async function setAvailabilityGap(db: Db, providerId: string, input: z.output<typeof availabilityGapInput>, clock: () => Date = () => new Date(), runTx: RunTx = tx) {
  const window = gapWindow(input, await providerTimeZone(db, providerId), clock())
  let unchanged = false
  try {
    unchanged = await runTx(async (t) => {
      const ctx: Ctx = { t, providerId, role: input.role, now: new Date(Number.NaN), clock }
      await lock(ctx, input.revision)
      const current = (await maybeOne<{ gap: number }>(t, `SELECT gap_minutes AS gap FROM providers WHERE id = $1`, [providerId]))!.gap
      if (current === input.gapMinutes) return true
      await t.query(`UPDATE providers SET gap_minutes = $2, availability_revision = availability_revision + 1 WHERE id = $1`, [providerId, input.gapMinutes])
      return false
    })
  } catch (e) {
    if (e instanceof Refused) {
      const read = await readAvailabilitySnapshot(providerId, { from: window.from, to: window.to, role: input.role }, clock(), runTx)
      const details: Reason = { reason: e.refusal.reason, field: e.refusal.field, ...e.refusal.extra, ...read }
      throw e.refusal.code === 'conflict' ? fail.conflict(e.refusal.message, details) : fail.badRequest(e.refusal.message, details)
    }
    throw e
  }
  const read = await readAvailabilitySnapshot(providerId, { from: window.from, to: window.to, role: input.role }, clock(), runTx)
  return { unchanged, ...read }
}

async function change(db: Db, providerId: string, kind: 'edit' | 'remove', input: z.output<typeof availabilityEditInput> | z.output<typeof availabilityRemoveInput>, clock: () => Date, runTx: RunTx) {
  const edit = kind === 'edit' ? (input as z.output<typeof availabilityEditInput>) : null
  gate([['visible.startsAt', input.visible.startsAt], ['visible.endsAt', input.visible.endsAt], ['next.startsAt', edit?.next.startsAt ?? null], ['next.endsAt', edit?.next.endsAt ?? null]])
  const ref = parseRef(input.occurrenceRef)
  if (!ref) throw fail.badRequest(MESSAGES.target_not_active_on_date, { reason: 'target_not_active_on_date', field: 'none' })
  const visible = { startsAt: toDate(input.visible.startsAt), endsAt: toDate(input.visible.endsAt) }
  const next = edit ? { startsAt: toDate(edit.next.startsAt), endsAt: toDate(edit.next.endsAt) } : null
  return run(db, providerId, ref.date, input, clock, runTx, async (ctx, zone, userId) => {
    const read = await readAvailability(ctx.t, providerId, { from: ref.date, to: ref.date, role: ctx.role }, ctx.now)
    const day = read.days[0]
    if (day.state === 'unknown') throw refuse('conflict', 'day_unknown', 'none', MESSAGES.day_unknown, { unknownBecause: day.unknownBecause })
    if (ref.date < todayIn(read.timezone, ctx.now)) throw refuse('conflict', 'target_past', 'none', MESSAGES.target_past, { date: ref.date })
    const occ = day.occurrences.find((o) => o.key === input.occurrenceRef)
    if (!occ) throw refuse('conflict', 'target_not_active_on_date', 'none', MESSAGES.target_not_active_on_date)
    const exact = occ.fragments.find((f) => Date.parse(f.startsAt) === visible.startsAt.getTime() && Date.parse(f.endsAt) === visible.endsAt.getTime())
    if (!exact) throw refuse('conflict', 'stale_fragment', 'none', MESSAGES.stale_fragment, { requested: { startsAt: visible.startsAt.toISOString(), endsAt: visible.endsAt.toISOString() }, current: occ.fragments.map((f) => ({ startsAt: f.startsAt, endsAt: f.endsAt })) })
    const row = await loadRule(ctx.t, providerId, occ.ruleRef)
    if (!row) throw refuse('conflict', 'target_not_active_on_date', 'none', MESSAGES.target_not_active_on_date)
    const skipDates = row.kind === 'weekly'
      ? (await ctx.t.query<{ date: string }>(`SELECT on_date::text AS date FROM provider_availability_skips WHERE provider_id = $1 AND weekday = $2 AND rule_start_time = ($3 || ':00')::time ORDER BY on_date`, [providerId, row.weekday, row.startTime])).map((k) => k.date)
      : []
    const rule: PlanRule = { recurrence: row.kind, startTime: row.startTime, endTime: row.endTime, anchor: row.kind === 'weekly' ? row.startsOn : null, skips: skipDates, court: intentOf(row) }
    const choice: CourtChoice = edit ? edit.court : { mode: 'default' }
    const planned = planReplace({ zone, date: ref.date, rule, scope: input.scope, visible, next, court: choice })
    if (!planned.ok) throw plannerRefusal(planned.refusal)
    if (next) {
      const minutes = read.minimum.minutes ?? 0
      if ((next.endsAt.getTime() - next.startsAt.getTime()) / MINUTE < minutes) throw refuse('bad_request', 'below_minimum', 'end', `Pick at least ${minutes} minutes.`, { minutes, role: read.role })
      if (next.startsAt.getTime() <= ctx.now.getTime()) throw refuse('bad_request', 'start_passed', 'start', MESSAGES.start_passed)
      const bad = await courtError(ctx, choice)
      if (bad) throw bad
      const ruleStart = wallToInstant(ref.date, row.startTime, zone).getTime()
      const ruleEnd = wallToInstant(ref.date, row.endTime, zone).getTime()
      const retained: Window[] = [{ start: ruleStart, end: visible.startsAt.getTime() }, { start: visible.endsAt.getTime(), end: ruleEnd }].filter((w) => w.end > w.start)
      const others = day.occurrences.filter((o) => o.key !== occ.key)
      const hit = dayCollisions(day, zone, { start: next.startsAt.getTime(), end: next.endsAt.getTime() }, others, retained, ref.date)
      if (hit) throw hit
      if (row.kind === 'weekly' && input.scope === 'every_week') {
        const wall = { start: zonedParts(next.startsAt, zone).time, end: zonedParts(next.endsAt, zone).time }
        const scan = await weeklyScan(ctx, zone, userId, ref.date, wall, row.weekday, new Set(skipDates), occ.ruleRef)
        if (scan) throw scan
      }
    }
    if (planned.noOpCandidate) return { unchanged: true }
    const plan = planned.plan
    if (row.kind === 'weekly') {
      if (plan.addSkip) {
        if (!row.id) await ctx.t.query(`UPDATE provider_hours SET id = $3 WHERE provider_id = $1 AND weekday = $2 AND start_time = ($4 || ':00')::time AND id IS NULL`, [providerId, row.weekday, newId('avr'), row.startTime])
        await ctx.t.query(`INSERT INTO provider_availability_skips (provider_id, weekday, rule_start_time, on_date) VALUES ($1, $2, ($3 || ':00')::time, $4) ON CONFLICT DO NOTHING`, [providerId, row.weekday, row.startTime, plan.addSkip])
      }
      if (plan.deleteRule) await ctx.t.query(`DELETE FROM provider_hours WHERE provider_id = $1 AND weekday = $2 AND start_time = ($3 || ':00')::time`, [providerId, row.weekday, row.startTime])
    } else if (plan.deleteRule) {
      await ctx.t.query(`DELETE FROM provider_availability_once WHERE provider_id = $1 AND id = $2`, [providerId, row.id])
    }
    await insertPieces(ctx.t, providerId, row.weekday, ref.date, plan)
    await ctx.t.query(`UPDATE providers SET availability_revision = availability_revision + 1 WHERE id = $1`, [providerId])
    return { unchanged: false }
  })
}

export const editAvailability = (db: Db, providerId: string, input: z.output<typeof availabilityEditInput>, clock: () => Date = () => new Date(), runTx: RunTx = tx) => change(db, providerId, 'edit', input, clock, runTx)

export const removeAvailability = (db: Db, providerId: string, input: z.output<typeof availabilityRemoveInput>, clock: () => Date = () => new Date(), runTx: RunTx = tx) => change(db, providerId, 'remove', input, clock, runTx)

interface Occ { date: string; start: number; end: number }

interface Seen { start: number; end: number; title: string; kind: 'booked' | 'busy' | 'available' }

const shortDate = (date: string, zone: string) => formatDateTime(wallToInstant(date, '12:00', zone), zone, { hour: undefined, minute: undefined })

function expansion(first: Date, last: Date, input: { date: string; weekly: boolean; until: string | null }, zone: string): { occurrences: Occ[]; faithful: boolean } {
  const startWall = zonedParts(first, zone)
  const endWall = zonedParts(last, zone)
  const dayOffset = Math.round((Date.parse(`${endWall.date}T00:00:00Z`) - Date.parse(`${startWall.date}T00:00:00Z`)) / 86_400_000)
  const elapsed = last.getTime() - first.getTime()
  if (!input.weekly) return { occurrences: [{ date: input.date, start: first.getTime(), end: last.getTime() }], faithful: true }
  const horizon = addDays(input.date, SCAN_WEEKS * 7)
  const stop = input.until && input.until < horizon ? input.until : horizon
  const occurrences: Occ[] = []
  let faithful = true
  for (let d = input.date; d <= stop; d = addDays(d, 7)) {
    const start = zonedToUtc(d, startWall.time, zone).getTime()
    const end = start + elapsed
    if (start !== wallToInstant(d, startWall.time, zone).getTime() || end !== wallToInstant(addDays(d, dayOffset), endWall.time, zone).getTime()) faithful = false
    occurrences.push({ date: d, start, end })
  }
  return { occurrences, faithful }
}

async function blockConflict(ctx: Ctx, zone: string, userId: string, occurrences: Occ[], firstDate: string): Promise<Refused | null> {
  const from = new Date(Math.min(...occurrences.map((o) => o.start)))
  const to = new Date(Math.max(...occurrences.map((o) => o.end)))
  const t = ctx.t
  const own = await t.query<{ start: Date; end: Date; title: string | null }>(
    `SELECT s.starts_at AS start, s.ends_at AS "end", o.title FROM sessions s JOIN offerings o ON o.id = s.offering_id
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND s.starts_at < $3 AND s.ends_at > $2
     UNION ALL
     SELECT d.starts_at, d.ends_at, CASE WHEN e.status = 'published' THEN e.title END FROM event_days d JOIN events e ON e.id = d.event_id
     WHERE d.status = 'scheduled' AND e.status IN ('draft','published') AND d.starts_at < $3 AND d.ends_at > $2
       AND EXISTS (SELECT 1 FROM event_hosts h JOIN providers pr ON pr.user_id = h.user_id WHERE h.event_id = e.id AND h.status = 'accepted' AND pr.id = $1)`, [ctx.providerId, from, to])
  const personal = await personalSpans(t, userId, from, to)
  const off = await blocksBetween(t, ctx.providerId, from, to, zone)
  const dates = occurrences.map((o) => o.date)
  const rules = await t.query<{ weekday: number; startTime: string; endTime: string; startsOn: string | null; id: string | null }>(
    `SELECT weekday, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime", starts_on::text AS "startsOn", id FROM provider_hours WHERE provider_id = $1`, [ctx.providerId])
  const skips = new Set((await t.query<{ weekday: number; startTime: string; onDate: string }>(
    `SELECT weekday, to_char(rule_start_time, 'HH24:MI') AS "startTime", on_date::text AS "onDate" FROM provider_availability_skips WHERE provider_id = $1 AND on_date = ANY($2::date[])`, [ctx.providerId, dates]))
    .map((k) => `${k.weekday}:${k.startTime}:${k.onDate}`))
  const onces = await t.query<{ date: string; startTime: string; endTime: string }>(
    `SELECT on_date::text AS date, to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime" FROM provider_availability_once WHERE provider_id = $1 AND on_date = ANY($2::date[])`, [ctx.providerId, dates])
  for (const o of occurrences) {
    const seen: Seen[] = [
      ...own.map((x): Seen => ({ start: new Date(x.start).getTime(), end: new Date(x.end).getTime(), title: x.title ?? 'Busy', kind: x.title ? 'booked' : 'busy' })),
      ...personal.map((x): Seen => ({ start: new Date(x.startsAt).getTime(), end: new Date(x.endsAt).getTime(), title: 'Busy', kind: 'busy' })),
      ...off.map((x): Seen => ({ start: new Date(x.startsAt).getTime(), end: new Date(x.endsAt).getTime(), title: 'Busy', kind: 'busy' })),
    ].filter((x) => overlap(o, x)).sort((a, b) => a.start - b.start)
    let hit: Seen | undefined = seen[0]
    if (!hit) {
      const wd = weekdayOf(o.date)
      const open = [
        ...rules.filter((r) => r.weekday === wd && (!r.startsOn || o.date >= r.startsOn) && !skips.has(`${r.weekday}:${r.startTime}:${o.date}`)),
        ...onces.filter((r) => r.date === o.date),
      ].map((r): Seen => ({ start: wallToInstant(o.date, r.startTime, zone).getTime(), end: wallToInstant(o.date, r.endTime, zone).getTime(), title: 'Available', kind: 'available' }))
        .filter((x) => overlap(o, x)).sort((a, b) => a.start - b.start)
      hit = open[0]
    }
    if (hit) {
      const reason = hit.kind === 'booked' ? 'overlaps_booked' : hit.kind === 'available' ? 'overlaps_available' : 'overlaps_busy'
      const suffix = o.date === firstDate ? '' : ` on ${shortDate(o.date, zone)}`
      return refuse('conflict', reason, 'end', `This overlaps ${hit.title} at ${formatTime(new Date(hit.start), zone)}${suffix}.`,
        { kind: hit.kind, title: hit.title, startsAt: new Date(hit.start).toISOString(), endsAt: new Date(hit.end).toISOString(), date: o.date })
    }
  }
  return null
}

export async function blockAvailability(db: Db, providerId: string, input: z.output<typeof availabilityBlockInput>, clock: () => Date = () => new Date(), runTx: RunTx = tx) {
  gate([['next.startsAt', input.startsAt], ['next.endsAt', input.endsAt]])
  const starts = toDate(input.startsAt)
  const ends = toDate(input.endsAt)
  const weekly = input.recurrence === 'weekly'
  return run(db, providerId, input.date, input, clock, runTx, async (ctx, zone, userId) => {
    if (ends.getTime() <= starts.getTime()) throw refuse('bad_request', 'end_before_start', 'end', 'Pick an end time after the start.')
    if (input.until && !weekly) throw refuse('bad_request', 'scope_unsupported', 'recurrence', MESSAGES.scope_unsupported, { recurrence: input.recurrence })
    if (input.until && input.until < addDays(input.date, 7)) throw refuse('bad_request', 'until_too_early', 'until', 'Pick a date at least one week after the first block.', { until: input.until })
    for (const [value, field] of [[starts, 'next.startsAt'], [ends, 'next.endsAt']] as const) {
      const parts = zonedParts(value, zone)
      if (parts.date !== input.date) throw plannerRefusal({ reason: 'boundary_outside_day', field, role: 'new_endpoint', instant: value.toISOString(), wall: `${parts.date} ${parts.time}` })
    }
    if (starts.getTime() <= ctx.now.getTime()) throw refuse('bad_request', 'start_passed', 'start', MESSAGES.start_passed)
    if (weekly && ends.getTime() - starts.getTime() > 24 * 3_600_000) throw refuse('bad_request', 'end_before_start', 'end', 'Pick an end time after the start.')
    const plan = expansion(starts, ends, { date: input.date, weekly, until: input.until ?? null }, zone)
    if (!plan.faithful) throw refuse('bad_request', 'weekly_clock_change', 'recurrence', 'This time can’t repeat every week across a clock change.', { recurrence: input.recurrence })
    const hit = await blockConflict(ctx, zone, userId, plan.occurrences, input.date)
    if (hit) throw hit
    await ctx.t.query(`INSERT INTO provider_time_off (id, provider_id, starts_at, ends_at, weekly, repeat_until, note) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [newId('blk'), providerId, starts, ends, weekly, weekly ? input.until ?? null : null, input.note ?? null])
    await ctx.t.query(`UPDATE providers SET availability_revision = availability_revision + 1 WHERE id = $1`, [providerId])
    return { unchanged: false }
  }, false)
}
