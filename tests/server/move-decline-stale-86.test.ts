import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

// #42 Decline scope / #67 Decline and stale buttons: after the family
// declines a coach move, no stale answer prompt may remain — no todo move
// card, no chat OK/Can't-make-it buttons, further answers refused — and the
// coach is told the booking cancelled.
describe('declined move leaves no stale answer prompt', () => {
  it('declineChange clears the move card, the chat buttons, and notifies the coach', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' }) as unknown as { booking: { id: string } }
    const threadId = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId as string
    await as(coach)('sessions.move', { sessionId: sid, startTime: '20:30' })

    const cards = (await as(maya)('todo.list', {})) as unknown as { cards: { kind: string }[] }
    expect(cards.cards.some((c) => c.kind === 'move_ok')).toBe(true)
    const before = (await as(maya)('messages.read', { threadId })).messages.filter((m) => m.update).map((m) => m.update!)
    const movedBefore = before.find((u) => u.kind === 'booking_moved')!
    expect(movedBefore.action).toEqual({ label: 'OK', path: null })
    expect(movedBefore.secondAction).toEqual({ label: 'Can\u2019t make it', path: null })

    // #28 decline spec: the dialog answer states the free-cancel reason, and
    // both sides are notified — family and coach each get booking.cancelled.
    const dec = await as(maya)('bookings.declineChange', { bookingId: booking.id }) as unknown as { message: string }
    expect(dec.message).toMatch(/moved this lesson, so cancelling is free/)
    const famNotes = await db.query<{ kind: string; title: string }>(
      `SELECT kind, title FROM notifications WHERE user_id = $1 AND kind = 'booking.cancelled' ORDER BY created_at`, [maya.userId])
    expect(famNotes).toMatchObject([{ kind: 'booking.cancelled', title: 'Cancelled: Private' }])

    const afterCards = (await as(maya)('todo.list', {})) as unknown as { cards: { kind: string }[] }
    expect(afterCards.cards.some((c) => c.kind === 'move_ok')).toBe(false)
    const after = (await as(maya)('messages.read', { threadId })).messages.filter((m) => m.update).map((m) => m.update!)
    const movedAfter = after.find((u) => u.kind === 'booking_moved')!
    expect(movedAfter.action).toEqual({ label: 'View booking', path: expect.stringMatching(/^\/sessions\//) })
    expect(movedAfter.secondAction).toBeNull()
    await expect(as(maya)('bookings.moveAnswer', { bookingId: booking.id, answer: 'ok' }))
      .rejects.toMatchObject({ details: { reason: 'nothing_to_answer' } })
    await expect(as(maya)('bookings.acceptChange', { bookingId: booking.id }))
      .rejects.toMatchObject({ details: { reason: 'nothing_to_answer' } })
    const coachNotes = await db.query<{ kind: string; title: string }>(
      `SELECT kind, title FROM notifications WHERE user_id = $1 AND kind = 'booking.cancelled' ORDER BY created_at`, [coach.userId])
    expect(coachNotes.length).toBeGreaterThan(0)
    const [row] = await db.query<{ status: string; declined: Date | null }>(
      `SELECT status, move_declined_at AS declined FROM bookings WHERE id = $1`, [booking.id])
    expect(row.status).toBe('cancelled')
    expect(row.declined).not.toBeNull()
  })
})
