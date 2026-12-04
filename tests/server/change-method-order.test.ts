import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { getProcessor } from '@/server/modules/payments/processor'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => vi.restoreAllMocks())

const y = new Date().getUTCFullYear()

async function declinedOrder() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${y - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${y - 12}-05-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  await as(dave)('clients.join', { code: await inviteCode(coach), playerId: mia })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['venmo', 'card'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(5) })
  const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-change-order' })
  await payCheckout(booked.checkoutUrl)
  await db.query(`UPDATE bookings SET payment_status = 'failed' WHERE order_id = $1`, [booked.order!.id])
  const retry = await as(dave)('orders.payByCard', { orderId: booked.order!.id })
  const [a, b] = booked.bookings
  return { dave, orderId: booked.order!.id, a, b, retryUrl: retry.checkoutUrl }
}

const pending = (orderId: string) => db.query<{ bookingId: string; status: string; lead: string | null; page: string | null }>(
  `SELECT booking_id AS "bookingId", status, checkout_lead_id AS lead, checkout_session_id AS page FROM payments WHERE order_id = $1 AND mode = 'checkout' AND purpose <> 'card_setup' ORDER BY created_at, id`, [orderId])
const statusOf = (id: string) => db.query<{ m: string; s: string; st: string }>(`SELECT pay_method AS m, payment_status AS s, status AS st FROM bookings WHERE id = $1`, [id]).then((r) => r[0])

describe('changing one booking’s way to pay when it shares a combined card checkout', () => {
  it('closes the whole combined card page, changes only this booking, and leaves the order-mate owing; a new order checkout can then be opened', async () => {
    const { dave, orderId, a, b } = await declinedOrder()
    const open = (await pending(orderId)).filter((p) => p.status === 'pending')
    expect(open).toHaveLength(2)
    expect(new Set(open.map((p) => p.lead)).size).toBe(1)
    const pages = [...new Set(open.map((p) => p.page).filter((p): p is string => Boolean(p)))]
    expect(pages).toHaveLength(1)
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')

    await as(dave)('bookings.changeMethod', { bookingId: b.id, method: 'venmo' })

    expect(expire).toHaveBeenCalledTimes(1)
    expect(expire).toHaveBeenCalledWith(pages[0])
    expect(await statusOf(b.id)).toEqual({ m: 'venmo', s: 'due', st: 'confirmed' })
    expect(await statusOf(a.id)).toEqual({ m: 'card', s: 'failed', st: 'confirmed' })
    expect((await pending(orderId)).filter((p) => p.status === 'pending')).toEqual([])
    const item = (await as(dave)('payments.toPay', {}))!.items.find((i) => i.orderId === orderId)!
    expect(item.amountCents).toBeGreaterThan(0)
    const again = await as(dave)('orders.payByCard', { orderId })
    expect(again.checkoutUrl).toBeTruthy()
    expect((await pending(orderId)).filter((p) => p.status === 'pending' && p.bookingId === a.id)).toHaveLength(1)
  })

  it('changing the mate’s way too leaves nothing open and nothing double-booked', async () => {
    const { dave, orderId, a, b } = await declinedOrder()
    await as(dave)('bookings.changeMethod', { bookingId: b.id, method: 'venmo' })
    await as(dave)('bookings.changeMethod', { bookingId: a.id, method: 'venmo' })
    expect(await statusOf(a.id)).toMatchObject({ m: 'venmo', s: 'due' })
    expect(await statusOf(b.id)).toMatchObject({ m: 'venmo', s: 'due' })
    expect((await pending(orderId)).filter((p) => p.status === 'pending')).toEqual([])
  })
})

describe('the processor fails to expire the page after the change has committed', () => {
  it('keeps the change committed and the local checkout cancelled, and does not undo or error the answer', async () => {
    const { dave, orderId, a, b } = await declinedOrder()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout').mockRejectedValue(new Error('processor down'))
    const done = await as(dave)('bookings.changeMethod', { bookingId: b.id, method: 'venmo' })
    expect(done.booking).toMatchObject({ payMethod: 'venmo', paymentStatus: 'due' })
    expect(expire).toHaveBeenCalledTimes(1)
    expect(await statusOf(b.id)).toEqual({ m: 'venmo', s: 'due', st: 'confirmed' })
    expect(await statusOf(a.id)).toMatchObject({ m: 'card', s: 'failed' })
    const rows = await pending(orderId)
    expect(rows.filter((p) => p.status === 'pending')).toEqual([])
    expect(rows.filter((p) => p.status === 'canceled').length).toBeGreaterThanOrEqual(2)
  })
})
