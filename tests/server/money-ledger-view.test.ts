import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { processingFeeCents } from '@/lib/fees'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const TABLES = ['bookings', 'event_registrations', 'orders', 'payments', 'payment_refunds', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications', 'package_purchases', 'payment_reminders']
const world = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))
const ledger = (actor: Actor, timezone = 'America/Los_Angeles', before?: string) => as(actor)('money.ledger', { timezone, before: before ?? null })
const completedRows = (l: Awaited<ReturnType<typeof ledger>>) => l.completed.flatMap((m) => m.rows)

async function family() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', takesCash: true } as never)
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [mia, leo] = [await kid('Mia Kim'), await kid('Leo Kim')]
  const lesson = async (title: string, over: Record<string, unknown> = {}) => makeSeries(coach, {
    title, audience: 'all', capacity: 4, methods: ['card', 'venmo', 'cash'], cardTiming: 'at_booking', priceCents: 9000, startDate: daysFromToday(5), ...over,
  })
  return { coach, dave, mia, leo, lesson }
}

describe('money.ledger: one list from the viewer’s side', () => {
  it('a card lesson shows the same payment as minus for the payer (with the card fee) and plus for the coach (price only)', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'card' })
    const pendingBefore = await ledger(dave)
    expect(pendingBefore.pending).toEqual([expect.objectContaining({ side: 'pay', state: 'due', label: 'To pay', amountCents: -(9000 + processingFeeCents(9000)), person: 'Alex' })])
    expect((await ledger(coach)).pending).toEqual([])
    await payCheckout(booked.checkoutUrl)
    const fee = processingFeeCents(9000)
    const mine = await ledger(dave)
    expect(mine.pendingCount).toBe(0)
    expect(completedRows(mine)).toEqual([expect.objectContaining({ side: 'pay', state: 'paid', label: 'Paid by card', amountCents: -(9000 + fee), amountText: `−$${((9000 + fee) / 100).toString()}`, person: 'Alex', kind: 'booking', ref: booked.booking.id })])
    const theirs = await ledger(coach)
    expect(completedRows(theirs)).toEqual([expect.objectContaining({ side: 'receive', state: 'paid', label: 'Received', amountCents: 9000, person: 'Dave', method: 'card' })])
    expect(mine.completed[0].month).toBe(theirs.completed[0].month)
  })

  it('a Venmo lesson goes To pay → I sent / Sent by Venmo → Paid by Venmo / Received, one row each time', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'venmo' })
    await startSession(sessionId)
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ state: 'due', label: 'To pay', amountCents: -9000 })])
    expect((await ledger(coach)).pending).toEqual([expect.objectContaining({ state: 'due', label: 'Waiting for payment', amountCents: 9000, person: 'Dave' })])
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ state: 'sent', label: 'I sent $90 · waiting for Alex', amountCents: -9000, method: 'venmo' })])
    expect((await ledger(coach)).pending).toEqual([expect.objectContaining({ state: 'sent', label: 'Sent by Venmo · waiting for me', amountCents: 9000, method: 'venmo' })])
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'venmo' })
    const mine = await ledger(dave)
    const theirs = await ledger(coach)
    expect([mine.pendingCount, theirs.pendingCount]).toEqual([0, 0])
    expect(completedRows(mine)).toEqual([expect.objectContaining({ state: 'paid', label: 'Paid by Venmo', amountCents: -9000 })])
    expect(completedRows(theirs)).toEqual([expect.objectContaining({ state: 'paid', label: 'Received', amountCents: 9000 })])
  })

  it('Got it covers cash with no claim: To pay → Paid at court / Received', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'cash' })
    await startSession(sessionId)
    expect((await ledger(coach)).pending).toEqual([expect.objectContaining({ state: 'due', amountCents: 9000 })])
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'cash' })
    expect(completedRows(await ledger(dave))).toEqual([expect.objectContaining({ label: 'Paid at court', amountCents: -9000, method: 'cash' })])
    expect(completedRows(await ledger(coach))).toEqual([expect.objectContaining({ label: 'Received', amountCents: 9000 })])
  })

  it('a failed card reads To pay with the card fee for the payer and Waiting for payment for the coach', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'card' })
    await payCheckout(booked.checkoutUrl)
    await startSession(sessionId)
    await db.query(`UPDATE payments SET status = 'canceled' WHERE booking_id = $1`, [booked.booking.id])
    await db.query(`UPDATE bookings SET payment_status = 'failed', status = 'attended', charge_failed_at = now() WHERE id = $1`, [booked.booking.id])
    const mine = (await ledger(dave)).pending
    expect(mine).toEqual([expect.objectContaining({ state: 'failed', label: 'To pay', amountCents: -(9000 + processingFeeCents(9000)) })])
    expect((await ledger(coach)).pending).toEqual([expect.objectContaining({ state: 'failed', label: 'Waiting for payment', amountCents: 9000 })])
  })

  it('a several-player order is ONE row with the sum; a claim on one kid only (legacy partial) never collapses it', async () => {
    const { coach, dave, mia, leo, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Junior Clinic', { audience: 'juniors', priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'venmo', requestId: 'req-ledger-order-1' })
    await startSession(sessionId)
    const whole = await ledger(dave)
    expect(whole.pending).toEqual([expect.objectContaining({ kind: 'order', ref: booked.order!.id, amountCents: -8000, side: 'pay' })])
    expect(whole.pending[0].title).toContain('Mia and Leo')
    expect((await ledger(coach)).pending).toEqual([expect.objectContaining({ kind: 'order', ref: booked.order!.id, amountCents: 8000, side: 'receive' })])
    await as(dave)('orders.markSent', { orderId: booked.order!.id, method: 'venmo' })
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ kind: 'order', state: 'sent', amountCents: -8000, label: 'I sent $80 · waiting for Alex' })])
    await as(coach)('orders.notReceived', { orderId: booked.order!.id })
    await as(dave)('bookings.markSent', { bookingId: booked.bookings[0].id, method: 'venmo' })
    const partial = (await ledger(dave)).pending
    expect(partial).toHaveLength(2)
    expect(partial.every((r) => r.kind === 'booking')).toBe(true)
    expect(partial.map((r) => [r.state, r.amountCents]).sort()).toEqual([['due', -4000], ['sent', -4000]])
  })

  it('a pay-later (card after the lesson) order keeps one row per kid and is never collapsed', async () => {
    const { dave, mia, leo, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Junior Clinic', { audience: 'juniors', priceCents: 4000, methods: ['card'], cardTiming: 'after_session' })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-ledger-later-1' })
    await db.query(`UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE order_id = $1`, [booked.order!.id])
    const rows = (await ledger(dave)).pending
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.kind === 'booking' && r.state === 'failed')).toBe(true)
  })

  it('a 3-day family camp order is one row for the family and for the coach; once paid by card it is one Completed row', async () => {
    const { coach, dave, mia, leo } = await family()
    const made = await as(coach)('events.create', {
      title: 'Winter Junior Camp', audience: 'juniors', methods: ['card', 'venmo'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-ledger-camp-1', entries: [{ playerId: mia, optionId }, { playerId: leo, optionId }] })
    const pending = (await ledger(dave)).pending
    expect(pending).toEqual([expect.objectContaining({ kind: 'order', ref: signed.order!.id, amountCents: -48000, state: 'due' })])
    expect(pending[0].whenText).not.toBe('')
    expect((await ledger(coach)).pending).toEqual([expect.objectContaining({ kind: 'order', amountCents: 48000 })])
    await as(dave)('orders.markSent', { orderId: signed.order!.id, method: 'venmo' })
    await as(coach)('orders.markPaid', { orderId: signed.order!.id, method: 'venmo' })
    expect(completedRows(await ledger(dave))).toEqual([expect.objectContaining({ kind: 'order', amountCents: -48000, label: 'Paid by Venmo' })])
    expect(completedRows(await ledger(coach))).toEqual([expect.objectContaining({ kind: 'order', amountCents: 48000, label: 'Received' })])
  })

  it('card refunds and direct refunds sent show on both sides with opposite signs', async () => {
    const { coach, dave, mia, leo, lesson } = await family()
    const { sessionIds: [cardSession] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    const card = await as(dave)('bookings.create', { sessionId: cardSession, playerIds: [mia], method: 'card' })
    await payCheckout(card.checkoutUrl)
    await as(coach)('bookings.cancel', { bookingId: card.booking.id })
    const fee = processingFeeCents(9000)
    const refunds = completedRows(await ledger(dave)).filter((r) => r.state === 'refunded')
    expect(refunds).toEqual([expect.objectContaining({ label: 'Refund received', amountCents: 9000 + fee })])
    expect(completedRows(await ledger(coach)).filter((r) => r.state === 'refunded')).toEqual([expect.objectContaining({ label: 'Refund sent', amountCents: -9000 })])

    const { sessionIds: [cashSession] } = await lesson('Private cash', { kind: 'private', capacity: 1, startTime: '07:00' })
    const cash = await as(dave)('bookings.create', { sessionId: cashSession, playerIds: [leo], method: 'cash' })
    await as(coach)('bookings.markPaid', { bookingId: cash.booking.id, method: 'cash' })
    await as(coach)('bookings.cancel', { bookingId: cash.booking.id })
    const openRefund = await ledger(coach)
    expect(completedRows(openRefund).filter((r) => r.label === 'Refund sent' && r.method === 'cash')).toEqual([])
    await as(coach)('bookings.refundSent', { bookingId: cash.booking.id })
    expect(completedRows(await ledger(dave)).filter((r) => r.label === 'Refund received' && r.method === 'cash')).toEqual([expect.objectContaining({ amountCents: 9000 })])
    expect(completedRows(await ledger(coach)).filter((r) => r.label === 'Refund sent' && r.method === 'cash')).toEqual([expect.objectContaining({ amountCents: -9000 })])
  })
})

describe('months, time zones and stable order', () => {
  it('groups by the supplied zone: 11:30 PM Nov 30 in Los Angeles is December in UTC', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'card' })
    await payCheckout(booked.checkoutUrl)
    await db.query(`UPDATE payments SET paid_at = '2026-12-01T07:30:00Z' WHERE booking_id = $1`, [booked.booking.id])
    expect((await ledger(dave, 'America/Los_Angeles')).completed.map((m) => m.month)).toEqual(['2026-11'])
    expect((await ledger(dave, 'UTC')).completed.map((m) => m.month)).toEqual(['2026-12'])
    expect((await ledger(coach, 'America/Los_Angeles')).completed[0]).toMatchObject({ month: '2026-11', monthText: 'November 2026' })
    expect((await ledger(coach, 'Not/AZone')).timezone).not.toBe('Not/AZone')
  })

  it('orders months and rows newest first with a stable tie-break, and pages older months with `before`', async () => {
    const { coach, dave, mia, lesson } = await family()
    const paid: string[] = []
    for (const [i, at] of ['2026-08-15T18:00:00Z', '2026-09-20T18:00:00Z', '2026-10-05T18:00:00Z', '2026-10-05T18:00:00Z', '2026-11-02T18:00:00Z', '2026-11-20T18:00:00Z', '2026-12-01T18:00:00Z', '2026-07-01T18:00:00Z'].entries()) {
      const { sessionIds: [sessionId] } = await lesson(`Lesson ${i}`, { kind: 'private', capacity: 1, startTime: `${String(6 + i).padStart(2, '0')}:00`, startDate: daysFromToday(3 + i) })
      const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'cash' })
      await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'cash' })
      await db.query(`UPDATE outside_receipts SET received_at = $2 WHERE booking_id = $1`, [booked.booking.id, at])
      paid.push(booked.booking.id)
    }
    const first = await ledger(dave, 'UTC')
    expect(first.completed.map((m) => m.month)).toEqual(['2026-12', '2026-11', '2026-10', '2026-09', '2026-08', '2026-07'])
    expect(first.nextBefore).toBeNull()
    const october = first.completed.find((m) => m.month === '2026-10')!.rows
    expect(october).toHaveLength(2)
    expect(october.map((r) => r.id)).toEqual([...october.map((r) => r.id)].sort())
    const again = await ledger(dave, 'UTC')
    expect(JSON.stringify(again.completed)).toBe(JSON.stringify(first.completed))
    const older = await ledger(dave, 'UTC', '2026-10')
    expect(older.completed.map((m) => m.month)).toEqual(['2026-09', '2026-08', '2026-07'])
    expect(older.pending).toEqual([])
  })
})

