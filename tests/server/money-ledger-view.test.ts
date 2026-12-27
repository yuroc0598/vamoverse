import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { processingFeeCents } from '@/lib/fees'
import { formatMoney } from '@/lib/format'
import { moneyLedger, pendingWithInventory } from '@/server/modules/payments/ledger'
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
    expect(pendingBefore.pending).toEqual([expect.objectContaining({ side: 'pay', state: 'due', label: 'To pay (includes ' + formatMoney(processingFeeCents(9000)) + ' card fee)', amountCents: -(9000 + processingFeeCents(9000)), person: 'Alex' })])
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

  it('a Venmo lesson stays Pending after I paid until the coach confirms it', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'venmo' })
    await startSession(sessionId)
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ state: 'due', label: 'To pay', amountCents: -9000 })])
    expect((await ledger(coach)).pending).toEqual([expect.objectContaining({ state: 'due', label: 'Waiting for payment', amountCents: 9000, person: 'Dave' })])
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ state: 'sent', label: 'You paid $90 · waiting for Alex', amountCents: -9000, method: 'venmo', actions: [] })])
    expect((await ledger(coach)).pending).toEqual([expect.objectContaining({ state: 'sent', label: 'Dave says they paid $90', amountCents: 9000, method: 'venmo', actions: [expect.objectContaining({ key: 'gotIt', command: 'bookings.markPaid' }), expect.objectContaining({ key: 'remind', command: 'money.remind' })] })])
    await db.query(`UPDATE bookings SET sent_at = now() - interval '1 year' WHERE id = $1`, [booked.booking.id])
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ state: 'sent', amountCents: -9000, actions: [] })])
    expect(completedRows(await ledger(dave))).toEqual([])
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
    expect(mine).toEqual([expect.objectContaining({ state: 'failed', label: 'To pay (includes ' + formatMoney(processingFeeCents(9000)) + ' card fee)', amountCents: -(9000 + processingFeeCents(9000)) })])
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
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ kind: 'order', state: 'sent', amountCents: -8000, label: 'You paid $80 · waiting for Alex' })])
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

  it('automatic card refunds are Completed for both sides with the right amount and no action', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    const card = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'card' })
    await payCheckout(card.checkoutUrl)
    await as(coach)('bookings.cancel', { bookingId: card.booking.id })
    const fee = processingFeeCents(9000)
    const familyLedger = await ledger(dave)
    const coachLedger = await ledger(coach)
    expect(familyLedger.pending).toEqual([])
    expect(coachLedger.pending).toEqual([])
    expect(completedRows(familyLedger).filter((r) => r.state === 'refunded')).toEqual([
      expect.objectContaining({ label: `Alex refunded ${formatMoney(9000 + fee)}`, method: 'card', amountCents: 9000 + fee, actions: [] }),
    ])
    expect(completedRows(coachLedger).filter((r) => r.state === 'refunded')).toEqual([
      expect.objectContaining({ label: 'Refunded', method: 'card', amountCents: -9000, actions: [] }),
    ])
  })

  it.each(['cash', 'venmo', 'zelle'] as const)('a %s refund goes from coach Pending to payer Pending, then Completed', async (method) => {
    const { coach, dave, mia, lesson } = await family()
    const other = await makeProvider('Other Coach')
    await as(coach)('payHow.update', { zelleContact: 'coach@example.test' })
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1, methods: [method] })
    const { booking } = await as(dave)('bookings.create', { sessionId, playerIds: [mia], method })
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method })
    await as(coach)('bookings.cancel', { bookingId: booking.id })
    const [owed] = (await ledger(coach)).pending
    const send = owed.actions[0].input as { bookingId: string; refundId: string }
    expect(owed).toMatchObject({ kind: 'booking', ref: booking.id, state: 'due', label: 'Refund to Dave', amountCents: -9000, amountText: '−$90', method,
      actions: [{ key: 'iRefunded', command: 'bookings.refundSent', input: { bookingId: booking.id, refundId: expect.any(String) } }],
      destination: { kind: 'lesson', path: `/sessions/${sessionId}` } })
    expect((await ledger(dave)).pending).toEqual([])
    expect((await ledger(other)).pending).toEqual([])
    await expect(as(dave)('money.refundGotIt', { refundId: send.refundId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(other)('bookings.refundSent', send)).rejects.toBeDefined()
    expect(await as(coach)('bookings.refundSent', send)).toEqual({ sent: true })
    expect(await as(coach)('bookings.refundSent', send)).toEqual({ sent: false })
    expect((await ledger(coach)).pending).toEqual([])
    expect(completedRows(await ledger(coach)).find((r) => r.id === owed.id)).toMatchObject({ state: 'refunded', label: 'Refunded', amountCents: -9000, actions: [] })
    await db.query(`UPDATE refunds_due SET sent_at = now() - interval '1 year' WHERE id = $1`, [send.refundId])
    const awaiting = await ledger(dave)
    expect(awaiting.pendingCount).toBe(1)
    expect(awaiting.pending).toEqual([expect.objectContaining({ state: 'sent', label: 'Alex refunded $90', amountCents: 9000, amountText: '+$90', method,
      actions: [{ key: 'gotIt', command: 'money.refundGotIt', input: { refundId: send.refundId } }], destination: { kind: 'lesson', path: `/b/${booking.id}` } })])
    expect(completedRows(awaiting).some((r) => r.state === 'refunded')).toBe(false)
    expect((await ledger(dave, 'UTC', '2026-12')).pending).toEqual([])
    expect((await ledger(other)).pending).toEqual([])
    await expect(as(other)('money.refundGotIt', { refundId: send.refundId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(coach)('money.refundGotIt', { refundId: send.refundId })).rejects.toMatchObject({ code: 'not_found' })
    expect(await as(dave)('money.refundGotIt', { refundId: send.refundId })).toEqual({ acknowledged: true })
    const after = await ledger(dave)
    expect(after.pending).toEqual([])
    expect(completedRows(after).find((r) => r.id === awaiting.pending[0].id)).toMatchObject({ state: 'refunded', amountCents: 9000, actions: [] })
    const worldAfterAck = await world()
    expect(await as(dave)('money.refundGotIt', { refundId: send.refundId })).toEqual({ acknowledged: true })
    expect(await world()).toBe(worldAfterAck)
  })

  it('a direct event refund action touches only the displayed obligation and leaves the family order intact', async () => {
    const { coach, dave, mia, leo } = await family()
    const made = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-ledger-camp-refund', entries: [{ playerId: mia, optionId }, { playerId: leo, optionId }] })
    const orderId = signed.order!.id
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    await as(coach)('orders.markPaid', { orderId, method: 'venmo' })
    await as(coach)('events.cancel', { eventId: made.event.id, reason: null })
    const pending = (await ledger(coach)).pending
    expect(pending).toHaveLength(2)
    expect(pending.every((r) => r.kind === 'registration' && r.amountCents === -24000 && r.actions[0].command === 'events.refundSent')).toBe(true)
    const [a, b] = pending.map((r) => r.actions[0].input as { registrationId: string; refundId: string })
    expect(await as(coach)('events.refundSent', { ...a, refundId: b.refundId })).toEqual({ sent: false })
    expect(await as(coach)('events.refundSent', a)).toEqual({ sent: true })
    expect((await ledger(coach)).pending).toEqual([expect.objectContaining({ ref: b.registrationId })])
    await db.query<{ id: string }>(
      `SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1`, [made.event.id])
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ ref: a.registrationId, amountCents: 24000, destination: { kind: 'event', path: `/r/${a.registrationId}` } })])
    expect(await as(dave)('money.refundGotIt', { refundId: a.refundId })).toEqual({ acknowledged: true })
    const completed = completedRows(await ledger(dave))
    expect(completed).toHaveLength(2)
    expect(completed).toContainEqual(expect.objectContaining({ kind: 'order', ref: orderId, state: 'paid', amountCents: -48000 }))
    expect(completed).toContainEqual(expect.objectContaining({ kind: 'registration', ref: a.registrationId, state: 'refunded', amountCents: 24000 }))
  })

  it('keeps existing direct-refund history without asking the payer to confirm old refunds', async () => {
    const { coach, dave, mia, leo, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Junior Clinic', { audience: 'juniors', priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'cash', requestId: 'req-legacy-refund' })
    await startSession(sessionId)
    const orderId = booked.order!.id
    await as(coach)('orders.markPaid', { orderId, method: 'cash' })
    await db.query(`INSERT INTO refunds_due (id, provider_id, booking_id, amount_cents, method, reason, sent_at)
      VALUES ('rfd_legacy_1', $1, $2, 2000, 'cash', 'Legacy refund', now()), ('rfd_legacy_2', $1, $3, 3000, 'cash', 'Legacy refund', now())`,
    [coach.providerId, booked.bookings[0].id, booked.bookings[1].id])
    for (const [viewer, amountCents] of [[dave, 5000], [coach, -5000]] as const) {
      const result = await ledger(viewer)
      expect(result.pending).toEqual([])
      expect(completedRows(result).filter((r) => r.state === 'refunded')).toEqual([
        expect.objectContaining({ kind: 'order', ref: orderId, amountCents, actions: [] }),
      ])
    }
    await expect(as(dave)('money.refundGotIt', { refundId: 'rfd_legacy_1' })).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('orders the list cannot map are left out, not shown as independent records', () => {
  async function venmoOrder() {
    const f = await family()
    const { sessionIds: [sessionId] } = await f.lesson('Junior Clinic', { audience: 'juniors', priceCents: 4000 })
    const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia, f.leo], method: 'venmo', requestId: 'req-ledger-omit-1' })
    await startSession(sessionId)
    return { ...f, sessionId, booked }
  }

  it('a claim on one kid only (legacy partial claim) leaves the order out for both sides, and the inventory counts it', async () => {
    const { coach, dave, booked } = await venmoOrder()
    await as(dave)('bookings.markSent', { bookingId: booked.bookings[0].id, method: 'venmo' })
    expect((await ledger(dave)).pending).toEqual([])
    expect((await ledger(coach)).pending).toEqual([])
    expect([(await ledger(dave)).pendingIncomplete, (await ledger(coach)).pendingIncomplete]).toEqual([true, true])
    expect((await pendingWithInventory(db, dave)).omitted).toBe(2)
    expect((await pendingWithInventory(db, coach)).omitted).toBe(2)
  })

  it('one kid settled and the other still owing leaves the owing kid out of Pending; the settled kid stays in Completed', async () => {
    const { coach, dave, booked } = await venmoOrder()
    await as(coach)('bookings.markPaid', { bookingId: booked.bookings[0].id, method: 'venmo' })
    expect((await ledger(dave)).pending).toEqual([])
    expect((await ledger(dave)).pendingIncomplete).toBe(true)
    expect((await pendingWithInventory(db, dave)).omitted).toBe(1)
    expect(completedRows(await ledger(dave))).toEqual([expect.objectContaining({ state: 'paid', amountCents: -4000 })])
  })

  it('kids on different ways to pay inside one order are left out', async () => {
    const { dave, booked } = await venmoOrder()
    await db.query(`UPDATE bookings SET pay_method = 'cash' WHERE id = $1`, [booked.bookings[0].id])
    expect((await ledger(dave)).pending).toEqual([])
    expect((await ledger(dave)).pendingIncomplete).toBe(true)
    expect((await pendingWithInventory(db, dave)).omitted).toBe(2)
  })

  it('a pay-later kid next to a pay-now kid is left out, but an order that is pay-later throughout keeps one row per kid', async () => {
    const f = await family()
    const { sessionIds: [sessionId] } = await f.lesson('Junior Clinic', { audience: 'juniors', priceCents: 4000, methods: ['card'], cardTiming: 'after_session' })
    const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia, f.leo], method: 'card', requestId: 'req-ledger-omit-2' })
    await db.query(`UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE order_id = $1`, [booked.order!.id])
    expect((await ledger(f.dave)).pending).toHaveLength(2)
    await db.query(`UPDATE bookings SET card_timing = 'at_booking' WHERE id = $1`, [booked.bookings[0].id])
    expect((await ledger(f.dave)).pending).toEqual([])
    expect((await pendingWithInventory(db, f.dave)).omitted).toBe(2)
  })
})

