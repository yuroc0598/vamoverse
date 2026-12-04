import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeSeries, payCheckout } from '../helpers/factories'
import { campOrder, family, lessonOrder, world } from '../helpers/pay-orders'
import { as } from '../helpers/run'

beforeEach(resetDb)


const claimPending = { code: 'conflict', details: { reason: 'claim_pending' } }

describe('an open claim blocks a new card page for the whole lesson order', () => {
  it('a claim on one kid (legacy partial claim) refuses the order page and both kids’ own pages, and writes nothing', async () => {
    const { dave, orderId, ids } = await lessonOrder()
    await as(dave)('bookings.markSent', { bookingId: ids[0], method: 'venmo' })
    const before = await world()
    await expect(as(dave)('orders.payByCard', { orderId })).rejects.toMatchObject(claimPending)
    await expect(as(dave)('bookings.payBalance', { bookingId: ids[0] })).rejects.toMatchObject(claimPending)
    await expect(as(dave)('bookings.payBalance', { bookingId: ids[1] })).rejects.toMatchObject(claimPending)
    expect(await world()).toBe(before)
  })

  it('a claim for the whole order refuses every card page, and writes nothing', async () => {
    const { dave, orderId, ids } = await lessonOrder()
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    const before = await world()
    await expect(as(dave)('orders.payByCard', { orderId })).rejects.toMatchObject(claimPending)
    await expect(as(dave)('bookings.payBalance', { bookingId: ids[1] })).rejects.toMatchObject(claimPending)
    expect(await world()).toBe(before)
  })

  it('with no claim the order page still opens as before: one checkout for the full outstanding total', async () => {
    const { dave, orderId, ids } = await lessonOrder()
    const page = await as(dave)('orders.payByCard', { orderId })
    expect(page.checkoutUrl).toContain('checkout')
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM payments WHERE order_id = $1 AND status = 'pending'`, [orderId]))[0].n).toBe(ids.length)
    const again = await as(dave)('orders.payByCard', { orderId })
    expect(again.checkoutUrl).toContain('checkout')
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM payments WHERE order_id = $1 AND status = 'pending'`, [orderId]))[0].n).toBe(ids.length)
  })

  it('a standalone booking is unchanged: its own claim still blocks, no claim still opens a page', async () => {
    const f = await family()
    const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Private', audience: 'all', capacity: 1, kind: 'private', methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(5) })
    const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia], method: 'venmo' })
    expect(booked.booking.orderId).toBeNull()
    const page = await as(f.dave)('bookings.payBalance', { bookingId: booked.booking.id })
    expect(page.checkoutUrl).toContain('checkout')
    await db.query(`UPDATE payments SET status = 'canceled' WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'`, [booked.booking.id])
    await as(f.dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    const before = await world()
    await expect(as(f.dave)('bookings.payBalance', { bookingId: booked.booking.id })).rejects.toMatchObject(claimPending)
    expect(await world()).toBe(before)
  })
})

