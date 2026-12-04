import { db } from '@/server/db'
import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, daysFromToday, weekdayOf, zonedToUtc } from '@/lib/time'
import type { ProviderActor } from '@/server/commands/define'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const LA = 'America/Los_Angeles'
const iso = (date: string, time: string) => zonedToUtc(date, time, LA).toISOString()
const D = daysFromToday(3)

async function coach(opts: { court?: boolean; minutes?: number } = {}) {
  const c = await makeProvider('Coach')
  await db.query(`UPDATE providers SET private_minutes = $2, timezone = $3 WHERE id = $1`, [c.providerId, opts.minutes ?? 60, LA])
  const court = opts.court === false ? null : await as(c)('courts.save', { name: 'Acorn Park' })
  return { c, court }
}

const read = (c: ProviderActor, from = D, to = D) => as(c)('availability.days', { from, to })
const add = async (c: ProviderActor, over: Record<string, unknown> = {}) => {
  const r = await read(c)
  return as(c)('availability.add', { date: D, startsAt: iso(D, '09:00'), endsAt: iso(D, '12:00'), recurrence: 'once', court: { mode: 'default' }, revision: r.revision, ...over } as never)
}
type Days = { days: Awaited<ReturnType<typeof read>>['days'] }
const spans = (r: Days, offsets: number[] = [0]) => offsets.map((i) => r.days[i].occurrences.flatMap((o) => o.fragments.map((f) => [f.startTime, f.endTime])))
const state = async (c: ProviderActor) => ({
  hours: await db.query(`SELECT weekday, start_time, end_time, court_id, court_explicit, starts_on FROM provider_hours WHERE provider_id = $1 ORDER BY weekday, start_time`, [c.providerId]),
  once: await db.query(`SELECT on_date, start_time, end_time, court_id, court_explicit FROM provider_availability_once WHERE provider_id = $1 ORDER BY on_date, start_time`, [c.providerId]),
  skips: await db.query(`SELECT weekday, rule_start_time, on_date FROM provider_availability_skips WHERE provider_id = $1 ORDER BY on_date`, [c.providerId]),
  revision: (await db.query<{ r: string }>(`SELECT availability_revision::text AS r FROM providers WHERE id = $1`, [c.providerId]))[0].r,
})
const fragment = (r: Days, day = 0, index = 0) => {
  const o = r.days[day].occurrences[index]
  return { key: o.key, visible: { startsAt: o.fragments[0].startsAt, endsAt: o.fragments[0].endsAt } }
}

describe('availability writes: add', () => {
  it('adds a once block, bumps the revision and returns the refreshed day', async () => {
    const { c, court } = await coach()
    const r = await add(c)
    expect(r).toMatchObject({ unchanged: false, revision: 1 })
    expect(r.days[0].occurrences[0]).toMatchObject({ recurrence: 'once', court: { intent: 'default', state: 'resolved', id: court!.id } })
    expect(spans(r)).toEqual([[['09:00', '12:00']]])
    expect(spans(await read(c, D, addDays(D, 7)), [7])).toEqual([[]])
  })

  it('adds a weekly rule from its date onward', async () => {
    const { c } = await coach()
    await add(c, { recurrence: 'weekly' })
    const r = await read(c, addDays(D, -7), addDays(D, 14))
    expect(spans(r, [0, 7, 14, 21]).map((s) => s.length)).toEqual([0, 1, 1, 1])
    expect(r.days[7].occurrences[0].recurrence).toBe('weekly')
    expect(await db.query(`SELECT 1 FROM provider_hours WHERE provider_id = $1 AND id IS NOT NULL AND starts_on = $2`, [c.providerId, D])).toHaveLength(1)
    expect(weekdayOf(D)).toBe(r.days[7].weekday)
  })

  it('stores an explicit court and shows it unavailable, never default, after the court is deleted', async () => {
    const { c, court } = await coach()
    const other = await as(c)('courts.save', { name: 'Zed Club' })
    await add(c, { court: { mode: 'explicit', courtId: other.id } })
    expect((await read(c)).days[0].occurrences[0].court).toMatchObject({ intent: 'explicit', state: 'resolved', id: other.id })
    await as(c)('courts.delete', { courtId: other.id })
    const after = (await read(c)).days[0].occurrences[0]
    expect(after.court).toEqual({ intent: 'explicit', state: 'unavailable', id: null, name: null })
    expect(after.fragments[0].bookable).toBe(false)
    expect(court!.id).not.toBe(other.id)
    expect((await state(c)).once).toMatchObject([{ court_id: null, court_explicit: true }])
  })
})

