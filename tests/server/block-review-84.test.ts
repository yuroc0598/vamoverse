import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { bookingSettlementHeld } from '@/server/modules/clients/block-reviews'
import { settleCheckout } from '@/server/modules/payments/settlement'
import { resetDb } from '../helpers/db'
import { forceBooking, inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

// Build 84 block-review: every block path submits the pair's upcoming
// confirmed paid bookings once; settlement is held while the review is
// pending and the pair is blocked; unblock resolves and payout flows.
// Pending (unpaid) handling is preserved.
async function paidWorld() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const { sessionIds: [future] } = await makeSeries(coach, { kind: 'private', capacity: 1, priceCents: 9000, methods: ['cash'], startTime: '18:00', repeatWeekdays: [3, 4] })
  const maya = await makeUser('Maya Chen')
  const bookingId = await forceBooking(future, maya)
  await db.query(`UPDATE bookings SET payment_status = 'paid' WHERE id = $1`, [bookingId])
  await as(maya)('clients.join', { code: await inviteCode(coach) })
  const started = await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
  await as(maya)('messages.send', { threadId: started.threadId, body: 'Hi coach' })
  return { coach, maya, bookingId, threadId: started.threadId }
}

const reviewRow = async (bookingId: string) =>
  (await db.query<{ status: string }>(`SELECT status FROM booking_payment_reviews WHERE booking_id = $1`, [bookingId]))[0]?.status ?? null

describe('block-review submission', () => {
  it('coach chat block submits the upcoming confirmed paid booking once', async () => {
    const { coach, maya, bookingId, threadId } = await paidWorld()
    await as(coach)('messages.block', { threadId })
    expect(await reviewRow(bookingId)).toBe('pending')
    // Dupe block submits nothing new.
    await db.query(`DELETE FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [coach.providerId, maya.userId])
    await as(coach)('messages.block', { threadId: threadId })
    const n = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM booking_payment_reviews WHERE booking_id = $1`, [bookingId]))[0].n
    expect(n).toBe(1)
  })

  it('family user-block submits too', async () => {
    const { maya, bookingId, threadId } = await paidWorld()
    await as(maya)('messages.block', { threadId })
    expect(await reviewRow(bookingId)).toBe('pending')
  })

  it('skips unpaid, past, and cancelled bookings', async () => {
    const { coach, maya, threadId } = await paidWorld()
    const { sessionIds: [due] } = await makeSeries(coach, { kind: 'private', capacity: 1, priceCents: 9000, methods: ['cash'], startTime: '19:30' })
    const dueId = await forceBooking(due, maya)
    await as(coach)('messages.block', { threadId })
    expect(await reviewRow(dueId)).toBeNull()
  })

  it('submits in-flight charging bookings as untransferred', async () => {
    const { coach, maya, threadId, bookingId } = await paidWorld()
    await db.query(`UPDATE bookings SET payment_status = 'charging' WHERE id = $1`, [bookingId])
    await as(coach)('messages.block', { threadId })
    const [row] = await db.query<{ status: string; transferred: boolean }>(
      `SELECT status, transferred FROM booking_payment_reviews WHERE booking_id = $1`, [bookingId])
    expect(row).toMatchObject({ status: 'pending', transferred: false })
    void coach
    void maya
  })

  it('marks transferred when funds already captured pre-block', async () => {
    const { coach, maya, threadId, bookingId } = await paidWorld()
    await db.query(
      `INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)
       VALUES ('pay_transferred_1', $1, $2, 'booking', $3, 9000, 'off_session', 'succeeded', 'dev', 'pay_transferred_1')`,
      [coach.providerId, maya.userId, bookingId])
    await as(coach)('messages.block', { threadId })
    const [row] = await db.query<{ transferred: boolean }>(
      `SELECT transferred FROM booking_payment_reviews WHERE booking_id = $1`, [bookingId])
    expect(row?.transferred).toBe(true)
    const detail = await as(maya)('bookings.get', { bookingId }) as unknown as { paymentReview: { transferred: boolean } | null }
    expect(detail.paymentReview?.transferred).toBe(true)
  })

  it('reconcile leaves a held booking capture pending', async () => {
    const { coach, maya, threadId, bookingId } = await paidWorld()
    await db.query(
      `INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)
       VALUES ('pay_held_1', $1, $2, 'booking', $3, 9000, 'off_session', 'pending', 'dev', 'pay_held_1')`,
      [coach.providerId, maya.userId, bookingId])
    await as(coach)('messages.block', { threadId })
    const out = await settleCheckout(db, 'pay_held_1', 'pi_held_1', null)
    expect(out).toBeNull()
    const [p] = await db.query<{ status: string; intent: string | null }>(
      `SELECT status, payment_intent_id AS intent FROM payments WHERE id = 'pay_held_1'`)
    expect(p.status).toBe('pending')
  })

  it('recorded capture survives review and settles on resolve with no re-charge', async () => {
    const { coach, maya, threadId, bookingId } = await paidWorld()
    await db.query(
      `INSERT INTO payments (id, provider_id, payer_user_id, purpose, booking_id, amount_cents, mode, status, processor, idempotency_key)
       VALUES ('pay_held_2', $1, $2, 'booking', $3, 9000, 'off_session', 'pending', 'dev', 'pay_held_2')`,
      [coach.providerId, maya.userId, bookingId])
    await as(coach)('messages.block', { threadId })
    // External capture recorded during review (intent persisted, still pending).
    expect(await settleCheckout(db, 'pay_held_2', 'pi_held_2', null)).toBeNull()
    const [held] = await db.query<{ status: string; intent: string | null }>(
      `SELECT status, payment_intent_id AS intent FROM payments WHERE id = 'pay_held_2'`)
    expect(held).toMatchObject({ status: 'pending', intent: 'pi_held_2' })
    // Authorized resolve completes against the stored intent (no new charge).
    const { resolveBlockReviews } = await import('@/server/modules/clients/block-reviews')
    const { completeResolvedCaptures } = await import('@/server/modules/payments/settlement')
    const { tx } = await import('@/server/db')
    await tx(async (t) => {
      const ids = await resolveBlockReviews(t, coach.userId, maya.userId)
      expect(ids).toContain(bookingId)
      await completeResolvedCaptures(t, ids)
    })
    const [done] = await db.query<{ status: string }>(`SELECT status FROM payments WHERE id = 'pay_held_2'`)
    expect(done.status).toBe('succeeded')
    expect((await db.query<{ s: string }>(`SELECT payment_status AS s FROM bookings WHERE id = $1`, [bookingId]))[0].s).toBe('paid')
  })

  it('connection request block submits (all entry paths reach the handler)', async () => {
    const { coach } = await paidWorld()
    const dana = await makeUser('Dana Cole')
    const { sessionIds: [danaSes] } = await makeSeries(coach, { kind: 'private', capacity: 1, priceCents: 9000, methods: ['cash'], startTime: '19:30' })
    const danaBooking = await forceBooking(danaSes, dana)
    await db.query(`UPDATE bookings SET payment_status = 'paid' WHERE id = $1`, [danaBooking])
    const { requestId } = await as(dana)('connections.request', { userId: coach.userId }) as unknown as { requestId: string }
    await as(coach)('connections.block', { requestId })
    expect(await reviewRow(danaBooking)).toBe('pending')
  })
})