describe('an open claim blocks a new card page for the whole camp order (3 days, two kids)', () => {
  it('a claim on one kid refuses the order page and each kid’s own page, and writes nothing', async () => {
    const { dave, orderId, ids } = await campOrder()
    await as(dave)('events.markSent', { registrationId: ids[0], method: 'venmo' })
    const before = await world()
    await expect(as(dave)('orders.payByCard', { orderId })).rejects.toMatchObject(claimPending)
    await expect(as(dave)('events.payBalance', { registrationId: ids[0] })).rejects.toMatchObject(claimPending)
    await expect(as(dave)('events.payBalance', { registrationId: ids[1] })).rejects.toMatchObject(claimPending)
    expect(await world()).toBe(before)
  })

  it('without a claim one checkout covers both kids', async () => {
    const open = await campOrder()
    const page = await as(open.dave)('orders.payByCard', { orderId: open.orderId })
    expect(page.checkoutUrl).toContain('checkout')
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM payments WHERE order_id = $1 AND status = 'pending'`, [open.orderId]))[0].n).toBe(2)
  })

  it('after a whole-order claim no card page opens', async () => {
    const { dave, orderId, ids } = await campOrder()
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    const before = await world()
    await expect(as(dave)('orders.payByCard', { orderId })).rejects.toMatchObject(claimPending)
    await expect(as(dave)('events.payBalance', { registrationId: ids[1] })).rejects.toMatchObject(claimPending)
    expect(await world()).toBe(before)
  })
})

describe('a card payment that already settled refuses the existing method switch before any write', () => {
  it('lesson order paid by card: changing one kid’s method and claiming are both refused with nothing written', async () => {
    const { dave, orderId, ids } = await lessonOrder('card')
    await payCheckout((await as(dave)('bookings.checkout', { bookingId: ids[0] })).checkoutUrl)
    expect((await db.query<{ p: string }>(`SELECT payment_status AS p FROM bookings WHERE order_id = $1`, [orderId])).map((r) => r.p)).toEqual(['paid', 'paid'])
    const before = await world()
    await expect(as(dave)('bookings.changeMethod', { bookingId: ids[0], method: 'venmo' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'nothing_owed' } })
    await expect(as(dave)('orders.markSent', { orderId, method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    await expect(as(dave)('orders.payByCard', { orderId })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    expect(await world()).toBe(before)
  })

  it('a camp order paid by card refuses a second card page and a claim, writing nothing', async () => {
    const f = await campOrder()
    const page = await as(f.dave)('orders.payByCard', { orderId: f.orderId })
    await payCheckout(page.checkoutUrl)
    expect((await db.query<{ p: string }>(`SELECT payment_status AS p FROM event_registrations WHERE order_id = $1`, [f.orderId])).map((r) => r.p)).toEqual(['paid', 'paid'])
    const before = await world()
    await expect(as(f.dave)('orders.payByCard', { orderId: f.orderId })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    await expect(as(f.dave)('orders.markSent', { orderId: f.orderId, method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    expect(await world()).toBe(before)
  })
})

describe('existing recovery paths are untouched', () => {
  it('a pay-later order keeps its per-kid card page even when a sibling shows a claim', async () => {
    const { dave, orderId, ids } = await lessonOrder()
    await db.query(`UPDATE bookings SET pay_method = 'card', card_timing = 'after_session' WHERE order_id = $1`, [orderId])
    await db.query(`UPDATE bookings SET payment_status = 'failed' WHERE id = $1`, [ids[0]])
    await db.query(`UPDATE bookings SET sent_method = 'venmo', sent_at = now(), sent_cents = 4000 WHERE id = $1`, [ids[1]])
    const page = await as(dave)('bookings.payBalance', { bookingId: ids[0] })
    expect(page.checkoutUrl).toContain('checkout')
    expect((await db.query<{ b: string | null }>(`SELECT booking_id AS b FROM payments WHERE status = 'pending' AND mode = 'checkout'`)).map((r) => r.b)).toEqual([ids[0]])
  })

  it('a booking paid with a package credit stays out of card pages, and an unrelated cash booking keeps its own page', async () => {
    const f = await family()
    const pkg = await as(f.coach)('packages.save', { name: '1 private', credits: 1, priceCents: 9000, durationMinutes: 60, kinds: ['private'] })
    await payCheckout((await as(f.dave)('packages.buy', { packageId: pkg.id })).checkoutUrl)
    const slot = (startTime: string) => makeSeries(f.coach, { title: 'Private', audience: 'all', capacity: 1, kind: 'private', methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 9000, acceptsCredits: true, startDate: daysFromToday(5), startTime })
    const credit = await as(f.dave)('bookings.create', { sessionId: (await slot('09:00')).sessionIds[0], playerIds: [f.dave.playerId!], useCredit: true })
    expect(credit.booking).toMatchObject({ status: 'confirmed', paymentStatus: 'credit' })
    const cash = await as(f.dave)('bookings.create', { sessionId: (await slot('11:00')).sessionIds[0], playerIds: [f.dave.playerId!], method: 'venmo' })
    const before = await world()
    await expect(as(f.dave)('bookings.payBalance', { bookingId: credit.booking.id })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    expect(await world()).toBe(before)
    expect((await as(f.dave)('bookings.payBalance', { bookingId: cash.booking.id })).checkoutUrl).toContain('checkout')
  })
})

describe('explicit orderings of a claim and a card page (single connection: logic coverage only, not proof of row-lock concurrency)', () => {
  it('claim first: every new card page for the order is refused and nothing is written', async () => {
    const { dave, orderId, ids } = await lessonOrder()
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    const before = await world()
    await expect(as(dave)('orders.payByCard', { orderId })).rejects.toMatchObject(claimPending)
    await expect(as(dave)('bookings.payBalance', { bookingId: ids[0] })).rejects.toMatchObject(claimPending)
    expect(await world()).toBe(before)
  })

  it('page first: the claim is refused while the page is pending; once the page row is canceled and the claim exists no new page opens', async () => {
    const { dave, orderId, ids } = await lessonOrder()
    const first = await as(dave)('orders.payByCard', { orderId })
    expect(first.checkoutUrl).toContain('checkout')
    const pageBefore = await world()
    await expect(as(dave)('orders.markSent', { orderId, method: 'venmo' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'card_checkout_pending' } })
    expect(await world()).toBe(pageBefore)
    await db.query(`UPDATE payments SET status = 'canceled' WHERE order_id = $1 AND status = 'pending' AND mode = 'checkout'`, [orderId])
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings WHERE order_id = $1 AND sent_at IS NOT NULL`, [orderId]))[0].n).toBe(ids.length)
    const before = await world()
    await expect(as(dave)('orders.payByCard', { orderId })).rejects.toMatchObject(claimPending)
    expect(await world()).toBe(before)
  })

  it('camp order: claim first refuses every new page; a page returned first is outside the guard', async () => {
    const { dave, orderId, ids } = await campOrder()
    const first = await as(dave)('orders.payByCard', { orderId })
    expect(first.checkoutUrl).toContain('checkout')
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    const before = await world()
    await expect(as(dave)('orders.payByCard', { orderId })).rejects.toMatchObject(claimPending)
    await expect(as(dave)('events.payBalance', { registrationId: ids[0] })).rejects.toMatchObject(claimPending)
    expect(await world()).toBe(before)
  })
})

