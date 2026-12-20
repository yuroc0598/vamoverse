import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { directThread } from '@/server/modules/messaging/messages'
import { threadEvents } from '@/server/modules/messaging/thread-events'
import { postUpdate } from '@/server/modules/messaging/updates'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser } from '../helpers/factories'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Thread Coach')
  await db.query(`UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  const family = await makeUser('Thread Fan')
  const threadId = await directThread(db, coach.providerId, family.userId)
  const created = await as(coach)('offerings.create', { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000,
    methods: ['cash'], audience: 'adults', startDate: '2027-01-10', startTime: '10:00', durationMinutes: 60 } as never)
  const offeringId = (created.offering as { id: string }).id
  const [session] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [offeringId])
  const made = await as(family)('bookings.create', { sessionId: session.id, method: 'cash' }) as unknown as { booking: { id: string } }
  await db.query(`DELETE FROM messages WHERE conversation_id = $1`, [threadId])
  const target = { direct: { providerId: coach.providerId, familyUserId: family.userId } } as const
  return { coach, family, threadId, target, bookingId: made.booking.id, sessionId: session.id }
}
type W = Awaited<ReturnType<typeof world>>

const post = (w: W, kind: 'booking_confirmed' | 'booking_moved' | 'payment_sent' | 'invite' | 'payment_remind',
  transition: string, actor: 'coach' | 'family', params: Record<string, string>, subject = 'bkg_x') =>
  postUpdate(db, { kind, eventKey: `${kind}:${subject}:${transition}`, actor, target: w.target, params, subject: { type: 'booking', id: subject } })

const CONFIRM = { family: 'Thread Fan', item: 'a private lesson', coach: 'Thread Coach', when: 'Sun, Jan 10 at 10 AM' }

describe('threadEvents recap covers every kind row-for-row', () => {
  it('confirmed+moved+sent: one child per update in time order, rich confirm card kept, mover and payer buttons exact', async () => {
    const w = await world()
    await post(w, 'booking_confirmed', 't1', 'family', CONFIRM, w.bookingId)
    await post(w, 'booking_moved', 't1', 'coach',
      { item: 'a private lesson', coach: 'Thread Coach', from: '9', to: '10 AM', day: 'Sun, Jan 10', date: ' Sun, Jan 10', mine: 'your lesson' }, w.bookingId)
    await post(w, 'payment_sent', 't1', 'family',
      { family: 'Thread Fan', item: 'private lesson', amount: '$90', method: 'Cash', coach: 'Thread Coach' }, w.bookingId)
    const seen = await as(w.family)('messages.threadEvents', { threadId: w.threadId }) as unknown as {
      todayCount: number; labels: string[]; recap: { id: string; kind: string; title: string; detail: string; date: string; action: { label: string; path: string | null } | null; secondAction: { label: string; path: string | null } | null; bookingId: string | null }[] }
    expect(seen.todayCount).toBe(3)
    expect(seen.labels).toEqual(['lesson booked', 'lesson moved', 'payment sent'])
    expect(seen.labels).toHaveLength(seen.todayCount)
    expect(seen.recap).toHaveLength(3)
    expect(seen.recap.map((r) => r.kind)).toEqual(['booking_confirmed', 'booking_moved', 'payment_sent'])
    expect(seen.recap[0]).toMatchObject({
      title: 'You booked a private lesson with Thread Coach', bookingId: w.bookingId,
      action: { label: 'View booking', path: `/sessions/${w.sessionId}` }, secondAction: null,
    })
    expect(seen.recap[1]).toMatchObject({
      title: 'Lesson moved', detail: 'Thread Coach moved your lesson from 9 to 10 AM Sun, Jan 10.',
      bookingId: w.bookingId, action: { label: 'View booking', path: `/sessions/${w.sessionId}` },
    })
    expect(seen.recap[2]).toEqual(expect.objectContaining({
      title: 'Payment', detail: 'You sent $90 · waiting for Thread Coach.', bookingId: w.bookingId,
      action: { label: 'View payment', path: '/money' }, secondAction: null,
    }))
  })

  it('invite+remind only: the band expands to two cards, no confirm needed', async () => {
    const w = await world()
    await post(w, 'invite', 't1', 'coach', { family: 'Thread Fan', item: 'Junior Camp', coach: 'Thread Coach', who: 'you' })
    await post(w, 'payment_remind', 't1', 'coach',
      { family: 'Thread Fan', item: 'Junior Camp', coach: 'Thread Coach', amount: '$240' })
    const seen = await as(w.family)('messages.threadEvents', { threadId: w.threadId }) as unknown as {
      todayCount: number; labels: string[]; recap: { kind: string; title: string }[] }
    expect(seen.todayCount).toBe(2)
    expect(seen.labels).toEqual(['invite', 'payment reminder'])
    expect(seen.labels).toHaveLength(seen.todayCount)
    expect(seen.recap.map((r) => [r.kind, r.title])).toEqual([['invite', 'Invite'], ['payment_remind', 'Payment']])
  })

  it('a single update still yields its one card, and rows outside the business day yield none', async () => {
    const w = await world()
    await post(w, 'payment_remind', 't1', 'coach',
      { family: 'Thread Fan', item: 'Junior Camp', coach: 'Thread Coach', amount: '$240' })
    const one = await as(w.family)('messages.threadEvents', { threadId: w.threadId }) as unknown as { todayCount: number; recap: unknown[] }
    expect(one.todayCount).toBe(1)
    expect(one.recap).toHaveLength(1)
    await db.query(`UPDATE messages SET created_at = now() - interval '3 days' WHERE kind = 'update'`)
    const none = await as(w.family)('messages.threadEvents', { threadId: w.threadId }) as unknown as { todayCount: number; labels: string[]; recap: unknown[] }
    expect(none).toEqual({ todayCount: 0, labels: [], recap: [] })
  })
})
