import { describe, expect, it } from 'vitest'
import { addDays, weekdayOf } from '@/lib/time'
import { CHECK_ORDER, diffHours, nextCourtIntent, planReplace, type CourtChoice, type RawPlan, type PlanRule, type PlanRequest, type Scope, type StoredHour } from '@/server/modules/availability/plan'
import { wallToInstant } from '@/server/modules/availability/wall'

const LA = 'America/Los_Angeles'
const NY = 'America/New_York'
const DEFAULT: CourtChoice = { mode: 'default' }
const NO_COURT = { explicit: false, courtId: null }

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
const at = (date: string, t: string, zone = LA) => wallToInstant(date, t, zone)
const span = (date: string, a: string, b: string, zone = LA) => ({ startsAt: at(date, a, zone), endsAt: at(date, b, zone) })
const iso = (d: Date) => d.toISOString()

const weeklyRule = (over: Partial<PlanRule> = {}): PlanRule => ({ recurrence: 'weekly', startTime: '09:00', endTime: '12:00', anchor: '2026-05-26', skips: ['2026-06-16'], court: NO_COURT, ...over })
const onceRule = (over: Partial<PlanRule> = {}): PlanRule => ({ recurrence: 'once', startTime: '09:00', endTime: '12:00', anchor: null, skips: [], court: NO_COURT, ...over })
const request = (over: Partial<PlanRequest> = {}): PlanRequest => ({
  zone: LA, date: '2026-06-09', rule: weeklyRule(), scope: 'once', visible: span('2026-06-09', '10:00', '11:00'), next: span('2026-06-09', '10:30', '11:30'), court: DEFAULT, ...over,
})
const plan = (req: PlanRequest) => { const r = planReplace(req); if (!r.ok || r.noOpCandidate) throw new Error(JSON.stringify(r)); return r.plan }
const refusal = (req: PlanRequest) => { const r = planReplace(req); if (r.ok) throw new Error('accepted'); return r.refusal }

