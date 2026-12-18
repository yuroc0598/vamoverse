import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { daysFromToday } from '@/lib/time'

beforeEach(resetDb)

type Row = {
  id: string; offeringId: string | null; eventId: string | null; title: string; kind: string; status: string;
  totalCents: number; counterpart: string | null; bookingAmountCents: number | null; unsettled: boolean;
}

async function camp(coach: { providerId: string }, opts: { start: string; end: string; price?: number; method?: string }) {
  const detail = await as(coach as never)('events.create', {
    title: 'Boot Camp', audience: 'adults', methods: [opts.method ?? 'venmo'], capacity: 8,
    schedule: { startDate: opts.start, endDate: opts.end, startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Full', priceCents: opts.price ?? 15000 }],
  } as never) as unknown as { event: { id: string } }
  await as(coach as never)('events.publish', { eventId: detail.event.id })
  const optionId = ((await as(coach as never)('events.get', { eventId: detail.event.id })) as unknown as { options: { id: string }[] }).options[0].id
  return { eventId: detail.event.id, optionId }
}

describe('D-web: sessions.offered dashed signal + camp rows', () => {
  it('marks rows unsettled while anyone owes (group session grain, 1:1 booking grain)', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [gid] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, audience: 'all', methods: ['venmo'], priceCents: 6000, startTime: '18:00' })
    const { sessionIds: [pid] } = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000, startTime: '10:00' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.setLevel', { playsTennis: true, level: { utrSingles: 4.5 } })
    await as(maya)('bookings.create', { sessionId: gid, method: 'venmo' })
    await as(maya)('bookings.create', { sessionId: pid, method: 'venmo' })
    const up = await as(coach)('sessions.offered', { scope: 'upcoming' }) as unknown as Row[]
    expect(up.find((r) => r.id === gid)!).toMatchObject({ unsettled: true })
    expect(up.find((r) => r.id === pid)!).toMatchObject({ unsettled: true, counterpart: 'Maya Chen' })
    // A free session settles trivially.
    const { sessionIds: [fid] } = await makeSeries(coach, { title: 'Freehit', capacity: 4, audience: 'all', startTime: '12:00' })
    const up2 = await as(coach)('sessions.offered', { scope: 'upcoming' }) as unknown as Row[]
    expect(up2.find((r) => r.id === fid)!).toMatchObject({ unsettled: false, totalCents: 0 })
  })

  it('serves past camp rows per event with totals and dashed state, drafts excluded', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const past = await camp(coach, { start: daysFromToday(14), end: daysFromToday(16), price: 15000 })
    const draft = await as(coach)('events.create', {
      title: 'Draft Camp', audience: 'adults', methods: ['venmo'], capacity: 8,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Full', priceCents: 15000 }],
    } as never) as unknown as { event: { id: string } }
    const maya = await makeUser('Maya Chen')
    await as(maya)('events.register', { eventId: past.eventId, optionId: past.optionId, playerId: maya.playerId, photoConsent: true, method: 'venmo' } as never)
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '24 days', ends_at = ends_at - interval '24 days' WHERE event_id = $1`, [past.eventId])
    const rows = await as(coach)('sessions.offered', { scope: 'past' }) as unknown as Row[]
    const row = rows.find((r) => r.eventId === past.eventId)!
    expect(row).toMatchObject({ kind: 'camp', status: 'published', totalCents: 15000, unsettled: true, counterpart: null, bookingAmountCents: null, offeringId: null })
    expect(rows.some((r) => r.eventId === draft.event.id)).toBe(false)
  })

  it('badges cancelled camps without hiding them', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const c = await camp(coach, { start: daysFromToday(14), end: daysFromToday(16), price: 5000, method: 'venmo' })
    await as(coach)('events.cancel', { eventId: c.eventId })
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '24 days', ends_at = ends_at - interval '24 days' WHERE event_id = $1`, [c.eventId])
    const rows = await as(coach)('sessions.offered', { scope: 'past' }) as unknown as Row[]
    expect(rows.find((r) => r.eventId === c.eventId)!).toMatchObject({ kind: 'camp', status: 'cancelled' })
  })
})
