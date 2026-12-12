import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const TABLES = ['bookings', 'orders', 'payments', 'outside_receipts', 'notifications', 'payment_reminders', 'players']
const businessSnapshot = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))
const mine = (who: Actor, scope: 'upcoming' | 'past' = 'upcoming') => as(who)('bookings.mine', { scope })

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(4), ...over,
  })).sessionIds[0]
  return { coach, dave, noah, lesson }
}

describe('bookings.mine canShowPayerCardStatus is permission to show the caption, not proof of payment or settlement', () => {
  it('the booker who is also the guardian: true on a pending row and on a settled Card row whose orderStatus is null', async () => {
    const { dave, noah, lesson } = await world()
    const pending = await as(dave)('bookings.create', { sessionId: await lesson(), playerIds: [noah], method: 'venmo' })
    expect(await mine(dave)).toEqual([expect.objectContaining({ id: pending.booking.id, canShowPayerCardStatus: true, orderStatus: expect.objectContaining({ state: 'due' }) })])
    const settled = await as(dave)('bookings.create', { sessionId: await lesson({ startDate: daysFromToday(6) }), playerIds: [noah], method: 'card' })
    await payCheckout(settled.checkoutUrl)
    const row = (await mine(dave)).find((r) => r.id === settled.booking.id)!
    expect(row).toMatchObject({ paymentStatus: 'paid', payMethod: 'card', orderStatus: null, canShowPayerCardStatus: true })
  })

  it('a settled outside-paid row stays permitted for the booker even though orderStatus is null', async () => {
    const { coach, dave, noah, lesson } = await world()
    const booked = await as(dave)('bookings.create', { sessionId: await lesson(), playerIds: [noah], method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'venmo' })
    expect(await mine(dave)).toEqual([expect.objectContaining({ id: booked.booking.id, paymentStatus: 'paid_external', orderStatus: null, canShowPayerCardStatus: true })])
  })

  it('the current guardian who did not book it is permitted; a former guardian with no other tie sees no row; the new guardian is permitted', async () => {
    const { dave, noah, lesson } = await world()
    const eve = await makeUser('Eve Kim')
    const fay = await makeUser('Fay Kim')
    const booked = await as(dave)('bookings.create', { sessionId: await lesson(), playerIds: [noah], method: 'venmo' })
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [booked.booking.id, eve.userId])
    expect((await mine(dave)).map((r) => [r.id, r.canShowPayerCardStatus])).toEqual([[booked.booking.id, true]])
    expect((await mine(eve)).map((r) => [r.id, r.canShowPayerCardStatus])).toEqual([[booked.booking.id, true]])
    await db.query(`UPDATE players SET guardian_user_id = $2 WHERE id = $1`, [noah, fay.userId])
    expect(await mine(dave)).toEqual([])
    expect((await mine(fay)).map((r) => [r.id, r.canShowPayerCardStatus])).toEqual([[booked.booking.id, true]])
  })

  it('a player-only row, booked and paid for by someone else, is returned but not permitted, pending or settled', async () => {
    const { coach, dave, lesson } = await world()
    const maya: Actor = await makeUser('Maya Chen')
    const booked = await as(maya)('bookings.create', { sessionId: await lesson(), method: 'venmo' })
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [booked.booking.id, dave.userId])
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    const pendingForMaya = await mine(maya)
    expect(pendingForMaya).toEqual([expect.objectContaining({ id: booked.booking.id, canShowPayerCardStatus: false, orderStatus: null })])
    expect(pendingForMaya[0].canShowPayerCardStatus).toBe(false)
    expect((await mine(dave)).map((r) => [r.id, r.canShowPayerCardStatus, r.orderStatus?.label])).toEqual([[booked.booking.id, true, 'You paid $90 · waiting for Alex']])
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'venmo' })
    expect(await mine(maya)).toEqual([expect.objectContaining({ id: booked.booking.id, paymentStatus: 'paid_external', canShowPayerCardStatus: false, orderStatus: null })])
    expect((await mine(dave))[0]).toMatchObject({ canShowPayerCardStatus: true, orderStatus: null })
  })

  it('an unrelated viewer and the provider get no rows, so nothing to caption', async () => {
    const { coach, dave, noah, lesson } = await world()
    await as(dave)('bookings.create', { sessionId: await lesson(), playerIds: [noah], method: 'venmo' })
    expect(await mine(await makeUser('Zoe Stranger'))).toEqual([])
    expect(await mine(coach)).toEqual([])
  })

  it('adds only that boolean: same rows, same order, no identity or amount, and reading writes nothing', async () => {
    const { dave, noah, lesson } = await world()
    const later = await lesson({ startDate: daysFromToday(8) })
    const sooner = await lesson({ startDate: daysFromToday(3), startTime: '07:00' })
    await as(dave)('bookings.create', { sessionId: later, playerIds: [noah], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: sooner, playerIds: [noah], method: 'venmo' })
    const before = await businessSnapshot()
    const rows = await mine(dave)
    expect(rows.map((r) => r.session.id)).toEqual([sooner, later])
    expect(rows.every((r) => typeof r.canShowPayerCardStatus === 'boolean')).toBe(true)
    expect(Object.keys(rows[0]).sort()).toEqual(['bookedByUserId', 'canShowPayerCardStatus', 'cardTiming', 'createdAt', 'feeShareCents', 'holdExpiresAt', 'id', 'inviteGroup', 'movedByCoach', 'offerExpiresAt', 'offeringId', 'orderId', 'orderStatus', 'packagePurchaseId', 'payMethod', 'paymentStatus', 'playerId', 'playerName', 'priceCents', 'priceText', 'processingFeeCents', 'providerId', 'session', 'sessionId', 'status', 'waitlistedAt'])
    await mine(dave, 'past')
    expect(await businessSnapshot()).toBe(before)
  })
})