type Interval = [number, number]
const normalize = (list: Interval[]): Interval[] => {
  const sorted = list.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
  const out: Interval[] = []
  for (const [a, b] of sorted) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

interface Model { recurrence: 'weekly' | 'once'; anchor: string | null; date: string | null; startTime: string; endTime: string; skips: Set<string> }

function applyPlan(rule: PlanRule, date: string, p: RawPlan): Model[] {
  const original: Model = { recurrence: rule.recurrence, anchor: rule.anchor, date: rule.recurrence === 'once' ? date : null, startTime: rule.startTime, endTime: rule.endTime, skips: new Set(rule.skips) }
  if (p.addSkip) original.skips.add(p.addSkip)
  const rows: Model[] = p.deleteRule ? [] : [original]
  for (const r of p.inserts) rows.push({ recurrence: r.recurrence, anchor: r.anchor, date: r.date, startTime: r.startTime, endTime: r.endTime, skips: new Set(r.copySkips) })
  return rows
}

function availableOn(rows: Model[], d: string): Interval[] {
  return normalize(rows.filter((r) => (r.recurrence === 'once' ? r.date === d : r.anchor !== null && d >= r.anchor && weekdayOf(d) === weekdayOf(r.anchor) && !r.skips.has(d)))
    .map((r) => [mins(r.startTime), mins(r.endTime)] as Interval))
}

function lcg(seed: number) {
  let s = seed
  return (n: number) => { s = (s * 1664525 + 1013904223) % 4294967296; return Math.floor((s / 4294967296) * n) }
}

describe('planReplace: once versus every week', () => {
  it('Once on a weekly rule skips only that date and writes date-only prefix, replacement and suffix', () => {
    const p = plan(request({ scope: 'once' }))
    expect(p).toMatchObject({ deleteRule: false, addSkip: '2026-06-09' })
    expect(p.inserts.map((r) => [r.recurrence, r.date, r.anchor, r.startTime, r.endTime, r.copySkips])).toEqual([
      ['once', '2026-06-09', null, '09:00', '10:00', []],
      ['once', '2026-06-09', null, '10:30', '11:30', []],
      ['once', '2026-06-09', null, '11:00', '12:00', []],
    ])
  })

  it('Every week replaces the rule with weekly pieces that keep the original anchor and every existing skip', () => {
    const p = plan(request({ scope: 'every_week' }))
    expect(p).toMatchObject({ deleteRule: true, addSkip: null })
    expect(p.inserts.map((r) => [r.recurrence, r.date, r.anchor, r.startTime, r.endTime, r.copySkips])).toEqual([
      ['weekly', null, '2026-05-26', '09:00', '10:00', ['2026-06-16']],
      ['weekly', null, '2026-05-26', '10:30', '11:30', ['2026-06-16']],
      ['weekly', null, '2026-05-26', '11:00', '12:00', ['2026-06-16']],
    ])
    expect(p.inserts[0].copySkips).not.toBe(request().rule.skips)
  })

  it('Remove keeps only the parts of the rule outside the selected span', () => {
    expect(plan(request({ scope: 'once', next: null })).inserts.map((r) => [r.startTime, r.endTime])).toEqual([['09:00', '10:00'], ['11:00', '12:00']])
    expect(plan(request({ scope: 'every_week', next: null })).inserts.map((r) => [r.recurrence, r.startTime, r.endTime])).toEqual([['weekly', '09:00', '10:00'], ['weekly', '11:00', '12:00']])
    const whole = plan(request({ scope: 'every_week', next: null, visible: span('2026-06-09', '09:00', '12:00') }))
    expect(whole).toMatchObject({ deleteRule: true, addSkip: null, inserts: [] })
    expect(plan(request({ scope: 'once', next: null, visible: span('2026-06-09', '09:00', '12:00') }))).toMatchObject({ deleteRule: false, addSkip: '2026-06-09', inserts: [] })
  })

  it('a once rule is replaced by date-only pieces and has no every-week scope', () => {
    const p = plan(request({ rule: onceRule(), scope: 'once' }))
    expect(p).toMatchObject({ deleteRule: true, addSkip: null })
    expect(p.inserts.every((r) => r.recurrence === 'once' && r.date === '2026-06-09')).toBe(true)
    expect(refusal(request({ rule: onceRule(), scope: 'every_week' }))).toEqual({ reason: 'scope_unsupported' })
  })

  it('carries the court intent: retained pieces keep the rule’s, the replacement takes the chosen one', () => {
    const explicit = { explicit: true, courtId: 'crt_a' }
    const p = plan(request({ rule: weeklyRule({ court: explicit }), court: { mode: 'explicit', courtId: 'crt_b' } }))
    expect(p.inserts.map((r) => r.court)).toEqual([explicit, { explicit: true, courtId: 'crt_b' }, explicit])
    expect(plan(request({ rule: weeklyRule({ court: explicit }), court: DEFAULT })).inserts[1].court).toEqual(NO_COURT)
  })

  it('keeps an unavailable explicit court explicit on the retained pieces and never defaults it', () => {
    const unavailable = { explicit: true, courtId: null }
    const p = plan(request({ rule: weeklyRule({ court: unavailable }), court: { mode: 'explicit', courtId: 'crt_b' } }))
    expect(p.inserts.map((r) => r.court)).toEqual([unavailable, { explicit: true, courtId: 'crt_b' }, unavailable])
    const kept = plan(request({ rule: weeklyRule({ court: unavailable }), scope: 'every_week', next: null }))
    expect(kept.inserts.map((r) => r.court)).toEqual([unavailable, unavailable])
    expect(planReplace(request({ rule: weeklyRule({ court: unavailable }), scope: 'every_week', next: span('2026-06-09', '10:00', '11:00'), visible: span('2026-06-09', '10:00', '11:00'), court: DEFAULT }))).toMatchObject({ noOpCandidate: false })
  })

  it('reports a no-op candidate only when nothing differs, and never for Once on a weekly rule', () => {
    const same = span('2026-06-09', '10:00', '11:00')
    expect(planReplace(request({ scope: 'every_week', next: same }))).toEqual({ ok: true, plan: null, noOpCandidate: true })
    expect(planReplace(request({ scope: 'every_week', next: same, court: { mode: 'explicit', courtId: 'c' } })).ok && 'plan' in planReplace(request({ scope: 'every_week', next: same, court: { mode: 'explicit', courtId: 'c' } }))).toBe(true)
    expect(planReplace(request({ scope: 'every_week', next: same, court: { mode: 'explicit', courtId: 'c' } }))).toMatchObject({ noOpCandidate: false })
    expect(planReplace(request({ scope: 'once', next: same }))).toMatchObject({ noOpCandidate: false })
    expect(planReplace(request({ rule: onceRule(), scope: 'once', next: same }))).toEqual({ ok: true, plan: null, noOpCandidate: true })
  })

  it('preserves everything outside the selected span and leaves other dates alone, over generated cases', () => {
    const rand = lcg(20261204)
    const date = '2026-06-09'
    for (let i = 0; i < 600; i++) {
      const a = rand(1300)
      const b = a + 30 + rand(1380 - a - 30 + 1)
      const va = a + rand(b - a)
      const vb = va + 1 + rand(b - va)
      const na = rand(1380)
      const nb = na + 1 + rand(1439 - na)
      const weekly = rand(2) === 0
      const scope: Scope = weekly && rand(2) === 0 ? 'every_week' : 'once'
      const remove = rand(5) === 0
      const rule: PlanRule = weekly ? weeklyRule({ startTime: hhmm(a), endTime: hhmm(b) }) : onceRule({ startTime: hhmm(a), endTime: hhmm(b) })
      const req = request({ rule, scope, visible: span(date, hhmm(va), hhmm(vb)), next: remove ? null : span(date, hhmm(na), hhmm(nb)) })
      const result = planReplace(req)
      if (!result.ok) throw new Error(JSON.stringify([result, a, b, va, vb, na, nb]))
      if (result.noOpCandidate) continue
      const before = applyPlan(rule, date, { preValidation: true, deleteRule: false, addSkip: null, inserts: [] })
      const after = applyPlan(rule, date, result.plan)
      const expected = normalize([[a, va], [vb, b], ...(remove ? [] : [[na, nb] as Interval])])
      expect(availableOn(after, date)).toEqual(expected)
      const every = weekly && scope === 'every_week'
      for (const offset of [-7, -1, 1, 7, 14, 21]) {
        const d = addDays(date, offset)
        const original = availableOn(before, d)
        if (!every) expect(availableOn(after, d)).toEqual(original)
        else if (original.length === 0) expect(availableOn(after, d)).toEqual([])
        else expect(availableOn(after, d)).toEqual(expected)
      }
      if (every) {
        expect(result.plan.inserts.every((r) => r.anchor === rule.anchor && JSON.stringify(r.copySkips) === JSON.stringify(rule.skips))).toBe(true)
        expect(availableOn(after, '2026-06-16')).toEqual([])
      }
    }
  })
})

describe('planReplace: structural refusals and their order', () => {
  it('refuses end before start, a visible span outside the rule, and a day-boundary endpoint', () => {
    expect(refusal(request({ next: { startsAt: at('2026-06-09', '11:00'), endsAt: at('2026-06-09', '10:00') } }))).toMatchObject({ reason: 'end_before_start', field: 'next.endsAt' })
    expect(refusal(request({ visible: span('2026-06-09', '08:00', '10:00') }))).toMatchObject({ reason: 'visible_outside_source', field: 'visible.startsAt' })
    expect(refusal(request({ visible: span('2026-06-09', '10:00', '13:00') }))).toMatchObject({ reason: 'visible_outside_source', field: 'visible.endsAt' })
    expect(refusal(request({ next: { startsAt: at('2026-06-09', '22:00'), endsAt: at('2026-06-10', '00:00') } }))).toMatchObject({ reason: 'boundary_outside_day', field: 'next.endsAt', role: 'new_endpoint' })
  })

  it('checks in the fixed order: scope, then ordering, then source, then fold', () => {
    expect(CHECK_ORDER).toEqual(['not_minute_aligned', 'stale_revision', 'stale_fragment', 'scope_unsupported', 'end_before_start', 'visible_outside_source', 'fold_unrepresentable', 'boundary_outside_day', 'validation', 'no_op', 'write'])
    const fold = { rule: onceRule({ startTime: '00:30', endTime: '03:00' }), zone: NY, date: '2026-11-01' }
    const secondFold = { startsAt: new Date('2026-11-01T06:15:00Z'), endsAt: new Date('2026-11-01T08:00:00Z') }
    expect(refusal(request({ ...fold, scope: 'every_week', visible: secondFold, next: secondFold }))).toEqual({ reason: 'scope_unsupported' })
    expect(refusal(request({ ...fold, scope: 'once', visible: { startsAt: new Date('2026-11-01T04:00:00Z'), endsAt: secondFold.endsAt }, next: { startsAt: secondFold.endsAt, endsAt: secondFold.startsAt } }))).toMatchObject({ reason: 'end_before_start' })
    expect(refusal(request({ ...fold, scope: 'once', visible: { startsAt: new Date('2026-11-01T04:00:00Z'), endsAt: secondFold.endsAt }, next: secondFold }))).toMatchObject({ reason: 'visible_outside_source' })
    expect(refusal(request({ ...fold, scope: 'once', visible: secondFold, next: secondFold }))).toMatchObject({ reason: 'fold_unrepresentable' })
  })
})

describe('planReplace: clock changes in New York', () => {
  const rule = weeklyRule({ startTime: '00:30', endTime: '03:00', anchor: '2026-10-25', skips: [] })
  const base = { zone: NY, date: '2026-11-01', rule }
  const firstFold = { startsAt: new Date('2026-11-01T04:30:00Z'), endsAt: new Date('2026-11-01T05:30:00Z') }
  const secondFold = { startsAt: new Date('2026-11-01T06:15:00Z'), endsAt: new Date('2026-11-01T08:00:00Z') }

  it('refuses a retained prefix end that sits in the second fold, naming the field and role, and writes nothing', () => {
    const r = refusal(request({ ...base, scope: 'once', visible: secondFold, next: { startsAt: new Date('2026-11-01T07:00:00Z'), endsAt: secondFold.endsAt } }))
    expect(r).toMatchObject({ reason: 'fold_unrepresentable', field: 'visible.startsAt', role: 'retained_prefix_end', instant: '2026-11-01T06:15:00.000Z', wall: '01:15' })
    expect(refusal(request({ ...base, scope: 'every_week', visible: secondFold, next: null }))).toMatchObject({ reason: 'fold_unrepresentable', role: 'retained_prefix_end' })
  })

  it('refuses a new endpoint in the second fold and a retained suffix start in the second fold', () => {
    expect(refusal(request({ ...base, scope: 'once', visible: firstFold, next: { startsAt: firstFold.startsAt, endsAt: new Date('2026-11-01T06:30:00Z') } }))).toMatchObject({ reason: 'fold_unrepresentable', field: 'next.endsAt', role: 'new_endpoint', wall: '01:30' })
    const wide = { startsAt: new Date('2026-11-01T04:30:00Z'), endsAt: new Date('2026-11-01T06:20:00Z') }
    expect(refusal(request({ ...base, scope: 'once', visible: wide, next: null }))).toMatchObject({ reason: 'fold_unrepresentable', field: 'visible.endsAt', role: 'retained_suffix_start' })
  })

  it('accepts the first-fold sibling of the same occurrence and leaves the other fragment’s derived span alone', () => {
    const p = plan(request({ ...base, scope: 'once', visible: firstFold, next: { startsAt: new Date('2026-11-01T04:45:00Z'), endsAt: firstFold.endsAt } }))
    expect(p.inserts.map((r) => [r.startTime, r.endTime])).toEqual([['00:45', '01:30'], ['01:30', '03:00']])
    expect(wallToInstant('2026-11-01', '01:30', NY).toISOString()).toBe('2026-11-01T05:30:00.000Z')
    expect(wallToInstant('2026-11-01', '03:00', NY).toISOString()).toBe(secondFold.endsAt.toISOString())
  })

  it('keeps the sibling fragment’s instants untouched when the first-fold fragment is edited', () => {
    const p = plan(request({ ...base, scope: 'once', visible: firstFold, next: { startsAt: new Date('2026-11-01T04:45:00Z'), endsAt: firstFold.endsAt } }))
    const instants = p.inserts.map((r): [number, number] => [wallToInstant('2026-11-01', r.startTime, NY).getTime(), wallToInstant('2026-11-01', r.endTime, NY).getTime()])
    expect(normalize(instants)).toEqual([[Date.parse('2026-11-01T04:45:00Z'), Date.parse('2026-11-01T08:00:00Z')]])
    expect(instants[instants.length - 1]).toEqual([Date.parse('2026-11-01T05:30:00Z'), secondFold.endsAt.getTime()])
    expect(secondFold.startsAt.getTime()).toBeGreaterThan(instants[instants.length - 1][0])
  })

  it('accepts an interval that crosses both folds when each stored endpoint round-trips', () => {
    const whole = { startsAt: new Date('2026-11-01T04:30:00Z'), endsAt: new Date('2026-11-01T08:00:00Z') }
    const p = plan(request({ ...base, scope: 'once', visible: whole, next: { startsAt: new Date('2026-11-01T04:45:00Z'), endsAt: new Date('2026-11-01T07:30:00Z') } }))
    expect(p.inserts.map((r) => [r.startTime, r.endTime])).toEqual([['00:45', '02:30']])
  })

  it('writes on both 23 and 25 hour days when the endpoints round-trip, and across the spring gap', () => {
    const spring = request({ zone: NY, date: '2026-03-08', rule: weeklyRule({ startTime: '01:00', endTime: '04:00', anchor: '2026-03-01', skips: [] }), scope: 'once',
      visible: { startsAt: new Date('2026-03-08T06:00:00Z'), endsAt: new Date('2026-03-08T08:00:00Z') }, next: { startsAt: new Date('2026-03-08T06:30:00Z'), endsAt: new Date('2026-03-08T07:30:00Z') } })
    expect(plan(spring).inserts.map((r) => [r.startTime, r.endTime])).toEqual([['01:30', '03:30']])
    const fall = request({ zone: NY, date: '2026-11-01', rule: weeklyRule({ startTime: '09:00', endTime: '17:00', anchor: '2026-10-25', skips: [] }), scope: 'every_week',
      visible: span('2026-11-01', '10:00', '11:00', NY), next: span('2026-11-01', '10:00', '12:00', NY) })
    expect(plan(fall).inserts.map((r) => [r.startTime, r.endTime])).toEqual([['09:00', '10:00'], ['10:00', '12:00'], ['11:00', '17:00']])
  })

  it('uses real instants: the same wall label on the two folds names different instants', () => {
    expect(iso(wallToInstant('2026-11-01', '01:15', NY))).toBe('2026-11-01T05:15:00.000Z')
    expect(iso(secondFold.startsAt)).not.toBe(iso(wallToInstant('2026-11-01', '01:15', NY)))
  })
})

describe('planReplace: input gate and precedence', () => {
  const secondFold = { startsAt: new Date('2026-11-01T06:15:00Z'), endsAt: new Date('2026-11-01T08:00:00Z') }
  const fall = { zone: NY, date: '2026-11-01', rule: weeklyRule({ startTime: '00:30', endTime: '03:00', anchor: '2026-10-25', skips: [] }), scope: 'once' as Scope }
  const prevDay = new Date('2026-10-31T20:00:00Z')
  const nextMidnight = new Date('2026-11-02T05:00:00Z')
  const firstFold = { startsAt: new Date('2026-11-01T04:30:00Z'), endsAt: new Date('2026-11-01T05:30:00Z') }

  it('rejects a non-minute instant on any endpoint with a distinct typed refusal naming the field', () => {
    const cases: [Partial<PlanRequest>, string][] = [
      [{ visible: { startsAt: new Date('2026-06-09T17:00:30Z'), endsAt: at('2026-06-09', '11:00') } }, 'visible.startsAt'],
      [{ visible: { startsAt: at('2026-06-09', '10:00'), endsAt: new Date(at('2026-06-09', '11:00').getTime() + 500) } }, 'visible.endsAt'],
      [{ next: { startsAt: new Date(at('2026-06-09', '10:30').getTime() + 1), endsAt: at('2026-06-09', '11:30') } }, 'next.startsAt'],
      [{ next: { startsAt: at('2026-06-09', '10:30'), endsAt: new Date(at('2026-06-09', '11:30').getTime() + 59_999) } }, 'next.endsAt'],
    ]
    for (const [over, field] of cases) expect(refusal(request(over))).toMatchObject({ reason: 'not_minute_aligned', field })
    expect(refusal(request({ next: { startsAt: new Date(Number.NaN), endsAt: at('2026-06-09', '11:30') } }))).toMatchObject({ reason: 'not_minute_aligned', field: 'next.startsAt', instant: 'invalid' })
  })

  it('cannot bypass the gate with an equal-span request that would otherwise be a no-op', () => {
    const seconds = { startsAt: new Date(at('2026-06-09', '10:00').getTime() + 30_000), endsAt: at('2026-06-09', '11:00') }
    expect(planReplace(request({ scope: 'every_week', visible: seconds, next: seconds }))).toMatchObject({ ok: false, refusal: { reason: 'not_minute_aligned', field: 'next.startsAt' } })
    expect(planReplace(request({ scope: 'every_week', visible: span('2026-06-09', '10:00', '11:00'), next: span('2026-06-09', '10:00', '11:00') }))).toMatchObject({ ok: true, noOpCandidate: true })
  })

  it('checks alignment before every other rule, in mixed-invalid requests', () => {
    const off = new Date(at('2026-06-09', '10:30').getTime() + 1000)
    expect(refusal(request({ rule: onceRule(), scope: 'every_week', next: { startsAt: off, endsAt: at('2026-06-09', '11:30') } }))).toMatchObject({ reason: 'not_minute_aligned' })
    expect(refusal(request({ next: { startsAt: at('2026-06-09', '11:30'), endsAt: off } }))).toMatchObject({ reason: 'not_minute_aligned', field: 'next.endsAt' })
    expect(refusal(request({ visible: { startsAt: new Date(at('2026-06-09', '08:00').getTime() + 5), endsAt: at('2026-06-09', '10:00') } }))).toMatchObject({ reason: 'not_minute_aligned', field: 'visible.startsAt' })
  })

  it('refuses a second-fold endpoint before any outside-day endpoint, whichever endpoints carry them', () => {
    expect(refusal(request({ ...fall, visible: secondFold, next: { startsAt: new Date('2026-11-01T07:00:00Z'), endsAt: nextMidnight } }))).toMatchObject({ reason: 'fold_unrepresentable', field: 'visible.startsAt' })
    expect(refusal(request({ ...fall, visible: firstFold, next: { startsAt: prevDay, endsAt: new Date('2026-11-01T06:30:00Z') } }))).toMatchObject({ reason: 'fold_unrepresentable', field: 'next.endsAt' })
    expect(refusal(request({ ...fall, visible: firstFold, next: { startsAt: new Date('2026-11-01T06:30:00Z'), endsAt: nextMidnight } }))).toMatchObject({ reason: 'fold_unrepresentable', field: 'next.startsAt' })
  })

  it('keeps the endpoint order within one reason', () => {
    expect(refusal(request({ ...fall, visible: secondFold, next: { startsAt: new Date('2026-11-01T06:15:00Z'), endsAt: new Date('2026-11-01T06:45:00Z') } }))).toMatchObject({ reason: 'fold_unrepresentable', field: 'next.startsAt' })
    expect(refusal(request({ ...fall, visible: secondFold, next: { startsAt: new Date('2026-11-01T07:00:00Z'), endsAt: new Date('2026-11-01T07:30:00Z') } }))).toMatchObject({ reason: 'fold_unrepresentable', field: 'visible.startsAt' })
    expect(refusal(request({ ...fall, visible: firstFold, next: { startsAt: prevDay, endsAt: nextMidnight } }))).toMatchObject({ reason: 'boundary_outside_day', field: 'next.startsAt' })
  })

  it('marks every plan as pre-validation and can emit overlapping or same-start pieces for a later layer to refuse', () => {
    const p = plan(request({ scope: 'every_week', next: span('2026-06-09', '09:00', '10:30') }))
    expect(p.preValidation).toBe(true)
    const starts = p.inserts.map((r) => r.startTime)
    expect(starts).toEqual(['09:00', '09:00', '11:00'])
    expect(p.inserts[0].endTime > p.inserts[1].startTime).toBe(true)
    const r = planReplace(request({ scope: 'every_week', next: span('2026-06-09', '10:00', '11:00'), visible: span('2026-06-09', '10:00', '11:00') }))
    expect(r).toMatchObject({ ok: true, noOpCandidate: true })
    expect(r).not.toHaveProperty('unchanged')
  })
})

describe('diffHours: the planned protection for the legacy editor', () => {
  const stored = (weekday: number, startTime: string, endTime: string, courtId: string | null = null, courtExplicit = false): StoredHour => ({ weekday, startTime, endTime, courtId, courtExplicit })
  const skips = new Map([['2:09:00', 3]])

  it('refuses deleting, retiming or changing the end of a rule that has skips, and names the rule and count', () => {
    const rows = [stored(2, '09:00', '12:00'), stored(3, '09:00', '12:00')]
    for (const input of [
      [{ weekday: 3, startTime: '09:00', endTime: '12:00' }],
      [{ weekday: 2, startTime: '10:00', endTime: '12:00' }, { weekday: 3, startTime: '09:00', endTime: '12:00' }],
      [{ weekday: 2, startTime: '09:00', endTime: '13:00' }, { weekday: 3, startTime: '09:00', endTime: '12:00' }],
    ]) {
      expect(diffHours(rows, input, skips)).toEqual({ blocked: true, refusals: [{ weekday: 2, startTime: '09:00', endTime: '12:00', skips: 3 }] })
    }
  })

  it('passes unchanged saves, court-only changes, new keys and deleting a rule with no skips', () => {
    const rows = [stored(2, '09:00', '12:00'), stored(3, '09:00', '12:00')]
    const same = [{ weekday: 2, startTime: '09:00', endTime: '12:00' }, { weekday: 3, startTime: '09:00', endTime: '12:00' }]
    expect(diffHours(rows, same, skips)).toEqual({ blocked: false, keep: same, update: [], insert: [], remove: [] })
    const court = diffHours(rows, [{ ...same[0], courtId: 'crt_a' }, same[1]], skips)
    expect(court).toMatchObject({ blocked: false })
    expect('update' in court && court.update).toEqual([{ weekday: 2, startTime: '09:00', endTime: '12:00', court: { explicit: true, courtId: 'crt_a' } }])
    expect(diffHours(rows, [same[0]], skips)).toMatchObject({ blocked: false, remove: [{ weekday: 3, startTime: '09:00' }] })
    const added = diffHours(rows, [...same, { weekday: 4, startTime: '09:00', endTime: '10:00' }], skips)
    expect('insert' in added && added.insert).toHaveLength(1)
  })

  it('sets intent from the new input and never turns an unavailable explicit court into default', () => {
    expect(nextCourtIntent(undefined, 'crt_a')).toEqual({ explicit: true, courtId: 'crt_a' })
    expect(nextCourtIntent(stored(1, '09:00', '10:00'), null)).toEqual({ explicit: false, courtId: null })
    expect(nextCourtIntent(stored(1, '09:00', '10:00', 'crt_a', true), null)).toEqual({ explicit: false, courtId: null })
    expect(nextCourtIntent(stored(1, '09:00', '10:00', null, true), null)).toEqual({ explicit: true, courtId: null })
    const rows = [stored(1, '09:00', '10:00', null, true), stored(2, '09:00', '10:00', 'crt_a', true), stored(3, '09:00', '10:00')]
    const d = diffHours(rows, [{ weekday: 1, startTime: '09:00', endTime: '10:00' }, { weekday: 2, startTime: '09:00', endTime: '10:00' }, { weekday: 3, startTime: '09:00', endTime: '10:00' }], new Map())
    if (d.blocked) throw new Error('blocked')
    expect(d.keep.map((k) => k.weekday)).toEqual([1, 3])
    expect(d.update).toEqual([{ weekday: 2, startTime: '09:00', endTime: '10:00', court: { explicit: false, courtId: null } }])
  })

  it('never lists an independent once row: it only sees weekly rules', () => {
    expect(Object.keys(diffHours([], [], new Map())).sort()).toEqual(['blocked', 'insert', 'keep', 'remove', 'update'])
  })
})
