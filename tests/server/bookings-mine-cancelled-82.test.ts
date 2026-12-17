import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import { playHubRow } from '@/lib/sessions-hub'
import { businessNow } from '@/server/business-clock'

beforeEach(resetDb)

describe('Build 82 D#12: cancelled bookings surface status in mine past', () => {
  it('a cancelled booking lands in past with status intact and maps to a cancelled row', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', capacity: 1, kind: 'private' })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: sid })
    await as(maya)('bookings.cancel', { bookingId: booking.id })
    const past = await as(maya)('bookings.mine', { scope: 'past' })
    const row = past.find((b) => b.id === booking.id)!
    expect(row.status).toBe('cancelled')
    expect((await as(maya)('bookings.mine', { scope: 'upcoming' })).map((b) => b.id)).not.toContain(booking.id)
    const hub = playHubRow(row as unknown as Parameters<typeof playHubRow>[0], businessNow().getTime())
    expect(hub).toMatchObject({ cancelled: true, bookingId: booking.id })
    expect(hub.kindLabel).toMatch(/Cancelled/)
  })
})
