import { zonedParts } from '@/lib/time'
import { wallToInstant } from './wall'

export type Scope = 'once' | 'every_week'
export type Recurrence = 'weekly' | 'once'

export interface CourtIntent { explicit: boolean; courtId: string | null }

export type CourtChoice = { mode: 'default' } | { mode: 'explicit'; courtId: string }

export interface PlanRule {
  recurrence: Recurrence
  startTime: string
  endTime: string
  anchor: string | null
  skips: string[]
  court: CourtIntent
}

export interface Span { startsAt: Date; endsAt: Date }

export interface PlanRequest {
  zone: string
  date: string
  rule: PlanRule
  scope: Scope
  visible: Span
  next: Span | null
  court: CourtChoice
}

export interface PlannedRow {
  recurrence: Recurrence
  date: string | null
  anchor: string | null
  startTime: string
  endTime: string
  court: CourtIntent
  copySkips: string[]
}

export interface RawPlan { preValidation: true; deleteRule: boolean; addSkip: string | null; inserts: PlannedRow[] }

export type BoundaryRole = 'new_endpoint' | 'retained_prefix_end' | 'retained_suffix_start'

export interface PlanRefusal {
  reason: 'not_minute_aligned' | 'scope_unsupported' | 'end_before_start' | 'visible_outside_source' | 'fold_unrepresentable' | 'boundary_outside_day'
  field?: 'next.startsAt' | 'next.endsAt' | 'visible.startsAt' | 'visible.endsAt'
  role?: BoundaryRole
  instant?: string
  wall?: string
}

export type PlanResult = { ok: true; plan: RawPlan; noOpCandidate: false } | { ok: true; plan: null; noOpCandidate: true } | { ok: false; refusal: PlanRefusal }

export const CHECK_ORDER = ['not_minute_aligned', 'stale_revision', 'stale_fragment', 'scope_unsupported', 'end_before_start', 'visible_outside_source', 'fold_unrepresentable', 'boundary_outside_day', 'validation', 'no_op', 'write'] as const

const wallOf = (instant: Date, zone: string) => zonedParts(instant, zone)

export type Endpoint = NonNullable<PlanRefusal['field']>

const MINUTE = 60_000

export function boundary(zone: string, date: string, instant: Date, field: Endpoint, role: BoundaryRole): PlanRefusal | null {
  const parts = wallOf(instant, zone)
  if (parts.date !== date) return { reason: 'boundary_outside_day', field, role, instant: instant.toISOString(), wall: `${parts.date} ${parts.time}` }
  if (wallToInstant(date, parts.time, zone).getTime() !== instant.getTime()) return { reason: 'fold_unrepresentable', field, role, instant: instant.toISOString(), wall: parts.time }
  return null
}

function unaligned(req: PlanRequest): PlanRefusal | null {
  const endpoints: [Endpoint, Date | null][] = [['next.startsAt', req.next?.startsAt ?? null], ['next.endsAt', req.next?.endsAt ?? null], ['visible.startsAt', req.visible.startsAt], ['visible.endsAt', req.visible.endsAt]]
  for (const [field, instant] of endpoints) {
    if (instant && !(instant.getTime() % MINUTE === 0)) return { reason: 'not_minute_aligned', field, instant: Number.isNaN(instant.getTime()) ? 'invalid' : instant.toISOString() }
  }
  return null
}

const sameCourt = (a: CourtIntent, b: CourtIntent) => a.explicit === b.explicit && a.courtId === b.courtId

export const choiceIntent = (choice: CourtChoice): CourtIntent => (choice.mode === 'explicit' ? { explicit: true, courtId: choice.courtId } : { explicit: false, courtId: null })