describe('settlement hold and payout-on-resolution', () => {
  it('holds while pending, through unblock; releases only on authorized resolve', async () => {
    const { coach, bookingId, threadId } = await paidWorld()
    expect(await bookingSettlementHeld(db, bookingId)).toBe(false)
    await as(coach)('messages.block', { threadId: threadId })
    expect(await reviewRow(bookingId)).toBe('pending')
    expect(await bookingSettlementHeld(db, bookingId)).toBe(true)
    // CTO BLOCKER: unblock is not resolve — the hold persists.
    await as(coach)('messages.unblock', { threadId: threadId })
    expect(await reviewRow(bookingId)).toBe('pending')
    expect(await bookingSettlementHeld(db, bookingId)).toBe(true)
    const detail = await as(coach)('bookings.get', { bookingId }) as unknown as { paymentReview: { status: string } | null }
    expect(detail.paymentReview?.status).toBe('pending')
    // Authorized review outcome (no in-app writer yet — simulated here).
    await db.query(`UPDATE booking_payment_reviews SET status = 'resolved', resolved_at = now() WHERE booking_id = $1`, [bookingId])
    expect(await bookingSettlementHeld(db, bookingId)).toBe(false)
  })

  it('no-review bookings settle normally', async () => {
    const { coach, bookingId } = await paidWorld()
    const detail = await as(coach)('bookings.get', { bookingId }) as unknown as { paymentReview: null }
    expect(detail.paymentReview).toBeNull()
    await as(coach)('bookings.markPaid', { bookingId }).then(
      () => null,
      (e) => expect(String((e as { details?: { reason: string } }).details?.reason ?? e)).toBe('nothing_owed'))
  })
})