describe('pendingIncomplete tells an incomplete Pending from a genuinely empty one', () => {
  it('is false for a family with nothing owed and for ordinary rows, true once any pending order could not be shown, and the shown rows stay', async () => {
    const { dave, mia, leo, lesson } = await family()
    expect(await ledger(dave)).toMatchObject({ pending: [], pendingCount: 0, pendingIncomplete: false })
    const { sessionIds: [single] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    await as(dave)('bookings.create', { sessionId: single, playerIds: [mia], method: 'venmo' })
    expect(await ledger(dave)).toMatchObject({ pendingCount: 1, pendingIncomplete: false })
    const { sessionIds: [clinic] } = await lesson('Junior Clinic', { audience: 'juniors', priceCents: 4000, startTime: '07:00' })
    const order = await as(dave)('bookings.create', { sessionId: clinic, playerIds: [mia, leo], method: 'venmo', requestId: 'req-ledger-incomplete-1' })
    await as(dave)('bookings.markSent', { bookingId: order.bookings[0].id, method: 'venmo' })
    const mixed = await ledger(dave)
    expect(mixed.pendingIncomplete).toBe(true)
    expect(mixed.pending).toEqual([expect.objectContaining({ ref: expect.any(String), kind: 'booking', amountCents: -9000 })])
    expect(mixed.pendingCount).toBe(1)
  })

  it('pay-later per-kid rows are complete, and later pages carry no pending and no incomplete flag', async () => {
    const f = await family()
    const { sessionIds: [sessionId] } = await f.lesson('Junior Clinic', { audience: 'juniors', priceCents: 4000, methods: ['card'], cardTiming: 'after_session' })
    const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia, f.leo], method: 'card', requestId: 'req-ledger-incomplete-2' })
    await db.query(`UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE order_id = $1`, [booked.order!.id])
    expect(await ledger(f.dave)).toMatchObject({ pendingCount: 2, pendingIncomplete: false })
    await db.query(`UPDATE bookings SET card_timing = 'at_booking' WHERE id = $1`, [booked.bookings[0].id])
    expect((await ledger(f.dave)).pendingIncomplete).toBe(true)
    expect(await ledger(f.dave, 'America/Los_Angeles', '2026-01')).toMatchObject({ pending: [], pendingCount: 0, pendingIncomplete: false })
  })
})

