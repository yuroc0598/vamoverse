import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { orderStatusLabel } from '@/server/modules/payments/order-status'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const ledger = (actor: Actor) => as(actor)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
const calendar = (actor: Actor, offset = 4) => as(actor)('calendar.list', { from: daysFromToday(offset - 1), to: daysFromToday(offset + 1), timezone: 'America/Los_Angeles' })
const TABLES = ['bookings', 'event_registrations', 'orders', 'payments', 'payment_refunds', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications', 'payment_reminders']
const businessSnapshot = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))

async function setup() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [mia, leo] = [await kid('Mia Kim'), await kid('Leo Kim')]
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Junior Clinic', audience: 'all', capacity: 4, methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(4), ...over,
  })).sessionIds[0]
  return { coach, dave, mia, leo, lesson }
}

describe('one formatter for the payer and provider wording', () => {
  it('says You paid with the whole amount for the payer, and Sent by the method for the provider', () => {
    expect(orderStatusLabel({ side: 'pay', state: 'sent', amountCents: 8000, person: 'Alex', method: 'venmo' })).toBe('You paid $80 · waiting for Alex')
    expect(orderStatusLabel({ side: 'pay', state: 'due', amountCents: 8000, person: 'Alex', method: 'venmo' })).toBe('To pay')
    expect(orderStatusLabel({ side: 'pay', state: 'failed', amountCents: 8000, person: 'Alex', method: 'card' })).toBe('To pay')
    expect(orderStatusLabel({ side: 'receive', state: 'sent', amountCents: 8000, person: 'Dave', method: 'venmo' })).toBe('Sent by Venmo · waiting for you')
    expect(orderStatusLabel({ side: 'receive', state: 'due', amountCents: 8000, person: 'Dave', method: 'venmo' })).toBe('Waiting for payment')
  })
})

describe('a lesson with an open claim reads the same on the lesson detail, Calendar and Money', () => {
  it('standalone lesson: payer side', async () => {
    const { dave, mia, lesson } = await setup()
    const sessionId = await lesson({ kind: 'private', capacity: 1, priceCents: 9000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'venmo' })
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    const label = 'You paid $90 · waiting for Alex'
    const detail = await as(dave)('bookings.get', { bookingId: booked.booking.id })
    expect(detail.orderStatus).toEqual({ ref: booked.booking.id, scope: 'booking', side: 'pay', state: 'sent', held: false, method: 'venmo', amountCents: 9000, person: 'Alex', label })
    expect((await calendar(dave)).items.filter((i) => i.link.bookingId === booked.booking.id).map((i) => i.pay)).toEqual([{ key: 'sent', label }])
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ kind: 'booking', ref: booked.booking.id, label, amountCents: -9000 })])
    expect(detail.booking.paymentStatus).toBe('due')
  })

  it('standalone lesson: the coach gets Money’s reported-paid wording without changing the detail or showing a payer Calendar tag', async () => {
    const { coach, dave, mia, lesson } = await setup()
    const sessionId = await lesson({ kind: 'private', capacity: 1, priceCents: 9000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'venmo' })
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    await startSession(sessionId)
    const label = 'Sent by Venmo · waiting for you'
    const detail = await as(coach)('bookings.get', { bookingId: booked.booking.id })
    expect(detail.orderStatus).toMatchObject({ scope: 'booking', side: 'receive', state: 'sent', method: 'venmo', amountCents: 9000, label, person: 'Dave' })
    expect((await ledger(coach)).pending).toEqual([expect.objectContaining({ kind: 'booking', side: 'receive', state: 'sent', method: 'venmo', label: 'Dave says they paid $90', amountCents: 9000 })])
    const taught = (await calendar(coach, 0)).items
    expect(taught.length).toBeGreaterThan(0)
    expect(taught.every((i) => i.pay === null)).toBe(true)
  })

  it('a two-kid lesson order: each kid’s detail and Calendar entry carry the whole-order amount, one Money row, and no second Pay or claim', async () => {
    const { dave, mia, leo, lesson } = await setup()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'venmo', requestId: 'req-status-order-1' })
    await as(dave)('orders.markSent', { orderId: booked.order!.id, method: 'venmo' })
    const label = 'You paid $80 · waiting for Alex'
    const details = await Promise.all(booked.bookings.map((b) => as(dave)('bookings.get', { bookingId: b.id })))
    expect(details.map((d) => d.orderStatus)).toEqual(Array(2).fill(expect.objectContaining({ ref: booked.order!.id, scope: 'order', state: 'sent', amountCents: 8000, label })))
    expect((await calendar(dave)).items.filter((i) => booked.bookings.some((b) => b.id === i.link.bookingId)).map((i) => i.pay)).toEqual(Array(2).fill({ key: 'sent', label }))
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ kind: 'order', ref: booked.order!.id, label, amountCents: -8000 })])
    const settled = await businessSnapshot()
    await expect(as(dave)('orders.payByCard', { orderId: booked.order!.id })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
    expect(await businessSnapshot()).toBe(settled)
  })

  it('a stranger and another family get no status for it', async () => {
    const { dave, mia, lesson } = await setup()
    const sessionId = await lesson({ kind: 'private', capacity: 1, priceCents: 9000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'venmo' })
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    const stranger = await makeUser('Eve Stranger')
    await expect(as(stranger)('bookings.get', { bookingId: booked.booking.id })).rejects.toBeTruthy()
    expect((await ledger(stranger)).pending).toEqual([])
    expect((await calendar(stranger)).items).toEqual([])
  })
})