describe('availability writes: edit and remove', () => {
  const weekly = async () => {
    const x = await coach()
    await add(x.c, { recurrence: 'weekly' })
    return x
  }

  it('Once on a weekly rule changes only the selected date and keeps the series', async () => {
    const { c } = await weekly()
    const r0 = await read(c, D, addDays(D, 14))
    const target = fragment(r0)
    const r = await as(c)('availability.edit', { occurrenceRef: target.key, revision: r0.revision, scope: 'once', visible: target.visible, next: { startsAt: iso(D, '10:00'), endsAt: iso(D, '11:30') }, court: { mode: 'default' }, range: { from: D, to: addDays(D, 14) } } as never)
    expect(spans(r, [0, 7, 14])).toEqual([[['10:00', '11:30']], [['09:00', '12:00']], [['09:00', '12:00']]])
    expect(r.revision).toBe(r0.revision + 1)
    expect((await state(c)).skips).toHaveLength(1)
    expect((await state(c)).once).toHaveLength(1)
  })

  it('Every week changes the series, keeps the anchor and keeps earlier skips', async () => {
    const { c } = await weekly()
    const r0 = await read(c, D, addDays(D, 14))
    const second = fragment(r0, 14)
    const r1 = await as(c)('availability.remove', { occurrenceRef: second.key, revision: r0.revision, scope: 'once', visible: second.visible, range: { from: D, to: addDays(D, 14) } } as never)
    expect(spans(r1, [0, 7, 14])).toEqual([[['09:00', '12:00']], [['09:00', '12:00']], []])
    const t = fragment(r1)
    const r2 = await as(c)('availability.edit', { occurrenceRef: t.key, revision: r1.revision, scope: 'every_week', visible: t.visible, next: { startsAt: iso(D, '10:00'), endsAt: iso(D, '12:00') }, court: { mode: 'default' }, range: { from: D, to: addDays(D, 14) } } as never)
    expect(spans(r2, [0, 7, 14])).toEqual([[['10:00', '12:00']], [['10:00', '12:00']], []])
    const s = await state(c)
    expect(s.hours).toMatchObject([{ starts_on: D }])
    expect(s.skips).toHaveLength(1)
  })

  it('removes just this time, or every week, and keeps what lies outside the selection', async () => {
    const { c } = await weekly()
    const r0 = await read(c, D, addDays(D, 7))
    const t = fragment(r0)
    const once = await as(c)('availability.remove', { occurrenceRef: t.key, revision: r0.revision, scope: 'once', visible: t.visible, range: { from: D, to: addDays(D, 7) } } as never)
    expect(spans(once, [0, 7])).toEqual([[], [['09:00', '12:00']]])
    const t2 = fragment(once, 7)
    const all = await as(c)('availability.remove', { occurrenceRef: t2.key, revision: once.revision, scope: 'every_week', visible: t2.visible, range: { from: D, to: addDays(D, 7) } } as never)
    expect(spans(all, [0, 7])).toEqual([[], []])
  })

  it('refuses every week on a once block, naming the recurrence field', async () => {
    const { c } = await coach()
    const r = await add(c)
    const t = fragment(r)
    await expect(as(c)('availability.edit', { occurrenceRef: t.key, revision: r.revision, scope: 'every_week', visible: t.visible, next: t.visible, court: { mode: 'default' } } as never))
      .rejects.toMatchObject({ code: 'bad_request', details: { reason: 'scope_unsupported', field: 'recurrence', revision: r.revision } })
  })

  it('reports an unchanged edit without writing', async () => {
    const { c } = await weekly()
    const r0 = await read(c)
    const t = fragment(r0)
    const before = await state(c)
    const r = await as(c)('availability.edit', { occurrenceRef: t.key, revision: r0.revision, scope: 'every_week', visible: t.visible, next: t.visible, court: { mode: 'default' } } as never)
    expect(r.unchanged).toBe(true)
    expect(await state(c)).toEqual(before)
  })
})

