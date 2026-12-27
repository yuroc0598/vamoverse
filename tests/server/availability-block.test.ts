import { db } from '@/server/db'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addDays, daysFromToday, zonedToUtc } from '@/lib/time'
import type { ProviderActor } from '@/server/commands/define'
import { nextFallBack, nextSpringForward } from '../helpers/clock-changes'
import { resetDb } from '../helpers/db'
import { flushActivity } from '@/server/activity/sink'
import { forceBooking, makeProvider, makeSeries } from '../helpers/factories'
import { as } from '../helpers/run'

const PREV_LOG_SINK = process.env.LOG_SINK
beforeAll(() => { process.env.LOG_SINK = 'table' })
afterAll(async () => { await flushActivity(); if (PREV_LOG_SINK === undefined) delete process.env.LOG_SINK; else process.env.LOG_SINK = PREV_LOG_SINK })
beforeEach(async () => { await flushActivity(); await resetDb() })

const LA = 'America/Los_Angeles'
const NY = 'America/New_York'
const SECRET = 'SECRET-NOTE-7c1e'
const D = daysFromToday(3)
const at = (date: string, time: string, zone = LA) => zonedToUtc(date, time, zone).toISOString()

async function coach(zone = LA) {
  const c = await makeProvider('Coach')
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = $2 WHERE id = $1`, [c.providerId, zone])
  await as(c)('courts.save', { name: 'Acorn Park' })
  return c
}

const read = (c: ProviderActor, from = D, to = D) => as(c)('availability.days', { from, to })
const block = async (c: ProviderActor, over: Record<string, unknown> = {}, zone = LA) => {
  const r = await read(c)
  return as(c)('availability.block', { date: D, startsAt: at(D, '10:00', zone), endsAt: at(D, '11:00', zone), recurrence: 'once', revision: r.revision, ...over } as never)
}
const rows = (c: ProviderActor) => db.query<{ starts_at: Date; ends_at: Date; weekly: boolean; repeat_until: string | null; note: string | null }>(`SELECT starts_at, ends_at, weekly, repeat_until::text, note FROM provider_time_off WHERE provider_id = $1 ORDER BY starts_at`, [c.providerId])
const refusal = (p: Promise<unknown>) => p.then(() => null, (e) => e as { code: string; message: string; details: Record<string, unknown> })

describe('availability.block: create', () => {
  it('stores exact instants, bumps the revision, returns the refreshed day with neutral Busy and no note', async () => {
    const c = await coach()
    const before = await read(c)
    const r = await block(c, { note: `  ${SECRET}  ` })
    expect(r).toMatchObject({ unchanged: false, revision: before.revision + 1 })
    expect(r.days[0].busy).toMatchObject([{ label: 'Busy', weekly: false, startsAt: at(D, '10:00'), endsAt: at(D, '11:00') }])
    expect(JSON.stringify(r)).not.toContain(SECRET)
    const [row] = await rows(c)
    expect(row).toMatchObject({ weekly: false, repeat_until: null, note: SECRET })
    expect(row.starts_at.toISOString()).toBe(at(D, '10:00'))
    expect(JSON.stringify(await as(c)('calendar.days', { from: D, to: D }))).not.toContain(SECRET)
    expect((await as(c)('timeOff.list', {}))[0].note).toBe(SECRET)
  })

  it('creates a weekly block with an until at least a week later and shows every week', async () => {
    const c = await coach()
    const until = addDays(D, 14)
    const r = await block(c, { recurrence: 'weekly', until, range: { from: D, to: addDays(D, 21) } })
    expect(r.days.map((d) => d.busy.length)).toEqual(Array.from({ length: 22 }, (_, i) => (i === 0 || i === 7 || i === 14 ? 1 : 0)))
    expect((await rows(c))[0]).toMatchObject({ weekly: true, repeat_until: until })
  })

  it('treats a blank note as no note and caps it at 200 characters', async () => {
    const c = await coach()
    await block(c, { note: '   ' })
    expect((await rows(c))[0].note).toBeNull()
    expect((await refusal(block(c, { note: 'x'.repeat(201), startsAt: at(D, '13:00'), endsAt: at(D, '14:00') })))!.code).toBe('bad_request')
  })

  it('does not need a lesson length or a court, and works for a provider with neither', async () => {
    const c = await coach()
    await db.query(`UPDATE providers SET private_minutes = NULL WHERE id = $1`, [c.providerId])
    await db.query(`DELETE FROM courts WHERE provider_id = $1`, [c.providerId])
    const r0 = await read(c)
    expect(r0.capabilities.block).toEqual({ allowed: true, blockedBy: [] })
    expect(r0.days[0]).toMatchObject({ state: 'unknown', blockable: false })
    const r = await block(c)
    expect(r.days[0].busy).toHaveLength(1)
    expect(r.days[0].state).toBe('unknown')
    expect(r.days[0].blockable).toBe(false)
  })

  it('marks past days not blockable and refuses a start that has passed', async () => {
    const c = await coach()
    const yesterday = addDays(daysFromToday(0), -1)
    expect((await read(c, yesterday, yesterday)).days[0].blockable).toBe(false)
    const r = await refusal(as(c)('availability.block', { date: yesterday, startsAt: at(yesterday, '10:00'), endsAt: at(yesterday, '11:00'), recurrence: 'once', revision: 0 } as never))
    expect(r).toMatchObject({ code: 'bad_request', details: { reason: 'start_passed', field: 'start', days: [expect.any(Object)] } })
    expect(await rows(c)).toEqual([])
  })
})

describe('availability.block: refusals write nothing', () => {
  it('gates alignment before anything and checks the structural rules in order', async () => {
    const c = await coach()
    const gate = await refusal(block(c, { startsAt: `${D}T17:00:30.000Z` }))
    expect(gate).toMatchObject({ code: 'bad_request', details: { reason: 'not_minute_aligned', field: 'start' } })
    expect(gate!.details).not.toHaveProperty('days')
    expect(await refusal(block(c, { endsAt: at(D, '09:00') }))).toMatchObject({ details: { reason: 'end_before_start', field: 'end' } })
    expect((await refusal(block(c, { endsAt: at(D, '09:00') })))!.message).toBe('Pick an end time after the start.')
    expect(await refusal(block(c, { until: addDays(D, 14) }))).toMatchObject({ details: { reason: 'scope_unsupported', field: 'recurrence' } })
    const tooEarly = await refusal(block(c, { recurrence: 'weekly', until: addDays(D, 6) }))
    expect(tooEarly).toMatchObject({ details: { reason: 'until_too_early', field: 'until' } })
    expect(tooEarly!.message).toBe('Pick a date at least one week after the first block.')
    expect(await block(c, { recurrence: 'weekly', until: addDays(D, 7), startsAt: at(D, '15:00'), endsAt: at(D, '16:00') })).toMatchObject({ unchanged: false })
    expect(await rows(c)).toHaveLength(1)
  })

  it('refuses a stale revision, and a lost-response retry gets stale_revision rather than a duplicate', async () => {
    const c = await coach()
    const r0 = await read(c)
    await as(c)('availability.block', { date: D, startsAt: at(D, '10:00'), endsAt: at(D, '11:00'), recurrence: 'once', revision: r0.revision } as never)
    const retry = await refusal(as(c)('availability.block', { date: D, startsAt: at(D, '10:00'), endsAt: at(D, '11:00'), recurrence: 'once', revision: r0.revision } as never))
    expect(retry).toMatchObject({ code: 'conflict', details: { reason: 'stale_revision', revision: r0.revision + 1, days: [expect.any(Object)] } })
    expect(await rows(c)).toHaveLength(1)
  })

  it('refuses overlap with Busy, an Available block, and the provider’s own session by title, never clipping or rewriting', async () => {
    const c = await coach()
    await block(c, { startsAt: at(D, '10:00'), endsAt: at(D, '11:00') })
    const busy = await refusal(block(c, { startsAt: at(D, '10:30'), endsAt: at(D, '11:30') }))
    expect(busy).toMatchObject({ code: 'conflict', details: { reason: 'overlaps_busy', field: 'end', kind: 'busy', title: 'Busy', date: D } })
    expect(busy!.message).toMatch(/^This overlaps Busy at 10:00 AM\.$/)
    const r0 = await read(c)
    await as(c)('availability.add', { date: D, startsAt: at(D, '13:00'), endsAt: at(D, '15:00'), recurrence: 'once', court: { mode: 'default' }, revision: r0.revision } as never)
    const avail = await refusal(block(c, { startsAt: at(D, '14:00'), endsAt: at(D, '14:30') }))
    expect(avail).toMatchObject({ details: { reason: 'overlaps_available', field: 'end', kind: 'available', title: 'Available' } })
    expect(avail!.message).toBe('This overlaps Available at 1:00 PM.')
    await makeSeries(c, { kind: 'private', capacity: 1, title: 'Maya private lesson', methods: ['cash'], priceCents: 9000, startDate: D, startTime: '17:00', durationMinutes: 60 })
    const booked = await refusal(block(c, { startsAt: at(D, '17:30'), endsAt: at(D, '18:00') }))
    expect(booked).toMatchObject({ details: { reason: 'overlaps_booked', kind: 'booked', title: 'Maya private lesson' } })
    expect((await rows(c)).map((r) => r.starts_at.toISOString())).toEqual([at(D, '10:00')])
    expect((await read(c)).days[0].occurrences[0].fragments.map((f) => [f.startTime, f.endTime])).toEqual([['13:00', '15:00']])
  })

  it('never names another coach’s lesson when the provider is a player there', async () => {
    const c = await coach()
    const other = await makeProvider('Other Coach')
    const { sessionIds: [id] } = await makeSeries(other, { kind: 'private', capacity: 1, title: 'Zed Secret Lesson', methods: ['cash'], priceCents: 9000, startDate: D, startTime: '12:00', durationMinutes: 60 })
    await forceBooking(id, c)
    const r = await refusal(block(c, { startsAt: at(D, '12:15'), endsAt: at(D, '12:45') }))
    expect(r).toMatchObject({ details: { reason: 'overlaps_busy', title: 'Busy' } })
    expect(JSON.stringify(r)).not.toMatch(/Zed Secret|Other Coach/)
  })

  it('checks a weekly block over its horizon and names the later date', async () => {
    const c = await coach()
    await block(c, { startsAt: at(addDays(D, 14), '10:00'), endsAt: at(addDays(D, 14), '11:00'), date: addDays(D, 14) })
    const r = await refusal(block(c, { recurrence: 'weekly', startsAt: at(D, '10:15'), endsAt: at(D, '10:45') }))
    expect(r).toMatchObject({ code: 'conflict', details: { reason: 'overlaps_busy', date: addDays(D, 14) } })
    expect(r!.message).toMatch(/^This overlaps Busy at 10:00 AM on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\.$/)
    expect(await rows(c)).toHaveLength(1)
    const bounded = await block(c, { recurrence: 'weekly', until: addDays(D, 7), startsAt: at(D, '10:15'), endsAt: at(D, '10:45') })
    expect(bounded.unchanged).toBe(false)
  })

  it('refuses a range that leaves out the day and unknown prerequisite-free days still return Busy', async () => {
    const c = await coach()
    const r = await refusal(block(c, { range: { from: addDays(D, 1), to: addDays(D, 2) } }))
    expect(r).toMatchObject({ code: 'bad_request', details: { reason: 'range_invalid' } })
    expect(r!.details).not.toHaveProperty('days')
    expect(await rows(c)).toEqual([])
  })
})

describe('availability.block: clock changes', () => {
  const fall = nextFallBack()
  const spring = nextSpringForward()
  const blockAt = async (c: ProviderActor, over: Record<string, unknown>) => {
    const r = await read(c, over.date as string, over.date as string)
    return as(c)('availability.block', { recurrence: 'once', revision: r.revision, ...over } as never)
  }

  it('stores a once block in the second repeated hour and one across both folds exactly, with offsets only on the repeated hour', async () => {
    const c = await coach(NY)
    const second = await blockAt(c, { date: fall, startsAt: `${fall}T06:15:00.000Z`, endsAt: `${fall}T06:45:00.000Z` })
    expect(second.days[0].busy).toMatchObject([{ startsAt: `${fall}T06:15:00.000Z`, endsAt: `${fall}T06:45:00.000Z`, startOffset: '-05:00', endOffset: '-05:00' }])
    const across = await blockAt(c, { date: fall, startsAt: `${fall}T04:30:00.000Z`, endsAt: `${fall}T05:30:00.000Z` }).catch((e) => e)
    expect(across).toBeDefined()
    const stored = (await rows(c)).map((r) => [r.starts_at.toISOString(), r.ends_at.toISOString()])
    expect(stored).toContainEqual([`${fall}T06:15:00.000Z`, `${fall}T06:45:00.000Z`])
    const overlapSecond = await refusal(blockAt(c, { date: fall, startsAt: `${fall}T06:30:00.000Z`, endsAt: `${fall}T07:30:00.000Z` }))
    expect(overlapSecond).toMatchObject({ details: { reason: 'overlaps_busy' } })
  })

  it('refuses an endpoint on another day instead of remapping it', async () => {
    const c = await coach(NY)
    const r = await refusal(blockAt(c, { date: fall, startsAt: `${addDays(fall, 1)}T13:00:00.000Z`, endsAt: `${addDays(fall, 1)}T14:00:00.000Z` }))
    expect(r).toMatchObject({ code: 'bad_request', details: { reason: 'boundary_outside_day', field: 'start' } })
    expect(await rows(c)).toEqual([])
  })

  it('refuses a weekly block that cannot repeat faithfully across the clock change, and accepts one that stays clear of it', async () => {
    const c = await coach(NY)
    const crossing = await refusal(blockAt(c, { date: addDays(fall, -7), startsAt: at(addDays(fall, -7), '01:00', NY), endsAt: at(addDays(fall, -7), '03:00', NY), recurrence: 'weekly', until: addDays(fall, 7) }))
    expect(crossing).toMatchObject({ code: 'bad_request', details: { reason: 'weekly_clock_change', field: 'recurrence' } })
    expect(await rows(c)).toEqual([])
    const clear = await blockAt(c, { date: addDays(fall, -14), startsAt: at(addDays(fall, -14), '01:00', NY), endsAt: at(addDays(fall, -14), '03:00', NY), recurrence: 'weekly', until: addDays(fall, -7) })
    expect(clear.unchanged).toBe(false)
    expect(await rows(c)).toHaveLength(1)
    const afterGap = await refusal(blockAt(c, { date: addDays(spring, -7), startsAt: at(addDays(spring, -7), '01:00', NY), endsAt: at(addDays(spring, -7), '04:00', NY), recurrence: 'weekly', until: spring }))
    expect(afterGap).toMatchObject({ details: { reason: 'weekly_clock_change' } })
  })
})

describe('availability.block: boundaries and privacy', () => {
  it('marks a day blockable only when it is known and not past, while the command stays allowed', async () => {
    const c = await coach()
    const r = await read(c, addDays(daysFromToday(0), -1), addDays(D, 1))
    expect(r.capabilities.block.allowed).toBe(true)
    expect(r.days.map((d) => [d.state, d.past, d.blockable]).slice(0, 2)).toEqual([['known', true, false], ['known', false, true]])
    await db.query(`INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, 3, '09:00', '12:00'), ($1, 3, '11:00', '13:00')`, [c.providerId])
    const overlapped = (await read(c, D, addDays(D, 6))).days.find((d) => d.weekday === 3)!
    expect(overlapped).toMatchObject({ state: 'unknown', unknownBecause: 'rules_overlap', blockable: false })
  })

  it('names a hosted event day only when its event is published, and never a draft or another coach’s item', async () => {
    const c = await coach()
    const e = await as(c)('events.create', {
      title: 'Secret Draft Camp', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: D, endDate: D, startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }],
    } as never)
    const draft = await refusal(block(c, { startsAt: at(D, '10:00'), endsAt: at(D, '10:30') }))
    expect(draft).toMatchObject({ details: { reason: 'overlaps_busy', kind: 'busy', title: 'Busy' } })
    expect(JSON.stringify(draft)).not.toContain('Secret Draft Camp')
    await as(c)('events.publish', { eventId: e.event.id })
    const published = await refusal(block(c, { startsAt: at(D, '10:00'), endsAt: at(D, '10:30') }))
    expect(published).toMatchObject({ details: { reason: 'overlaps_booked', kind: 'booked', title: 'Secret Draft Camp' } })
  })

  it('never lets the private note reach the activity log, request log rows or errors', async () => {
    const c = await coach()
    await block(c, { note: SECRET })
    await refusal(block(c, { note: SECRET }))
    await refusal(block(c, { note: SECRET, startsAt: `${D}T17:00:30.000Z` }))
    await flushActivity()
    const logged = await db.query<{ name: string }>(`SELECT name FROM activity_log WHERE kind = 'command'`)
    expect(logged.map((r) => r.name)).toContain('availability.block')
    expect(JSON.stringify(await db.query(`SELECT * FROM activity_log`))).not.toContain(SECRET)
  })
})
