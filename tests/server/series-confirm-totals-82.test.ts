import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('Build 82 #13: confirmAll carries totals for the Total-for-N block', () => {
  it('sums the invited series under the preferred method with unit/even', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds } = await makeSeries(coach, {
      title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['cash', 'venmo', 'card'],
      repeatWeekdays: [new Date(Date.now() + 3 * 86_400_000).getDay()], endDate: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
    })
    expect(sessionIds.length).toBeGreaterThan(2)
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    // Cash history makes the preferred method deterministic (fee-free).
    await as(maya)('bookings.create', { sessionId: sessionIds[0], method: 'cash' })
    const first = await as(coach)('bookings.invite', { sessionId: sessionIds[1], playerId: maya.playerId }) as { bookingId: string }
    await as(coach)('bookings.invite', { sessionId: sessionIds[2], playerId: maya.playerId })
    const detail = await as(maya)('bookings.get', { bookingId: first.bookingId }) as unknown as {
      confirmAll: { count: number; allLabel: string; oneLabel: string; subtotalCents: number; feeCents: number; totalCents: number; method: string | null; even: boolean; unitCents: number | null; series: { method: string; totalCents: number; feeCents: number; unitCents: number | null; even: boolean }[] } | null
    }
    expect(detail.confirmAll).toMatchObject({
      count: 2, subtotalCents: 12000, feeCents: 0, totalCents: 12000, method: 'cash', even: true, unitCents: 6000,
    })
    expect(detail.confirmAll!.allLabel).toMatch(/2/)
    // Per-method series: switching methods swaps entries, never the snapshot.
    const { processingFeeCents } = await import('@/lib/fees')
    const fee = processingFeeCents(6000)
    expect(detail.confirmAll!.series).toEqual([
      { method: 'card', totalCents: 12000 + 2 * fee, feeCents: 2 * fee, unitCents: 6000 + fee, even: true },
      { method: 'venmo', totalCents: 12000, feeCents: 0, unitCents: 6000, even: true },
      { method: 'cash', totalCents: 12000, feeCents: 0, unitCents: 6000, even: true },
    ])
  })
})
