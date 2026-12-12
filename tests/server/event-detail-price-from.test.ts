import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { daysFromToday } from '@/lib/time'
import { makeProvider, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Contract parity (E3 shows $0): the event detail carries top-level
// priceFromCents — the min option price via priceFrom(), same as the card.

beforeEach(resetDb)

describe('event detail priceFromCents', () => {
  it('is the min option price', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const created = await as(coach)('events.create', {
      kind: 'camp', title: 'Price Camp', audience: 'juniors', methods: ['venmo'], capacity: 20,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [
        { label: 'All 3 days', priceCents: 24000 },
        { label: 'Single day', priceCents: 8500 },
      ],
    } as never)
    await as(coach)('events.publish', { eventId: (created.event as { id: string }).id })
    const detail = await as(coach)('events.get', { eventId: (created.event as { id: string }).id })
    expect(detail.priceFromCents).toBe(8500)
  })
})