export function planReplace(req: PlanRequest): PlanResult {
  const { zone, date, rule, scope, visible, next } = req
  const misaligned = unaligned(req)
  if (misaligned) return { ok: false, refusal: misaligned }
  if (scope === 'every_week' && rule.recurrence !== 'weekly') return { ok: false, refusal: { reason: 'scope_unsupported' } }
  if (visible.endsAt.getTime() <= visible.startsAt.getTime()) return { ok: false, refusal: { reason: 'end_before_start', field: 'visible.endsAt' } }
  if (next && next.endsAt.getTime() <= next.startsAt.getTime()) return { ok: false, refusal: { reason: 'end_before_start', field: 'next.endsAt' } }
  const ruleStart = wallToInstant(date, rule.startTime, zone)
  const ruleEnd = wallToInstant(date, rule.endTime, zone)
  if (visible.startsAt < ruleStart || visible.endsAt > ruleEnd) return { ok: false, refusal: { reason: 'visible_outside_source', field: visible.startsAt < ruleStart ? 'visible.startsAt' : 'visible.endsAt' } }
  const hasPrefix = visible.startsAt > ruleStart
  const hasSuffix = visible.endsAt < ruleEnd
  const checks = [
    next ? boundary(zone, date, next.startsAt, 'next.startsAt', 'new_endpoint') : null,
    next ? boundary(zone, date, next.endsAt, 'next.endsAt', 'new_endpoint') : null,
    hasPrefix ? boundary(zone, date, visible.startsAt, 'visible.startsAt', 'retained_prefix_end') : null,
    hasSuffix ? boundary(zone, date, visible.endsAt, 'visible.endsAt', 'retained_suffix_start') : null,
  ]
  const found = checks.filter((c): c is PlanRefusal => c !== null)
  const refusal = found.find((c) => c.reason === 'fold_unrepresentable') ?? found[0]
  if (refusal) return { ok: false, refusal }
  const court = choiceIntent(req.court)
  if (next && scope === (rule.recurrence === 'weekly' ? 'every_week' : 'once') && next.startsAt.getTime() === visible.startsAt.getTime() && next.endsAt.getTime() === visible.endsAt.getTime() && sameCourt(court, rule.court)) return { ok: true, plan: null, noOpCandidate: true }
  const every = rule.recurrence === 'weekly' && scope === 'every_week'
  const row = (startTime: string, endTime: string, intent: CourtIntent): PlannedRow => ({
    recurrence: every ? 'weekly' : 'once', date: every ? null : date, anchor: every ? rule.anchor : null, startTime, endTime, court: intent, copySkips: every ? [...rule.skips] : [],
  })
  const inserts: PlannedRow[] = []
  if (hasPrefix) inserts.push(row(rule.startTime, wallOf(visible.startsAt, zone).time, rule.court))
  if (next) inserts.push(row(wallOf(next.startsAt, zone).time, wallOf(next.endsAt, zone).time, court))
  if (hasSuffix) inserts.push(row(wallOf(visible.endsAt, zone).time, rule.endTime, rule.court))
  return { ok: true, noOpCandidate: false, plan: { preValidation: true, deleteRule: every || rule.recurrence === 'once', addSkip: rule.recurrence === 'weekly' && scope === 'once' ? date : null, inserts } }
}

export interface StoredHour { weekday: number; startTime: string; endTime: string; courtId: string | null; courtExplicit: boolean }

export interface HourInput { weekday: number; startTime: string; endTime: string; courtId?: string | null }

export interface HoursChanges {
  blocked: false
  keep: HourInput[]
  update: { weekday: number; startTime: string; endTime: string; court: CourtIntent }[]
  insert: { weekday: number; startTime: string; endTime: string; court: CourtIntent }[]
  remove: { weekday: number; startTime: string }[]
}

export interface HoursBlocked { blocked: true; refusals: { weekday: number; startTime: string; endTime: string; skips: number }[] }

export type HoursDiff = HoursChanges | HoursBlocked

export function nextCourtIntent(stored: StoredHour | undefined, courtId: string | null | undefined): CourtIntent {
  if (courtId) return { explicit: true, courtId }
  if (stored && stored.courtExplicit && stored.courtId === null) return { explicit: true, courtId: null }
  return { explicit: false, courtId: null }
}

const keyOf = (weekday: number, startTime: string) => `${weekday}:${startTime}`

export function diffHours(stored: StoredHour[], input: HourInput[], skipCounts: Map<string, number>): HoursDiff {
  const old = new Map(stored.map((h) => [keyOf(h.weekday, h.startTime), h]))
  const wanted = new Map(input.map((h) => [keyOf(h.weekday, h.startTime), h]))
  const diff: HoursChanges = { blocked: false, keep: [], update: [], insert: [], remove: [] }
  const refusals: HoursBlocked['refusals'] = []
  for (const [key, h] of old) {
    const skips = skipCounts.get(key) ?? 0
    const want = wanted.get(key)
    if (!want) {
      diff.remove.push({ weekday: h.weekday, startTime: h.startTime })
      if (skips > 0) refusals.push({ weekday: h.weekday, startTime: h.startTime, endTime: h.endTime, skips })
    } else if (want.endTime !== h.endTime && skips > 0) {
      refusals.push({ weekday: h.weekday, startTime: h.startTime, endTime: h.endTime, skips })
    }
  }
  if (refusals.length) return { blocked: true, refusals }
  for (const [key, want] of wanted) {
    const h = old.get(key)
    const court = nextCourtIntent(h, want.courtId)
    if (!h) diff.insert.push({ weekday: want.weekday, startTime: want.startTime, endTime: want.endTime, court })
    else if (want.endTime !== h.endTime || court.explicit !== (h.courtExplicit || h.courtId !== null) || court.courtId !== h.courtId) diff.update.push({ weekday: want.weekday, startTime: want.startTime, endTime: want.endTime, court })
    else diff.keep.push(want)
  }
  return diff
}