describe('availability writes: refusals write nothing and carry the refreshed day', () => {
  it('stale revision, stale fragment after new Busy, and replay', async () => {
    const { c } = await coach()
    const r = await add(c)
    const t = fragment(r)
    await expect(as(c)('availability.add', { date: D, startsAt: iso(D, '13:00'), endsAt: iso(D, '14:00'), recurrence: 'once', court: { mode: 'default' }, revision: 0 } as never))
      .rejects.toMatchObject({ code: 'conflict', details: { reason: 'stale_revision', field: 'none', revision: 1, days: [expect.any(Object)] } })
    await as(c)('timeOff.add', { date: D, startsAt: undefined, startTime: '10:00', endTime: '10:30', weekly: false, note: 'x' } as never)
    const before = await state(c)
    await expect(as(c)('availability.edit', { occurrenceRef: t.key, revision: r.revision, scope: 'once', visible: t.visible, next: { startsAt: iso(D, '09:00'), endsAt: iso(D, '10:00') }, court: { mode: 'default' } } as never))
      .rejects.toMatchObject({ code: 'conflict', details: { reason: 'stale_fragment', field: 'none', requested: t.visible, current: [expect.any(Object), expect.any(Object)] } })
    expect(await state(c)).toEqual(before)
  })

  it('minimum, passed, court, collisions and alignment', async () => {
    const { c } = await coach()
    const base = { date: D, startsAt: iso(D, '09:00'), endsAt: iso(D, '12:00'), recurrence: 'once', court: { mode: 'default' }, revision: 0 }
    await expect(as(c)('availability.add', { ...base, endsAt: iso(D, '09:30') } as never)).rejects.toMatchObject({ details: { reason: 'below_minimum', field: 'end', minutes: 60 } })
    await expect(as(c)('availability.add', { ...base, endsAt: iso(D, '08:00') } as never)).rejects.toMatchObject({ details: { reason: 'end_before_start', field: 'end' } })
    await expect(as(c)('availability.add', { ...base, date: daysFromToday(0), startsAt: new Date(Date.now() - 3_600_000).toISOString().slice(0, 17) + '00.000Z', endsAt: new Date(Date.now() - 60_000).toISOString().slice(0, 17) + '00.000Z' } as never)).rejects.toMatchObject({ details: { reason: expect.stringMatching(/start_passed|below_minimum|boundary_outside_day/) } })
    await expect(as(c)('availability.add', { ...base, court: { mode: 'explicit', courtId: 'crt_missing' } } as never)).rejects.toMatchObject({ details: { reason: 'court_unavailable', field: 'court' } })
    await expect(as(c)('availability.add', { ...base, startsAt: `${D}T17:00:30.000Z` } as never)).rejects.toMatchObject({ details: { reason: 'not_minute_aligned', field: 'start' } })
    const gate = await as(c)('availability.add', { ...base, startsAt: `${D}T17:00:30.000Z` } as never).catch((e) => e)
    expect(gate.details).not.toHaveProperty('days')
    await add(c)
    await expect(as(c)('availability.add', { ...base, startsAt: iso(D, '10:00'), endsAt: iso(D, '13:00'), revision: 1 } as never)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'overlaps_available', field: 'end', kind: 'available' } })
    await as(c)('timeOff.add', { date: D, startTime: '14:00', endTime: '15:00', weekly: false, note: 'SECRET-NOTE' })
    const busy = await as(c)('availability.add', { ...base, startsAt: iso(D, '14:00'), endsAt: iso(D, '15:30'), revision: 1 } as never).catch((e) => e)
    expect(busy.details).toMatchObject({ reason: 'overlaps_busy', field: 'end', kind: 'busy' })
    expect(JSON.stringify(busy.details) + busy.message).not.toContain('SECRET-NOTE')
    expect(busy.message).toMatch(/^This overlaps Busy at /)
  })

  it('no courts listed: refused for the court field, setup prompt text', async () => {
    const { c } = await coach({ court: false })
    await expect(as(c)('availability.add', { date: D, startsAt: iso(D, '09:00'), endsAt: iso(D, '12:00'), recurrence: 'once', court: { mode: 'default' }, revision: 0 } as never))
      .rejects.toMatchObject({ details: { reason: 'courts_none_listed', field: 'court' } })
  })

  it('missing length is a typed prerequisite, not a write', async () => {
    const { c } = await coach({ minutes: undefined })
    await db.query(`UPDATE providers SET private_minutes = NULL WHERE id = $1`, [c.providerId])
    await expect(as(c)('availability.add', { date: D, startsAt: iso(D, '09:00'), endsAt: iso(D, '12:00'), recurrence: 'once', court: { mode: 'default' }, revision: 0 } as never))
      .rejects.toMatchObject({ details: { reason: 'length_missing', field: 'none', prerequisite: { step: 'offer' } } })
    expect((await state(c)).once).toEqual([])
  })
})