describe('what false does and does not mean', () => {
  it('provider before the pay window: the payer has an obligation and the provider has the same standalone booking as one early Got it row; false still only means no row was unmappable', async () => {
    const { coach, dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'venmo' })
    expect((await ledger(dave)).pending).toHaveLength(1)
    const early = await ledger(coach)
    expect(early).toMatchObject({ pendingCount: 1, pendingIncomplete: false })
    expect(early.pending[0]).toMatchObject({ kind: 'booking', side: 'receive', state: 'due' })
    expect(early.pending[0].actions.map((a) => a.key)).toEqual(['gotIt'])
  })

  it('a Completed-only cursor page is false with no pending even while an unmapped obligation exists', async () => {
    const { dave, mia, leo, lesson } = await family()
    const { sessionIds: [clinic] } = await lesson('Junior Clinic', { audience: 'juniors', priceCents: 4000 })
    const order = await as(dave)('bookings.create', { sessionId: clinic, playerIds: [mia, leo], method: 'venmo', requestId: 'req-ledger-cursor-1' })
    await as(dave)('bookings.markSent', { bookingId: order.bookings[0].id, method: 'venmo' })
    expect((await ledger(dave)).pendingIncomplete).toBe(true)
    expect(await ledger(dave, 'America/Los_Angeles', '2099-01')).toMatchObject({ pending: [], pendingCount: 0, pendingIncomplete: false })
    expect((await pendingWithInventory(db, dave)).omitted).toBe(2)
  })

  it('a payer hold can qualify as a shown row, so a held checkout is not an exclusion', async () => {
    const { dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'card' })
    expect(await ledger(dave)).toMatchObject({ pendingCount: 1, pendingIncomplete: false })
  })
})

