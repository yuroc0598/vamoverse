import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
beforeEach(resetDb)
describe('dbg', () => {
  it.each([['2026-12-11'], ['2026-12-12']])('list %s shows the booking', async (D) => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: D })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    const list = await as(maya)('calendar.list', { from: '2026-12-07', to: '2026-12-13', timezone: 'America/Los_Angeles' }) as unknown as { items: { id: string; date: string }[] }
    console.log(D + ' booking=' + booking.id + ' items=' + JSON.stringify(list.items.map((i) => [i.id, i.date])))
    expect(list.items.length).toBeGreaterThan(0)
  })
})