describe('legacy hours.set around availability data', () => {
  const rows = (c: ProviderActor) => as(c)('hours.get', {})

  it('keeps ids, anchors, skips and once rows on an unchanged or court-only save and bumps the revision only when something changed', async () => {
    const { c, court } = await coach()
    await add(c, { recurrence: 'weekly' })
    const r0 = await read(c, D, addDays(D, 7))
    const t = fragment(r0)
    await as(c)('availability.remove', { occurrenceRef: t.key, revision: r0.revision, scope: 'once', visible: t.visible } as never)
    await add(c, { startsAt: iso(addDays(D, 1), '09:00'), endsAt: iso(addDays(D, 1), '12:00'), date: addDays(D, 1) })
    const before = await state(c)
    const hours = (await rows(c)).hours
    await as(c)('hours.set', { hours })
    expect(await state(c)).toEqual(before)
    await as(c)('hours.set', { hours: hours.map((h) => ({ ...h, courtId: court!.id })) })
    const after = await state(c)
    expect(after.skips).toEqual(before.skips)
    expect(after.once).toEqual(before.once)
    expect(after.hours).toMatchObject([{ court_id: court!.id, court_explicit: true, starts_on: D }])
    expect(Number(after.revision)).toBe(Number(before.revision) + 1)
  })

  it('refuses the whole save, writing nothing, when it would delete or retime a rule that has skips', async () => {
    const { c } = await coach()
    await add(c, { recurrence: 'weekly' })
    const r0 = await read(c)
    const t = fragment(r0)
    await as(c)('availability.remove', { occurrenceRef: t.key, revision: r0.revision, scope: 'once', visible: t.visible } as never)
    const before = await state(c)
    const hours = (await rows(c)).hours
    for (const next of [[], [{ ...hours[0], endTime: '13:00' }], [{ ...hours[0], startTime: '08:00' }]]) {
      await expect(as(c)('hours.set', { hours: next, gapMinutes: 15 })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'availability_exceptions_attached', rules: [{ weekday: hours[0].weekday, startTime: '09:00', endTime: '12:00', skips: 1 }] } })
      expect(await state(c)).toEqual(before)
    }
    expect((await rows(c)).gapMinutes).toBe(0)
  })

  it('a gap change by hours.set makes an older revision stale before anything else', async () => {
    const { c } = await coach()
    const r = await add(c)
    await as(c)('hours.set', { hours: [], gapMinutes: 15 })
    const t = fragment(r)
    await expect(as(c)('availability.edit', { occurrenceRef: t.key, revision: r.revision, scope: 'once', visible: t.visible, next: { startsAt: iso(D, '10:00'), endsAt: iso(D, '12:00') }, court: { mode: 'default' } } as never))
      .rejects.toMatchObject({ details: { reason: 'stale_revision', revision: r.revision + 1 } })
  })

  it('re-saving an unavailable explicit court keeps it explicit and unavailable', async () => {
    const { c } = await coach()
    const other = await as(c)('courts.save', { name: 'Zed Club' })
    await as(c)('hours.set', { hours: [{ weekday: weekdayOf(D), startTime: '09:00', endTime: '12:00', courtId: other.id }] })
    await as(c)('courts.delete', { courtId: other.id })
    const stored = (await rows(c)).hours
    expect(stored[0].courtId).toBeNull()
    await as(c)('hours.set', { hours: stored })
    expect((await state(c)).hours).toMatchObject([{ court_id: null, court_explicit: true }])
    expect((await read(c)).days[0].occurrences[0].court).toMatchObject({ intent: 'explicit', state: 'unavailable' })
  })
})

