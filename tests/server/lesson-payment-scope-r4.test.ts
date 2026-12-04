import { beforeEach, describe, expect, it } from 'vitest'
import { processingFeeCents } from '@/lib/fees'
import { db } from '@/server/db'
import { expireHolds } from '@/server/modules/bookings/engine'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function family() {
  const coach = await makeProvider('Alex', { hitting: true })
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const payer = await makeUser('Dave')
  const birthDate = `${new Date().getUTCFullYear() - 10}-03-01`
  const addKid = (displayName: string) => as(payer)('family.addJunior', { displayName, birthDate, guardianConsent: true, level: { tier: 'green_ball' } })
  const noah = await addKid('Noah')
  const leo = await addKid('Leo')
  const session = async (kind: 'private' | 'hitting' | 'group', startTime: string) => (await makeSeries(coach, {
    kind, startTime, audience: 'juniors', capacity: kind === 'private' ? 1 : 4, priceCents: 4000, methods: ['card', 'venmo'], cardTiming: 'at_booking', startDate: inDays(4),
  })).sessionIds[0]
  return { coach, payer, noah, leo, session }
}

describe('separate booking payments', () => {
  it('takes one payment per hitter, keeps a shared group payment, and does not combine siblings into a private slot', async () => {
    const { payer, noah, leo, session } = await family()
    const playerIds = [noah.id, leo.id]
    const hitting = await session('hitting', '10:00')
    const group = await session('group', '13:00')
    const slot = await session('private', '16:00')
    const quote = await as(payer)('orders.quote', { sessionId: hitting, playerIds, method: 'card' })
    expect(quote.totalCents).toBe(2 * (4000 + processingFeeCents(4000)))
    const result = await as(payer)('bookings.create', { sessionId: hitting, playerIds, method: 'card', requestId: 'hitting-siblings' })
    expect(result.order).toBeNull()
    expect(result.checkoutBookingIds).toEqual(result.bookings.map((b) => b.id))
    expect(result.bookings.map((b) => b.orderId)).toEqual([null, null])
    await payCheckout(result.checkoutUrl)
    expect((await as(payer)('bookings.get', { bookingId: result.bookings[1].id })).booking.status).toBe('held')
    await payCheckout((await as(payer)('bookings.checkout', { bookingId: result.bookings[1].id })).checkoutUrl)
    const paymentRows = await db.query(`SELECT booking_id, order_id, status, amount_cents FROM payments WHERE booking_id = ANY($1::text[]) ORDER BY booking_id`, [result.checkoutBookingIds])
    expect(paymentRows).toEqual(result.checkoutBookingIds.sort().map((id) => ({ booking_id: id, order_id: null, status: 'succeeded', amount_cents: 4000 })))
    const shared = await as(payer)('bookings.create', { sessionId: group, playerIds, method: 'card', requestId: 'group-siblings' })
    expect(shared.order).not.toBeNull()
    expect(shared.bookings.map((b) => b.orderId)).toEqual([shared.order!.id, shared.order!.id])
    await expect(as(payer)('bookings.create', { sessionId: slot, playerIds, method: 'card' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'not_enough_spots' } })
  })

  it('leaves each sibling’s outside payment pending until the coach confirms that lesson', async () => {
    const { coach, payer, noah, leo, session } = await family()
    const first = await as(payer)('bookings.create', { sessionId: await session('private', '10:00'), playerIds: [noah.id], method: 'venmo' })
    const second = await as(payer)('bookings.create', { sessionId: await session('private', '12:00'), playerIds: [leo.id], method: 'venmo' })
    await as(payer)('bookings.markSent', { bookingId: first.booking.id, method: 'venmo' })
    await db.query(`UPDATE bookings SET sent_at = now() - interval '30 days' WHERE id = $1`, [first.booking.id])
    await expireHolds(db)
    expect((await as(payer)('bookings.get', { bookingId: first.booking.id })).orderStatus).toMatchObject({ scope: 'booking', state: 'sent' })
    expect((await as(payer)('bookings.get', { bookingId: second.booking.id })).orderStatus).toMatchObject({ scope: 'booking', state: 'due' })
    await as(coach)('bookings.markPaid', { bookingId: first.booking.id, method: 'venmo' })
    expect((await as(payer)('bookings.get', { bookingId: first.booking.id })).booking.paymentStatus).toBe('paid_external')
    expect((await as(payer)('bookings.get', { bookingId: second.booking.id })).booking.paymentStatus).toBe('due')
  })
})
