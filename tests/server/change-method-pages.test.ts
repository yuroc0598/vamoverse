import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { getProcessor } from '@/server/modules/payments/processor'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function owedByCard(methods = ['venmo', 'card']) {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods, cardTiming: 'at_booking' })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
  await db.query(`UPDATE bookings SET pay_method = 'card', card_timing = 'after_session', payment_status = 'failed' WHERE id = $1`, [booking.id])
  const { checkoutUrl } = await as(maya)('bookings.payBalance', { bookingId: booking.id })
  const [page] = await db.query<{ id: string; sessionId: string }>(`SELECT id, checkout_session_id AS "sessionId" FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'`, [booking.id])
  return { coach, maya, bookingId: booking.id, checkoutUrl, page }
}

const states = (bookingId: string) => db.query<{ status: string }>(`SELECT status FROM payments WHERE booking_id = $1 ORDER BY created_at`, [bookingId]).then((r) => r.map((p) => p.status))

describe('changing how to pay closes the open card page, atomically', () => {
  it('cancels the pending payment and expires the card page it had opened, once, after the change commits', async () => {
    const { maya, bookingId, page } = await owedByCard()
    expect(page.sessionId).toBeTruthy()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    const done = await as(maya)('bookings.changeMethod', { bookingId, method: 'venmo' })
    expect(done.booking).toMatchObject({ payMethod: 'venmo', paymentStatus: 'due' })
    expect(expire).toHaveBeenCalledTimes(1)
    expect(expire).toHaveBeenCalledWith(page.sessionId)
    expect(await states(bookingId)).toEqual(['canceled'])
    expect(await db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'`, [bookingId])).toEqual([])
    expire.mockRestore()
  })

  it('a refused change leaves the card page and its pending payment alone', async () => {
    const { maya, bookingId } = await owedByCard(['venmo', 'card'])
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    await expect(as(maya)('bookings.changeMethod', { bookingId, method: 'zelle' })).rejects.toMatchObject({ details: { reason: 'method_not_offered' } })
    expect(expire).not.toHaveBeenCalled()
    expect(await states(bookingId)).toEqual(['pending'])
    expect((await db.query<{ m: string }>(`SELECT pay_method AS m FROM bookings WHERE id = $1`, [bookingId]))[0].m).toBe('card')
    expire.mockRestore()
  })

  it('a card page opened from another device just before the change is closed by the change itself', async () => {
    const { maya, bookingId } = await owedByCard()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    await as(maya)('bookings.payBalance', { bookingId })
    const pages = await db.query<{ sessionId: string }>(`SELECT checkout_session_id AS "sessionId" FROM payments WHERE booking_id = $1 AND status = 'pending' AND checkout_session_id IS NOT NULL`, [bookingId])
    expect(pages.length).toBeGreaterThan(0)
    await as(maya)('bookings.changeMethod', { bookingId, method: 'venmo' })
    for (const p of pages) expect(expire).toHaveBeenCalledWith(p.sessionId)
    expect(await db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending'`, [bookingId])).toEqual([])
    expire.mockRestore()
  })

  it('if the processor fails to expire the page after the change committed, the change and the local cancel stay and the answer is unchanged', async () => {
    const { maya, bookingId } = await owedByCard()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout').mockRejectedValue(new Error('processor down'))
    const done = await as(maya)('bookings.changeMethod', { bookingId, method: 'venmo' })
    expect(done.booking).toMatchObject({ payMethod: 'venmo', paymentStatus: 'due' })
    expect(expire).toHaveBeenCalledTimes(1)
    expect(await states(bookingId)).toEqual(['canceled'])
    expect((await db.query<{ m: string }>(`SELECT pay_method AS m FROM bookings WHERE id = $1`, [bookingId]))[0].m).toBe('venmo')
    expire.mockRestore()
  })
})
