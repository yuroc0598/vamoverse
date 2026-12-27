import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('messages.start with a private offeringId', () => {
  it('coach resolves to the existing 1:1 with the booked player', async () => {
    const alex = await makeProvider('Alex Rivera')
    await verifySafety(alex)
    const maya = await makeUser('Maya Chen')
    const { requestId } = await as(maya)('connections.request', { userId: alex.userId, note: 'Hi' })
    await as(alex)('connections.accept', { requestId })
    const created = await as(alex)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'],
      startDate: daysFromToday(16), startTime: '10:00', durationMinutes: 60, forPlayerId: maya.playerId,
    } as never) as unknown as { offering: { id: string } }
    const booking = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE offering_id = $1`, [created.offering.id])
    await as(maya)('bookings.acceptInvite', { bookingId: booking[0].id, method: 'cash' })
    const direct = await as(maya)('messages.start', { providerId: alex.providerId })
    const viaOffering = await as(alex)('messages.start', { offeringId: created.offering.id }) as unknown as { threadId: string }
    expect(viaOffering.threadId).toBe((direct as unknown as { threadId: string }).threadId)
  })

  it('private offering with no booking stays not_found', async () => {
    const alex = await makeProvider('Alex Rivera')
    await verifySafety(alex)
    const created = await as(alex)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'],
      startDate: daysFromToday(16), startTime: '10:00', durationMinutes: 60,
    } as never) as unknown as { offering: { id: string } }
    await expect(as(alex)('messages.start', { offeringId: created.offering.id })).rejects.toMatchObject({ code: 'not_found' })
  })
})