describe('who sees what, and what the list never invents', () => {
  it('another family, a stranger and another coach see none of it; a parent-only viewer gets only pay rows', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'card' })
    await payCheckout(booked.checkoutUrl)
    const stranger = await makeUser('Sam Stranger')
    const otherCoach = await makeProvider('Beth Coach')
    for (const viewer of [stranger, otherCoach]) {
      const l = await ledger(viewer)
      expect(l.pendingCount).toBe(0)
      expect(l.completed).toEqual([])
    }
    expect(completedRows(await ledger(dave)).every((r) => r.side === 'pay')).toBe(true)
    expect(completedRows(await ledger(coach)).every((r) => r.side === 'receive')).toBe(true)
    expect(JSON.stringify(await ledger(coach))).not.toContain('Mia Kim')
  })

  it('does not turn waived, disputed, pending-refund, claim-check or partial-claim-remainder states into rows', async () => {
    const { coach, dave, mia, leo, lesson } = await family()
    const sessions = await Promise.all(['Waived', 'Refund open', 'Partial'].map((title, i) => lesson(title, { kind: 'private', capacity: 1, startTime: `${String(7 + i).padStart(2, '0')}:00` })))
    const [waived, refundOpen, partial] = await Promise.all(sessions.map(async (s) => as(dave)('bookings.create', { sessionId: s.sessionIds[0], playerIds: [mia], method: 'cash' })))
    await db.query(`UPDATE bookings SET payment_status = 'waived' WHERE id = $1`, [waived.booking.id])
    const card = await as(dave)('bookings.create', { sessionId: (await lesson('Card', { kind: 'private', capacity: 1, startTime: '12:00' })).sessionIds[0], playerIds: [leo], method: 'card' })
    await payCheckout(card.checkoutUrl)
    await db.query(`UPDATE payments SET disputed_at = now(), status = 'disputed' WHERE booking_id = $1`, [card.booking.id])
    await db.query(`UPDATE bookings SET payment_status = 'disputed' WHERE id = $1`, [card.booking.id])
    await as(coach)('bookings.markPaid', { bookingId: refundOpen.booking.id, method: 'cash' })
    await as(coach)('bookings.cancel', { bookingId: refundOpen.booking.id })
    await db.query(`UPDATE bookings SET sent_method = 'venmo', sent_at = now(), sent_cents = 4000 WHERE id = $1`, [partial.booking.id])
    await startSession(sessions[2].sessionIds[0])
    const mine = await ledger(dave)
    const theirs = await ledger(coach)
    const everything = JSON.stringify([mine, theirs])
    expect(everything).not.toContain(waived.booking.id)
    expect(everything).not.toContain(card.booking.id)
    expect(mine.pending.filter((r) => r.ref === partial.booking.id)).toEqual([expect.objectContaining({ state: 'sent', amountCents: -4000 })])
    expect(completedRows(theirs).filter((r) => r.state === 'refunded')).toEqual([])
    expect(mine.pending.every((r) => r.state !== 'paid' && r.state !== 'refunded')).toBe(true)
  })

  it('is read-only: the whole money state is identical after reading it for both sides', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'venmo' })
    await startSession(sessionId)
    const before = await world()
    await ledger(dave)
    await ledger(coach)
    await ledger(dave, 'UTC', '2026-12')
    expect(await world()).toBe(before)
  })
})