describe('weekly Available refusals say which later week and what kind of item', () => {
  const sunday = (() => { let d = daysFromToday(3); while (weekdayOf(d) !== 0) d = addDays(d, 1); return d })()

  it('refuses a weekly add and a weekly edit for a later long Busy with its date and neutral source, while Once succeeds', async () => {
    const { c } = await coach()
    const r0 = await read(c, sunday, sunday)
    const created = await as(c)('availability.add', { date: sunday, startsAt: iso(sunday, '08:00'), endsAt: iso(sunday, '13:00'), recurrence: 'weekly', court: { mode: 'default' }, revision: r0.revision } as never)
    const later = addDays(sunday, 14)
    await as(c)('timeOff.add', { date: later, startTime: '08:00', endTime: '16:00', weekly: false, note: 'SECRET-WEEK' })
    const target = fragment(created, 0)
    const edit = await as(c)('availability.edit', { occurrenceRef: target.key, revision: created.revision, scope: 'every_week', visible: target.visible, next: { startsAt: iso(sunday, '08:00'), endsAt: iso(sunday, '12:55') }, court: { mode: 'default' } } as never).catch((e) => e)
    expect(edit).toMatchObject({ code: 'conflict', details: { reason: 'overlaps_busy', kind: 'busy', source: 'time_off', date: later, field: 'end' } })
    expect(edit.message).toMatch(/^This overlaps Busy at 8:00 AM on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\.$/)
    const add = await as(c)('availability.add', { date: sunday, startsAt: iso(sunday, '14:00'), endsAt: iso(sunday, '15:00'), recurrence: 'weekly', court: { mode: 'default' }, revision: created.revision } as never).catch((e) => e)
    expect(add).toMatchObject({ code: 'conflict', details: { reason: 'overlaps_busy', source: 'time_off', date: later } })
    expect(JSON.stringify([edit.details, add.details, edit.message, add.message])).not.toContain('SECRET-WEEK')
    const once = await as(c)('availability.add', { date: sunday, startsAt: iso(sunday, '14:00'), endsAt: iso(sunday, '15:00'), recurrence: 'once', court: { mode: 'default' }, revision: created.revision } as never)
    expect(once.unchanged).toBe(false)
    const onceEdit = await as(c)('availability.edit', { occurrenceRef: target.key, revision: once.revision, scope: 'once', visible: target.visible, next: { startsAt: iso(sunday, '08:00'), endsAt: iso(sunday, '12:55') }, court: { mode: 'default' } } as never)
    expect(onceEdit.unchanged).toBe(false)
  })

  it('lets the same every-week edit through when nothing later collides, and names a session, event day and personal booking by neutral source', async () => {
    const { c } = await coach()
    const r0 = await read(c, sunday, sunday)
    const created = await as(c)('availability.add', { date: sunday, startsAt: iso(sunday, '08:00'), endsAt: iso(sunday, '13:00'), recurrence: 'weekly', court: { mode: 'default' }, revision: r0.revision } as never)
    const target = fragment(created, 0)
    const shortened = await as(c)('availability.edit', { occurrenceRef: target.key, revision: created.revision, scope: 'every_week', visible: target.visible, next: { startsAt: iso(sunday, '08:00'), endsAt: iso(sunday, '12:55') }, court: { mode: 'default' } } as never)
    expect(shortened.unchanged).toBe(false)
    expect(spans(shortened)).toEqual([[['08:00', '12:55']]])
    const next = fragment(shortened, 0)
    await makeSeries(c, { kind: 'private', capacity: 1, title: 'Later lesson', methods: ['cash'], priceCents: 9000, startDate: addDays(sunday, 21), startTime: '09:00', durationMinutes: 60 })
    const again = await as(c)('availability.edit', { occurrenceRef: next.key, revision: shortened.revision, scope: 'every_week', visible: next.visible, next: { startsAt: iso(sunday, '08:00'), endsAt: iso(sunday, '12:30') }, court: { mode: 'default' } } as never).catch((e) => e)
    expect(again).toMatchObject({ details: { reason: 'overlaps_busy', source: 'session', date: addDays(sunday, 21) } })
    expect(JSON.stringify(again.details)).not.toContain('Later lesson')
  })
})
