import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import {
  postBookingCancelledUpdate, postBookingConfirmedUpdate, postBookingMovedUpdate, postInviteUpdate,
  postPaymentReceivedUpdate, postPaymentRemindUpdate, postPaymentSentUpdate, postRefundUpdate, postWaitlistUpdate,
} from '@/server/modules/bookings/booking-updates'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const wkd = (startsAt: Date, timezone: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(new Date(startsAt))
const datedAt = (startsAt: Date, timezone: string) => {
  const d = new Intl.DateTimeFormat('en-US', { timeZone: timezone, month: 'short', day: 'numeric', weekday: 'short' }).formatToParts(new Date(startsAt))
  const part = (t: string) => d.find((p) => p.type === t)?.value
  return `${part('weekday')}, ${part('month')} ${part('day')}`
}

describe('the same action twice posts one update line per kind', () => {
  it('booking_confirmed, moved, cancelled, invite, payment_sent, waitlist and refund dedupe on the stable event key', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
    const dave = await makeUser('Dave Kim')
    const noahId = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const { sessionIds: [sessionId] } = await makeSeries(coach, {
      title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'],
      priceCents: 9000, startDate: inDays(12), startTime: '17:00',
    })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noahId], method: 'venmo' })
    const threadId = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    const [sess] = await db.query<{ startsAt: Date; timezone: string }>(
      `SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId])
    const lite = { id: booked.booking.id, providerId: coach.providerId, playerId: noahId, playerName: 'Noah Kim', bookedByUserId: dave.userId }
    const session = { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private' as const, title: 'Private lesson', startsAt: sess.startsAt, timezone: sess.timezone }
    const count = async () => (await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update'`, [threadId]))[0].n
    const bodies = async (kind?: string) => (await db.query<{ audience: string; body: string; title: string }>(
      `SELECT audience, body, title FROM messages WHERE conversation_id = $1 AND kind = 'update'${kind ? ` AND update_kind = '${kind}'` : ''} ORDER BY created_at, audience`, [threadId]))

    await postBookingConfirmedUpdate(db, lite, session, 'family')
    await postBookingConfirmedUpdate(db, lite, session, 'family')
    expect(await count()).toBe(2)
    const when = `${datedAt(sess.startsAt, sess.timezone)} at 5 PM`
    expect(await bodies()).toEqual([
      { audience: 'coach', body: `Dave booked Noah’s private lesson for ${when}.`, title: 'Booking confirmed' },
      { audience: 'others', body: `You booked Noah’s private lesson with Alex for ${when}.`, title: 'Booking confirmed' },
    ])

    const from = new Date(new Date(sess.startsAt).getTime() - 3600_000)
    await postBookingMovedUpdate(db, lite, session, from)
    await postBookingMovedUpdate(db, lite, session, from)
    expect(await count()).toBe(4)
    const movedTitle = `${wkd(from, sess.timezone)} lesson moved`
    const moved = await bodies('booking_moved')
    expect(moved).toEqual([
      { audience: 'coach', body: `You moved Noah’s private lesson from 4 to 5 PM on ${datedAt(sess.startsAt, sess.timezone)}.`, title: movedTitle },
      { audience: 'others', body: `Alex moved Noah’s lesson from 4 to 5 PM ${datedAt(sess.startsAt, sess.timezone)}.`, title: movedTitle },
    ])

    await postBookingCancelledUpdate(db, lite, session)
    await postBookingCancelledUpdate(db, lite, session)
    expect(await count()).toBe(6)

    await postInviteUpdate(db, lite, { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private' as const, title: 'Private lesson', startsAt: sess.startsAt, timezone: sess.timezone })
    await postInviteUpdate(db, lite, { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private' as const, title: 'Private lesson', startsAt: sess.startsAt, timezone: sess.timezone })
    expect(await count()).toBe(8)

    await postPaymentSentUpdate(db, lite, { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private', title: 'Private lesson' }, 9000, 'venmo')
    await postPaymentSentUpdate(db, lite, { providerId: coach.providerId, providerName: 'Alex Rivera', kind: 'private', title: 'Private lesson' }, 9000, 'venmo')
    expect(await count()).toBe(10)
    expect(await bodies('payment_sent')).toEqual([
      { audience: 'coach', body: 'Dave says they sent $90 by Venmo for Noah’s private lesson.', title: 'Payment' },
      { audience: 'others', body: 'You sent $90 · waiting for Alex.', title: 'Payment' },
    ])

    await postWaitlistUpdate(db, lite, { providerId: coach.providerId, title: 'Private lesson' }, 2)
    await postWaitlistUpdate(db, lite, { providerId: coach.providerId, title: 'Private lesson' }, 2)
    expect(await count()).toBe(12)

    await postRefundUpdate(db, lite, { providerId: coach.providerId, providerName: 'Alex Rivera', startsAt: sess.startsAt, timezone: sess.timezone }, 9000, 'refund-1')
    await postRefundUpdate(db, lite, { providerId: coach.providerId, providerName: 'Alex Rivera', startsAt: sess.startsAt, timezone: sess.timezone }, 9000, 'refund-1')
    expect(await count()).toBe(14)

    await postPaymentRemindUpdate(db, lite, session, 9000, 'manual-1', 'Dave Kim')
    await postPaymentRemindUpdate(db, lite, session, 9000, 'manual-1', 'Dave Kim')
    expect(await count()).toBe(16)
  })

  it('a mark, unmark, mark-paid cycle keeps one received line: the key is the booking, not the receipt', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const noahId = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const { sessionIds: [sessionId] } = await makeSeries(coach, {
      title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['cash'],
      priceCents: 9000, startDate: inDays(12), startTime: '17:00',
    })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noahId], method: 'cash' })
    const threadId = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    const lite = { id: booked.booking.id, providerId: coach.providerId, playerId: noahId, playerName: 'Noah Kim', bookedByUserId: dave.userId }
    const session = { providerId: coach.providerId, providerName: 'Alex Rivera', title: 'Private lesson' }
    await postPaymentReceivedUpdate(db, lite, session, 9000)
    await postPaymentReceivedUpdate(db, lite, session, 9000)
    const stored = await db.query<{ audience: string; body: string }>(
      `SELECT audience, body FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = 'payment_received' ORDER BY audience`, [threadId])
    expect(stored).toEqual([{ audience: 'coach', body: 'You marked it received.' }])
  })
})