describe('scoping of pending and completed rows', () => {
  it('Pending covers what a guardian or the booker owes; Completed covers only the actual payer', async () => {
    const { coach, dave, mia, leo, lesson } = await family()
    const eve = await makeUser('Eve Kim')
    const { sessionIds: [owed] } = await lesson('Private owed', { kind: 'private', capacity: 1 })
    const venmo = await as(dave)('bookings.create', { sessionId: owed, playerIds: [mia], method: 'venmo' })
    await startSession(owed)
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1`, [venmo.booking.id, eve.userId])
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ ref: venmo.booking.id, side: 'pay', amountCents: -9000 })])
    expect((await ledger(eve)).pending).toEqual([expect.objectContaining({ ref: venmo.booking.id, side: 'pay' })])
    const { sessionIds: [paidSession] } = await lesson('Private paid', { kind: 'private', capacity: 1, startTime: '07:00' })
    const card = await as(dave)('bookings.create', { sessionId: paidSession, playerIds: [leo], method: 'card' })
    await payCheckout(card.checkoutUrl)
    await db.query(`UPDATE payments SET payer_user_id = $2 WHERE booking_id = $1`, [card.booking.id, eve.userId])
    expect(completedRows(await ledger(dave))).toEqual([])
    expect(completedRows(await ledger(eve))).toEqual([expect.objectContaining({ side: 'pay', state: 'paid' })])
    expect(completedRows(await ledger(coach))).toEqual([expect.objectContaining({ side: 'receive', person: 'Eve' })])
  })

  it('a held card checkout shows for the payer only, as one To pay row with the card fee, and disappears when the hold ends', async () => {
    const { coach, dave, mia, leo, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Junior Clinic', { audience: 'juniors', priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [mia, leo], method: 'card', requestId: 'req-ledger-held-1' })
    expect(booked.bookings.map((b) => b.status)).toEqual(['held', 'held'])
    expect((await ledger(dave)).pending).toEqual([expect.objectContaining({ kind: 'order', side: 'pay', state: 'due', label: 'To pay (includes ' + formatMoney(processingFeeCents(8000)) + ' card fee)', amountCents: -(8000 + processingFeeCents(8000)) })])
    expect((await ledger(coach)).pending).toEqual([])
    await db.query(`UPDATE bookings SET hold_expires_at = now() - interval '1 minute' WHERE order_id = $1`, [booked.order!.id])
    expect((await ledger(dave)).pending).toEqual([])
  })

  it('the Money pending count is its own count: a cash lesson still to be paid at the court is pending on Money and not a To do', async () => {
    const { dave, mia, lesson } = await family()
    const { sessionIds: [sessionId] } = await lesson('Private lesson', { kind: 'private', capacity: 1 })
    await as(dave)('bookings.create', { sessionId, playerIds: [mia], method: 'cash' })
    expect((await ledger(dave)).pendingCount).toBe(1)
    expect((await as(dave)('todo.list', {})).badge).toBe(0)
  })
})

describe('paging never skips or silently cuts a month', () => {
  async function receipts(spec: [string, number][]) {
    const f = await family()
    let i = 0
    for (const [at, count] of spec) {
      for (let n = 0; n < count; n++) {
        const { sessionIds: [sessionId] } = await f.lesson(`Lesson ${i}`, { kind: 'private', capacity: 1, startTime: `${String(6 + (i % 14)).padStart(2, '0')}:00`, startDate: daysFromToday(3 + Math.floor(i / 14)) })
        const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia], method: 'cash' })
        await as(f.coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'cash' })
        await db.query(`UPDATE outside_receipts SET received_at = $2 WHERE booking_id = $1`, [booked.booking.id, at])
        i++
      }
    }
    return f
  }

  it('with a source at its row cap, each page holds only whole months and the pages together hold every row once', async () => {
    const { dave } = await receipts([['2026-12-02T18:00:00Z', 3], ['2026-11-10T18:00:00Z', 3], ['2026-10-10T18:00:00Z', 3]])
    const pages: { month: string; ids: string[] }[][] = []
    let before: string | null = null
    for (let guard = 0; guard < 6; guard++) {
      const page = await moneyLedger(db, dave, { timezone: 'UTC', before }, { eventCap: 4 })
      pages.push(page.completed.map((m) => ({ month: m.month, ids: m.rows.map((r) => r.id) })))
      expect(page.pendingIncomplete).toBe(false)
      if (!page.nextBefore) break
      before = page.nextBefore
    }
    expect(pages.map((p) => p.map((m) => m.month))).toEqual([['2026-12'], ['2026-11'], ['2026-10']])
    const all = pages.flat().flatMap((m) => m.ids)
    expect(all).toHaveLength(9)
    expect(new Set(all).size).toBe(9)
    const uncapped = await moneyLedger(db, dave, { timezone: 'UTC' })
    expect(uncapped.completed.map((m) => [m.month, m.rows.length])).toEqual([['2026-12', 3], ['2026-11', 3], ['2026-10', 3]])
  })

  it('rows with the same time stay together on one page, in id order, even when the cap cuts through them', async () => {
    const { dave } = await receipts([['2026-12-02T18:00:00Z', 3], ['2026-11-10T18:00:00Z', 3]])
    await db.query(`UPDATE outside_receipts SET received_at = '2026-11-10T18:00:00Z' WHERE received_at < '2026-12-01T00:00:00Z'`)
    const first = await moneyLedger(db, dave, { timezone: 'UTC' }, { eventCap: 4 })
    expect(first.completed.map((m) => m.month)).toEqual(['2026-12'])
    const second = await moneyLedger(db, dave, { timezone: 'UTC', before: first.nextBefore }, { eventCap: 4 })
    expect(second.completed.map((m) => [m.month, m.rows.length])).toEqual([['2026-11', 3]])
    expect(second.completed[0].rows.map((r) => r.id)).toEqual([...second.completed[0].rows.map((r) => r.id)].sort())
    expect(second.nextBefore).toBeNull()
  })

  it('a single month bigger than the cap is refused loudly instead of being cut', async () => {
    const { dave } = await receipts([['2026-12-02T18:00:00Z', 3]])
    await expect(moneyLedger(db, dave, { timezone: 'UTC' }, { eventCap: 2 })).rejects.toMatchObject({ code: 'unavailable', details: { reason: 'ledger_month_too_large' } })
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
