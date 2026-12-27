import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function coach() {
  const c = await makeProvider('Alex Rivera')
  await connectPayouts(c)
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-tennis' })
  return c
}

const camp = (title: string, offset: number) => {
  const startDate = daysFromToday(offset)
  return { kind: 'camp', title, audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14, schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 24000 }] } as never
}
const match = (title: string, offset: number) => {
  const startDate = daysFromToday(offset)
  return { kind: 'match', title, audience: 'all', methods: ['venmo'], capacity: 8, schedule: { startDate, endDate: startDate, startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Open singles', priceCents: 3000, capacity: 8, division: { format: 'singles', gender: 'open' } }] } as never
}

describe('offerings.all adds lessonType and startYear, additively, from the existing civil start date', () => {
  it('marks Private, Group and Camps & events rows, and keeps every earlier field and the top-level order', async () => {
    const c = await coach()
    await makeSeries(c, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
    await makeSeries(c, { kind: 'group', title: 'Saturday Clinic', capacity: 4, priceCents: 3000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(4) })
    await as(c)('events.publish', { eventId: (await as(c)('events.create', camp('Winter Camp', 10))).event.id })
    await as(c)('events.publish', { eventId: (await as(c)('events.create', match('Club Open', 12))).event.id })
    const { current, past } = await as(c)('offerings.all', { kind: 'lessons' })
    expect(past).toEqual([])
    const byTitle = Object.fromEntries(current.map((i) => [i.title, i]))
    expect(byTitle['Private lesson']).toMatchObject({ type: 'offering', lessonType: 'private', startYear: Number(daysFromToday(3).slice(0, 4)) })
    expect(byTitle['Saturday Clinic']).toMatchObject({ type: 'offering', lessonType: 'group' })
    expect(byTitle['Winter Camp']).toMatchObject({ type: 'event', lessonType: 'camps' })
    expect(byTitle['Club Open']).toMatchObject({ type: 'event', lessonType: 'camps' })
    expect(current.map((i) => i.lessonType).sort()).toEqual(['camps', 'camps', 'group', 'private'])
    for (const item of current) expect(Object.keys(item).slice(-4)).toEqual(['type', 'lessonType', 'startYear', 'hasIncome'])
    expect(Object.keys(await as(c)('offerings.all', { kind: 'lessons' }))).toEqual(['current', 'past'])
  })

  it('takes the year from the civil start date with no time zone shift, for offerings and events, in Past', async () => {
    const c = await coach()
    const late = await makeSeries(c, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
    const early = await makeSeries(c, { kind: 'group', title: 'Old Clinic', capacity: 4, priceCents: 3000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(4) })
    await db.query(`UPDATE offerings SET start_date = '2025-12-31', start_time = '23:30', status = 'archived' WHERE id = $1`, [late.offering.id])
    await db.query(`UPDATE offerings SET start_date = '2026-01-01', start_time = '00:15', status = 'archived' WHERE id = $1`, [early.offering.id])
    const made = await as(c)('events.create', camp('Old Camp', 10))
    await db.query(`UPDATE events SET status = 'completed' WHERE id = $1`, [made.event.id])
    await db.query(`UPDATE event_days SET date = date - 400 WHERE event_id = $1`, [made.event.id])
    const { past } = await as(c)('offerings.all', { kind: 'lessons' })
    const years = Object.fromEntries(past.map((i) => [i.title, i.startYear]))
    expect(years['Private lesson']).toBe(2025)
    expect(years['Old Clinic']).toBe(2026)
    const [first] = await db.query<{ date: string }>(`SELECT min(date)::text AS date FROM event_days WHERE event_id = $1`, [made.event.id])
    expect(years['Old Camp']).toBe(Number(first.date.slice(0, 4)))
    expect(past.every((i) => typeof i.startYear === 'number' && i.lessonType !== null)).toBe(true)
  })

  it('uses the isolated fixture instant for Current/Past lesson and event classification', async () => {
    const c = await coach()
    const { offering, sessionIds: [sessionId] } = await makeSeries(c, { kind: 'private', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null })
    await db.query(`UPDATE offerings SET start_date = '2026-12-07' WHERE id = $1`, [offering.id])
    await db.query(`UPDATE sessions SET starts_at = '2026-12-08T00:00:00Z', ends_at = '2026-12-08T01:00:00Z' WHERE id = $1`, [sessionId])
    const { event } = await as(c)('events.create', camp('Fixture Camp', 10))
    await as(c)('events.publish', { eventId: event.id })
    await db.query(`UPDATE event_days SET date = date - INTERVAL '400 days', starts_at = '2026-11-23T17:00:00Z'::timestamptz + (date - (SELECT min(date) FROM event_days WHERE event_id = $1)) * INTERVAL '1 day', ends_at = '2026-11-23T20:00:00Z'::timestamptz + (date - (SELECT min(date) FROM event_days WHERE event_id = $1)) * INTERVAL '1 day' WHERE event_id = $1`, [event.id])

    const loopback = new URL(process.env.DATABASE_URL!).host
    try {
      vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', '2026-12-01T00:25:00Z')
      vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
      vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', loopback)
      vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
      vi.stubEnv('PUSH_MODE', 'off')
      vi.stubEnv('LOG_SINK', 'off')
      const { current, past } = await as(c)('offerings.all', { kind: 'lessons' })
      expect(current.map((item) => item.id)).toEqual([offering.id])
      expect(past.map((item) => item.id)).toEqual([event.id])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('leaves a hitting row unclassified: lessonType null, startYear still set', async () => {
    const c = await coach()
    await db.query(`UPDATE providers SET offers_hitting = true, hitting_minutes = 45 WHERE id = $1`, [c.providerId])
    await makeSeries(c, { kind: 'hitting', title: 'Paid hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(3) })
    const { current } = await as(c)('offerings.all', { kind: 'hitting' })
    expect(current).toHaveLength(1)
    expect(current[0]).toMatchObject({ type: 'offering', lessonType: null, startYear: Number(daysFromToday(3).slice(0, 4)) })
  })
})
