import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('blocked pair keeps settlement and cancellation, keeps read', () => {
  it('existing booking settles and cancels; new booking refused; thread reads', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const mk = (title: string) => makeSeries(coach, { title, kind: 'group', capacity: 4, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const a = ((await mk('Group A')).sessionIds as string[])[0]
    const b = ((await mk('Group B')).sessionIds as string[])[0]
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: a, method: 'venmo' }) as unknown as { booking: { id: string } }
    const threadId = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId as string
    await as(maya)('messages.send', { threadId, body: 'Hi coach' })
    await as(coach)('messages.block', { threadId })

    await expect(as(maya)('bookings.create', { sessionId: b, method: 'venmo' }))
      .rejects.toMatchObject({ details: { reason: 'blocked_pair' } })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    const read = await as(maya)('messages.read', { threadId }) as unknown as { messages: unknown[] }
    expect(read.messages.length).toBeGreaterThan(0)
    const cancelled = await as(maya)('bookings.cancel', { bookingId: booking.id }) as unknown as { booking: { status: string } }
    expect(cancelled.booking.status).toBe('cancelled')
  })
})