describe('boundaries stay as they were', () => {
  it('a partly claimed order (legacy partial claim) shows no order status and keeps Not paid on the Calendar; Money leaves it out', async () => {
    const { dave, mia, leo, lesson } = await setup()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'venmo', requestId: 'req-status-partial-1' })
    await as(dave)('bookings.markSent', { bookingId: booked.bookings[0].id, method: 'venmo' })
    await startSession(sessionId)
    const details = await Promise.all(booked.bookings.map((b) => as(dave)('bookings.get', { bookingId: b.id })))
    expect(details.map((d) => d.orderStatus)).toEqual([null, null])
    expect((await ledger(dave)).pending).toEqual([])
    expect((await calendar(dave, 0)).items.map((i) => i.pay?.key)).not.toContain('sent')
  })

  it('pay-later (card after the lesson) is never turned into an I-paid label', async () => {
    const { dave, mia, lesson } = await setup()
    const sessionId = await lesson({ kind: 'private', capacity: 1, methods: ['card'], cardTiming: 'after_session', priceCents: 9000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'card' })
    await db.query(`UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE id = $1`, [booked.booking.id])
    const detail = await as(dave)('bookings.get', { bookingId: booked.booking.id })
    expect(detail.orderStatus?.state).not.toBe('sent')
    expect(detail.orderStatus?.label ?? 'To pay').toBe('To pay')
    expect((await calendar(dave)).items.every((i) => i.pay?.key !== 'sent')).toBe(true)
  })

  it('nothing owed or already paid gives no order status', async () => {
    const { coach, dave, mia, lesson } = await setup()
    const sessionId = await lesson({ kind: 'private', capacity: 1, priceCents: 9000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'venmo' })
    expect((await as(dave)('bookings.get', { bookingId: booked.booking.id })).orderStatus).toBeNull()
    expect((await as(coach)('bookings.get', { bookingId: booked.booking.id })).orderStatus).toBeNull()
    expect((await calendar(dave)).items.map((i) => i.pay?.key)).toEqual(['paid'])
  })

  it('reading it writes nothing', async () => {
    const { dave, mia, lesson } = await setup()
    const sessionId = await lesson({ kind: 'private', capacity: 1, priceCents: 9000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'venmo' })
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    const before = await businessSnapshot()
    await as(dave)('bookings.get', { bookingId: booked.booking.id })
    await calendar(dave)
    await ledger(dave)
    expect(await businessSnapshot()).toBe(before)
  })
})