describe('a card payment that already settled refuses a member-level claim before any write', () => {
  it('lesson order paid by card: bookings.markSent on either kid is refused and no row changes', async () => {
    const { dave, orderId, ids } = await lessonOrder('card')
    await payCheckout((await as(dave)('bookings.checkout', { bookingId: ids[0] })).checkoutUrl)
    expect((await db.query<{ p: string }>(`SELECT payment_status AS p FROM bookings WHERE order_id = $1`, [orderId])).map((r) => r.p)).toEqual(['paid', 'paid'])
    const before = await world()
    await expect(as(dave)('bookings.markSent', { bookingId: ids[0], method: 'venmo' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'nothing_owed' } })
    await expect(as(dave)('bookings.markSent', { bookingId: ids[1], method: 'zelle' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'nothing_owed' } })
    expect(await world()).toBe(before)
  })

  it('camp order paid by card: events.markSent on either kid is refused and no row changes', async () => {
    const { dave, orderId, ids } = await campOrder()
    await payCheckout((await as(dave)('orders.payByCard', { orderId })).checkoutUrl)
    expect((await db.query<{ p: string }>(`SELECT payment_status AS p FROM event_registrations WHERE order_id = $1`, [orderId])).map((r) => r.p)).toEqual(['paid', 'paid'])
    const before = await world()
    await expect(as(dave)('events.markSent', { registrationId: ids[0], method: 'venmo' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'nothing_owed' } })
    await expect(as(dave)('events.markSent', { registrationId: ids[1], method: 'venmo' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'nothing_owed' } })
    expect(await world()).toBe(before)
  })
})
