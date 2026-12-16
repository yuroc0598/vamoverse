import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const TABLES = ['bookings', 'event_registrations', 'orders', 'payments', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications', 'payment_reminders']
const businessSnapshot = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))
const ledger = (who: Actor, before: string | null = null) => as(who)('money.ledger', { timezone: 'America/Los_Angeles', before })
const pending = async (who: Actor) => (await ledger(who)).pending

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null, ...over,
  })).sessionIds[0]
  const camp = async (methods: string[] = ['venmo']) => {
    const startDate = daysFromToday(10)
    const made = await as(coach)('events.create', {
      title: 'Winter Junior Camp', audience: 'juniors', methods, capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
    return { eventId: made.event.id, optionId }
  }
  return { coach, dave, noah, leo, lesson, camp }
}

const keys = (actions: { key: string }[]) => actions.map((a) => a.key)

describe('pending rows carry only the actions their existing commands allow, with their exact scope', () => {
  it('standalone Venmo lesson owed: payer gets I paid on that booking; coach gets Got it and Remind on that booking; pages are the lesson pages', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    const [mine] = await pending(dave)
    expect(mine).toMatchObject({ kind: 'booking', ref: booked.booking.id, side: 'pay', destination: { kind: 'lesson', path: `/b/${booked.booking.id}` } })
    expect(mine.actions).toEqual([{ key: 'iPaid', command: 'bookings.markSent', input: { bookingId: booked.booking.id }, methods: ['venmo'] }])
    const [theirs] = await pending(coach)
    expect(theirs).toMatchObject({ kind: 'booking', ref: booked.booking.id, side: 'receive', destination: { kind: 'lesson', path: `/sessions/${sessionId}` } })
    expect(theirs.actions).toEqual([
      { key: 'gotIt', command: 'bookings.markPaid', input: { bookingId: booked.booking.id }, methods: ['venmo'], defaultMethod: 'venmo', confirm: expect.stringContaining('Noah') },
      { key: 'remind', command: 'money.remind', input: { bookingId: booked.booking.id } },
    ])
  })

  it('after “I paid”: the payer has no action (no second claim, no Pay), the coach keeps Got it without a confirm and can Remind without clearing the claim', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    const [mine] = await pending(dave)
    expect(mine).toMatchObject({ state: 'sent', actions: [], destination: { path: `/b/${booked.booking.id}` } })
    const [theirs] = await pending(coach)
    expect(keys(theirs.actions)).toEqual(['gotIt', 'remind'])
    expect(theirs.actions[0]).toEqual({ key: 'gotIt', command: 'bookings.markPaid', input: { bookingId: booked.booking.id }, confirm: null })
    expect(theirs.actions[1]).toMatchObject({ command: 'money.remind', input: { bookingId: booked.booking.id } })
    await as(coach)('money.remind', { bookingId: booked.booking.id })
    const claim = await db.query<{ sent_at: Date | null; sent_method: string | null; not_received_at: Date | null }>(`SELECT sent_at, sent_method, not_received_at FROM bookings WHERE id = $1`, [booked.booking.id])
    expect(claim[0].sent_at).toBeInstanceOf(Date)
    expect(claim[0]).toMatchObject({ sent_method: 'venmo', not_received_at: null })
    const notice = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'`, [dave.userId])
    expect(notice).toHaveLength(1)
    expect(notice[0].body).toMatch(/Please check your payment to .+\./)
    expect(notice[0].body).not.toContain('Please pay')
    expect(keys((await pending(coach))[0].actions)).toEqual(['gotIt'])
  })

  it('cash lesson: no I paid for the payer (nothing to send), Got it with cash and Remind for the coach', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson({ methods: ['cash'] })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'cash' })
    await startSession(sessionId)
    expect((await pending(dave))[0].actions).toEqual([])
    const [theirs] = await pending(coach)
    expect(theirs.actions[0]).toMatchObject({ key: 'gotIt', command: 'bookings.markPaid', input: { bookingId: booked.booking.id }, methods: ['cash'], defaultMethod: 'cash' })
    expect(keys(theirs.actions)).toEqual(['gotIt', 'remind'])
  })

  it('declined card with Venmo also accepted: the payer gets Pay (the booking’s own balance) and I paid; the coach gets Got it and Remind', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson({ methods: ['card', 'venmo'], cardTiming: 'at_booking' })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'card' })
    await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL, charge_failed_at = now() WHERE id = $1`, [booked.booking.id])
    await startSession(sessionId)
    const [mine] = await pending(dave)
    expect(mine).toMatchObject({ state: 'failed' })
    expect(mine.actions).toEqual([
      { key: 'pay', command: 'bookings.payBalance', input: { bookingId: booked.booking.id } },
      { key: 'iPaid', command: 'bookings.markSent', input: { bookingId: booked.booking.id }, methods: ['venmo'] },
    ])
    const [theirs] = await pending(coach)
    expect(keys(theirs.actions)).toEqual(['gotIt', 'remind'])
    expect(theirs.actions[0].methods).toEqual(['venmo'])
  })

  it('Remind goes away inside the 24 hour window and comes back after it', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    await as(coach)('money.remind', { bookingId: booked.booking.id })
    expect(keys((await pending(coach))[0].actions)).toEqual(['gotIt'])
    await db.query(`UPDATE payment_reminders SET sent_at = sent_at - interval '25 hours' WHERE booking_id = $1`, [booked.booking.id])
    expect(keys((await pending(coach))[0].actions)).toEqual(['gotIt', 'remind'])
  })
})

describe('method choices come from what the payee actually takes for that booking', () => {
  it('Venmo and Zelle both accepted and set up: both are offered; Zelle only accepted but not set up: not offered', async () => {
    const { dave, noah, lesson, coach } = await world()
    const both = await lesson({ methods: ['venmo', 'zelle'] })
    await as(dave)('bookings.create', { sessionId: both, playerIds: [noah], method: 'venmo' })
    await startSession(both)
    expect((await pending(dave))[0].actions[0]).toMatchObject({ key: 'iPaid', methods: ['venmo', 'zelle'] })
    await db.query(`UPDATE providers SET zelle_contact = NULL, zelle_qr = NULL WHERE id = $1`, [coach.providerId])
    expect((await pending(dave))[0].actions[0]).toMatchObject({ key: 'iPaid', methods: ['venmo'] })
  })
})

describe('whole orders: one row, the exact order command, payer or manager authority, no member action, no child link', () => {
  async function twoKidOrder(started = true) {
    const w = await world()
    const sessionId = await w.lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const booked = await as(w.dave)('bookings.create', { sessionId, playerIds: [w.noah, w.leo], method: 'venmo', requestId: 'req-ledger-actions-1' })
    if (started) await startSession(sessionId)
    return { ...w, sessionId, booked, orderId: booked.order!.id }
  }

  it('a due shared lesson order offers one exact Got it and one reminder to its coach', async () => {
    const { coach, dave, orderId, sessionId } = await twoKidOrder()
    const other = await makeProvider('Other coach')
    const mine = await pending(dave)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ kind: 'order', ref: orderId, destination: null })
    expect(mine[0].actions).toEqual([{ key: 'iPaid', command: 'orders.markSent', input: { orderId }, methods: ['venmo'] }])
    const theirs = await pending(coach)
    expect(theirs).toHaveLength(1)
    expect(theirs[0]).toMatchObject({ kind: 'order', ref: orderId, destination: { kind: 'lesson', path: `/sessions/${sessionId}` } })
    expect(theirs[0].actions).toEqual([
      expect.objectContaining({ key: 'gotIt', command: 'orders.markPaid', input: { orderId, ledgerSnapshot: expect.stringMatching(/^[a-f0-9]{64}$/) } }),
      { key: 'remind', command: 'money.remind', input: { orderId } },
    ])
    expect(await pending(other)).toEqual([])
    const before = await businessSnapshot()
    await expect(as(other)('money.remind', { orderId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(other)('orders.markPaid', { orderId, method: 'venmo' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(coach)('money.remind', { orderId, bookingId: 'other' } as never)).rejects.toMatchObject({ code: 'bad_request' })
    expect(await businessSnapshot()).toBe(before)
    await as(coach)('money.remind', { orderId })
    const notices = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'`, [dave.userId])
    expect(notices).toEqual([{ body: 'Noah and Leo · $80.' }])
    expect((await pending(coach))[0].actions.map((a) => a.key)).toEqual(['gotIt'])
    await expect(as(coach)('money.remind', { orderId })).rejects.toMatchObject({ details: { reason: 'reminded_today' } })
  })

  it('member order follows the booking arrangement, not insertion luck: reversed player order reminds reversed', async () => {
    const w = await world()
    const sessionId = await w.lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const booked = await as(w.dave)('bookings.create', { sessionId, playerIds: [w.leo, w.noah], method: 'venmo', requestId: 'req-ledger-actions-rev' })
    await startSession(sessionId)
    await as(w.coach)('money.remind', { orderId: booked.order!.id })
    const notices = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'`, [w.dave.userId])
    expect(notices).toEqual([{ body: 'Leo and Noah · $80.' }])
  })

  it('rejects a changed total without settling or closing a checkout, then accepts a fresh confirmation', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const sessionId = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, methods: ['venmo', 'card'] })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'venmo', requestId: 'req-money-stale-amount' })
    const orderId = booked.order!.id
    await as(dave)('orders.payByCard', { orderId })
    const [displayed] = await pending(coach)
    expect(displayed.amountCents).toBe(8000)
    expect(keys(displayed.actions)).toEqual(['gotIt'])
    const old = { orderId, method: 'venmo' as const, ledgerSnapshot: displayed.actions[0].input.ledgerSnapshot }
    await db.query(`UPDATE bookings SET balance_due_cents = 3300 WHERE id = $1`, [booked.bookings[1].id])
    const before = await businessSnapshot()
    expect(await db.query(`SELECT id FROM payments WHERE order_id = $1 AND status = 'pending'`, [orderId])).toHaveLength(2)
    await expect(as(coach)('orders.markPaid', old)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'order_payment_changed' } })
    const foreignCoach = await makeProvider('Other coach')
    await expect(as(dave)('orders.markPaid', old)).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(foreignCoach)('orders.markPaid', old)).rejects.toMatchObject({ code: 'not_found' })
    expect(await businessSnapshot()).toBe(before)
    const [fresh] = await pending(coach)
    expect(fresh).toMatchObject({ amountCents: 7300, actions: [expect.objectContaining({ confirm: 'Mark the whole order paid ($73)?' })] })
    expect(fresh.actions[0].input.ledgerSnapshot).not.toBe(old.ledgerSnapshot)
    await as(coach)('orders.markPaid', { ...old, ledgerSnapshot: fresh.actions[0].input.ledgerSnapshot })
    expect(await pending(coach)).toEqual([])
    expect((await ledger(coach)).completed.flatMap((m) => m.rows)).toEqual([expect.objectContaining({ ref: orderId, amountCents: 7300, state: 'paid' })])
  })

  it('rejects a different owing member set even when the displayed total is unchanged', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const third = (await as(dave)('family.addJunior', { displayName: 'Third Junior', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const sessionId = await lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo, third], method: 'venmo', requestId: 'req-money-stale-members' })
    const orderId = booked.order!.id
    const [, oldMember, newMember] = booked.bookings
    await as(coach)('bookings.cancel', { bookingId: newMember.id })
    const [displayed] = await pending(coach)
    expect(displayed.amountCents).toBe(8000)
    const old = { orderId, method: 'venmo' as const, ledgerSnapshot: displayed.actions[0].input.ledgerSnapshot }
    await as(coach)('bookings.cancel', { bookingId: oldMember.id })
    await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'due' WHERE id = $1`, [newMember.id])
    const before = await businessSnapshot()
    const [fresh] = await pending(coach)
    expect(fresh.amountCents).toBe(displayed.amountCents)
    expect(fresh.actions[0].input.ledgerSnapshot).not.toBe(old.ledgerSnapshot)
    await expect(as(coach)('orders.markPaid', old)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'order_payment_changed' } })
    expect(await businessSnapshot()).toBe(before)
    await as(coach)('orders.markPaid', { ...old, ledgerSnapshot: fresh.actions[0].input.ledgerSnapshot })
    expect(await db.query(`SELECT booking_id FROM outside_receipts WHERE booking_id IN ($1, $2)`, [oldMember.id, newMember.id])).toEqual([{ booking_id: newMember.id }])
  })

  it('cancelling one member does not turn a shared order into a per-member Money action', async () => {
    const { coach, dave, orderId, booked, sessionId } = await twoKidOrder(false)
    await as(coach)('bookings.cancel', { bookingId: booked.bookings[0].id })
    await startSession(sessionId)
    const rows = await pending(coach)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'order', ref: orderId, amountCents: 4000, actions: [
      expect.objectContaining({ key: 'gotIt', command: 'orders.markPaid', input: { orderId, ledgerSnapshot: expect.stringMatching(/^[a-f0-9]{64}$/) } }),
      { key: 'remind', command: 'money.remind', input: { orderId } },
    ] })
    expect((await pending(dave))[0]).toMatchObject({ kind: 'order', ref: orderId, amountCents: -4000 })
  })

  it('that session page really holds the whole order for the coach: the roster of the destination lists both members', async () => {
    const { coach, orderId, sessionId, booked } = await twoKidOrder()
    const [row] = await pending(coach)
    expect(row.destination?.path).toBe(`/sessions/${sessionId}`)
    const roster = await as(coach)('sessions.roster', { sessionId })
    const members = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE order_id = $1`, [orderId])
    expect(roster.map((r) => r.bookingId).sort()).toEqual(members.map((m) => m.id).sort())
    expect(booked.bookings).toHaveLength(2)
  })

  it('an order whose members sit in different sessions (after a move) has no coach destination', async () => {
    const { coach, orderId, booked, lesson } = await twoKidOrder()
    const other = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, startDate: daysFromToday(6), startTime: '10:00' })
    await startSession(other)
    await db.query(`UPDATE bookings SET session_id = $2, offering_id = (SELECT offering_id FROM sessions WHERE id = $2) WHERE id = $1`, [booked.bookings[1].id, other])
    const [row] = await pending(coach)
    expect(row).toMatchObject({ kind: 'order', ref: orderId, destination: null })
  })

  it('a guardian who did not book the order sees the row but gets no order action (orders.* belongs to the booker); the booker keeps it', async () => {
    const { dave, orderId, booked } = await twoKidOrder()
    const eve = await makeUser('Eve Kim')
    await db.query(`UPDATE bookings SET booked_by_user_id = $2 WHERE order_id = $1`, [orderId, eve.userId])
    await db.query(`UPDATE orders SET payer_user_id = $2 WHERE id = $1`, [orderId, eve.userId])
    const guardian = await pending(dave)
    expect(guardian).toHaveLength(1)
    expect(guardian[0]).toMatchObject({ kind: 'order', ref: orderId, actions: [], destination: null })
    expect(keys((await pending(eve))[0].actions)).toEqual(['iPaid'])
    expect(booked.bookings).toHaveLength(2)
  })

  it('after the order claim, the payer has nothing to press and the coach has Got it on the same order', async () => {
    const { coach, dave, orderId } = await twoKidOrder()
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    expect((await pending(dave))[0]).toMatchObject({ state: 'sent', actions: [] })
    expect((await pending(coach))[0].actions).toEqual([
      expect.objectContaining({ key: 'gotIt', command: 'orders.markPaid', input: { orderId, ledgerSnapshot: expect.stringMatching(/^[a-f0-9]{64}$/) } }),
      expect.objectContaining({ key: 'remind', command: 'money.remind', input: { orderId } }),
    ])
    await as(coach)('money.remind', { orderId })
    const left = await db.query<{ sent_at: Date | null }>(`SELECT sent_at FROM bookings WHERE order_id = $1`, [orderId])
    expect(left.every((r) => r.sent_at instanceof Date)).toBe(true)
    const notice = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'`, [dave.userId])
    expect(notice[0].body).toContain('Please check your payment to')
    expect((await pending(coach))[0].actions.map((a) => a.key)).toEqual(['gotIt'])
  })

  it('a partly claimed order maps to no row and no action: the existing view stays the source (pendingIncomplete true)', async () => {
    const { coach, dave, booked } = await twoKidOrder()
    await as(dave)('bookings.markSent', { bookingId: booked.bookings[0].id, method: 'venmo' })
    for (const who of [dave, coach]) {
      const l = await ledger(who)
      expect(l.pending).toEqual([])
      expect(l.pendingIncomplete).toBe(true)
    }
  })

  it('pay-later (card after the lesson) per-kid rows of an order carry no action and no destination: member commands would widen to the order', async () => {
    const w = await world()
    const sessionId = await w.lesson({ kind: 'group', capacity: 4, priceCents: 4000, methods: ['card'], cardTiming: 'after_session' })
    const booked = await as(w.dave)('bookings.create', { sessionId, playerIds: [w.noah, w.leo], method: 'card', requestId: 'req-ledger-actions-2' })
    await db.query(`UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE order_id = $1`, [booked.order!.id])
    const rows = await pending(w.dave)
    expect(rows).toHaveLength(2)
    for (const r of rows) expect(r).toMatchObject({ kind: 'booking', actions: [], destination: null })
  })

  it('a held order has no action and no destination (no order-scoped checkout or release exists); a single held booking has checkout and release', async () => {
    const w = await world()
    const sessionId = await w.lesson({ kind: 'group', capacity: 4, priceCents: 4000, methods: ['card'], cardTiming: 'at_booking' })
    await as(w.dave)('bookings.create', { sessionId, playerIds: [w.noah, w.leo], method: 'card', requestId: 'req-ledger-actions-3' })
    const rows = await pending(w.dave)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'order', actions: [], destination: null })
    const single = await w.lesson({ kind: 'private', capacity: 1, priceCents: 9000, methods: ['card'], cardTiming: 'at_booking', startDate: daysFromToday(6) })
    await as(w.dave)('bookings.create', { sessionId: single, playerIds: [w.noah], method: 'card' })
    const held = (await pending(w.dave)).find((r) => r.kind === 'booking')!
    expect(held.destination).toBeNull()
    expect(keys(held.actions)).toEqual(['checkout', 'letGo'])
  })
})

describe('camps', () => {
  it('single camp registration: payer I paid on that registration with its page, coach Got it and Remind with the event page', async () => {
    const { coach, dave, noah, camp } = await world()
    const c = await camp()
    const [day] = await db.query<{ id: string }>(
      `SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1`, [c.eventId])
    const dayPath = `/events/${c.eventId}/days/${day.id}`
    const signed = await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-ledger-camp-1', entries: [{ playerId: noah, optionId: c.optionId }] })
    const registrationId = signed.registrations[0].id
    const [mine] = await pending(dave)
    expect(mine).toMatchObject({ kind: 'registration', ref: registrationId, destination: { kind: 'event', path: `/r/${registrationId}` } })
    expect(mine.actions).toEqual([{ key: 'iPaid', command: 'events.markSent', input: { registrationId }, methods: ['venmo'] }])
    const [theirs] = await pending(coach)
    expect(theirs).toMatchObject({ kind: 'registration', ref: registrationId, destination: { kind: 'event', path: dayPath } })
    expect(theirs.actions).toEqual([
      { key: 'gotIt', command: 'events.markPaid', input: { registrationId }, methods: ['venmo'], defaultMethod: 'venmo', confirm: expect.stringContaining('Noah') },
      { key: 'remind', command: 'money.remind', input: { registrationId } },
    ])
  })

  it('a camp Money confirmation rechecks the exact registration total before writing receipts', async () => {
    const { coach, dave, noah, leo, camp } = await world()
    const c = await camp()
    const [day] = await db.query<{ id: string }>(
      `SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1`, [c.eventId])
    const dayPath = `/sessions/${day.id}`
    const signed = await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-camp-stale-amount', entries: [{ playerId: noah, optionId: c.optionId }, { playerId: leo, optionId: c.optionId }] })
    const orderId = signed.order!.id
    const [shown] = await pending(coach)
    const original = { orderId, method: 'venmo' as const, ledgerSnapshot: shown.actions[0].input.ledgerSnapshot }
    expect(shown.amountCents).toBe(48000)
    await db.query(`UPDATE event_registrations SET balance_due_cents = 21000 WHERE id = $1`, [signed.registrations[1].id])
    const before = await businessSnapshot()
    await expect(as(coach)('orders.markPaid', original)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'order_payment_changed' } })
    expect(await businessSnapshot()).toBe(before)
    const [fresh] = await pending(coach)
    expect(fresh.amountCents).toBe(45000)
    await as(coach)('orders.markPaid', { ...original, ledgerSnapshot: fresh.actions[0].input.ledgerSnapshot })
    expect(await pending(coach)).toEqual([])
    expect((await ledger(coach)).completed.flatMap((m) => m.rows)).toEqual([expect.objectContaining({ ref: orderId, amountCents: 45000, state: 'paid' })])
  })

  it('a due two-player camp order has exact coach actions and only the coach can open the camp from Money', async () => {
    const { coach, dave, noah, leo, camp } = await world()
    const c = await camp()
    const [day] = await db.query<{ id: string }>(
      `SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1`, [c.eventId])
    const signed = await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-ledger-camp-2', entries: [{ playerId: noah, optionId: c.optionId }, { playerId: leo, optionId: c.optionId }] })
    const orderId = signed.order!.id
    const [mine] = await pending(dave)
    expect(mine).toMatchObject({ kind: 'order', ref: orderId, destination: null })
    expect(mine.actions).toEqual([expect.objectContaining({ key: 'iPaid', command: 'orders.markSent', input: { orderId } })])
    const [theirs] = await pending(coach)
    expect(theirs).toMatchObject({ kind: 'order', ref: orderId, destination: { kind: 'event', path: `/events/${c.eventId}/days/${day.id}` } })
    expect(theirs.actions).toEqual([
      expect.objectContaining({ key: 'gotIt', command: 'orders.markPaid', input: { orderId, ledgerSnapshot: expect.stringMatching(/^[a-f0-9]{64}$/) } }),
      { key: 'remind', command: 'money.remind', input: { orderId } },
    ])
    await as(coach)('money.remind', { orderId })
    expect(await db.query(`SELECT id FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'`, [dave.userId])).toHaveLength(1)
    const listed = await as(coach)('events.registrations', { eventId: c.eventId })
    expect(JSON.stringify(listed)).toContain(signed.registrations[0].id)
    expect(JSON.stringify(listed)).toContain(signed.registrations[1].id)
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    expect((await pending(coach))[0].actions).toEqual([expect.objectContaining({ key: 'gotIt', command: 'orders.markPaid', input: { orderId, ledgerSnapshot: expect.stringMatching(/^[a-f0-9]{64}$/) }, confirm: null })])
  })
})

describe('the offered commands really are confined to the row they name (fake data, run once each)', () => {
  it('bookings.markSent from a single row claims that booking only; bookings.markPaid settles that booking only', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const [a, b] = [await lesson({ startTime: '08:00' }), await lesson({ startTime: '10:00' })]
    const first = await as(dave)('bookings.create', { sessionId: a, playerIds: [noah], method: 'venmo' })
    const second = await as(dave)('bookings.create', { sessionId: b, playerIds: [leo], method: 'venmo' })
    await startSession(a)
    await startSession(b)
    const action = (await pending(dave)).find((r) => r.ref === first.booking.id)!.actions.find((x) => x.key === 'iPaid')!
    await as(dave)(action.command as 'bookings.markSent', { ...(action.input as { bookingId: string }), method: action.methods![0] as 'venmo' })
    const claims = await db.query<{ id: string; sent: boolean }>(`SELECT id, sent_at IS NOT NULL AS sent FROM bookings ORDER BY id`)
    expect(Object.fromEntries(claims.map((c) => [c.id, c.sent]))).toEqual({ [first.booking.id]: true, [second.booking.id]: false })
    const got = (await pending(coach)).find((r) => r.ref === first.booking.id)!.actions.find((x) => x.key === 'gotIt')!
    await as(coach)(got.command as 'bookings.markPaid', { ...(got.input as { bookingId: string }), method: got.defaultMethod as 'venmo' })
    const states = await db.query<{ id: string; payment_status: string }>(`SELECT id, payment_status FROM bookings`)
    expect(Object.fromEntries(states.map((s) => [s.id, s.payment_status]))).toEqual({ [first.booking.id]: 'paid_external', [second.booking.id]: 'due' })
  })

  it('orders.markSent and orders.markPaid from the order row move every member together', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const sessionId = await lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'venmo', requestId: 'req-ledger-actions-4' })
    await startSession(sessionId)
    const send = (await pending(dave))[0].actions.find((a) => a.key === 'iPaid')!
    await as(dave)(send.command as 'orders.markSent', { orderId: booked.order!.id, method: send.methods![0] as 'venmo' })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings WHERE order_id = $1 AND sent_at IS NOT NULL`, [booked.order!.id]))[0].n).toBe(2)
    const got = (await pending(coach))[0].actions.find((a) => a.key === 'gotIt')!
    await as(coach)(got.command as 'orders.markPaid', { orderId: got.input.orderId, ledgerSnapshot: got.input.ledgerSnapshot, method: got.defaultMethod as 'venmo' })
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings WHERE order_id = $1 AND payment_status = 'paid_external'`, [booked.order!.id]))[0].n).toBe(2)
  })

  it('reading the ledger writes nothing', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    const before = await businessSnapshot()
    await ledger(dave)
    await ledger(coach)
    expect(await businessSnapshot()).toBe(before)
  })
})

describe('completed rows and later pages carry no actions', () => {
  it('a settled row has no destination; only the coach’s paid-outside receipt of one booking carries the fix actions, and the payer’s rows carry none', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'venmo' })
    for (const who of [dave, coach]) {
      const rows = (await ledger(who)).completed.flatMap((m) => m.rows)
      expect(rows.length).toBeGreaterThan(0)
      for (const r of rows) expect(r.destination).toBeNull()
    }
    for (const r of (await ledger(dave)).completed.flatMap((m) => m.rows)) expect(r.actions).toEqual([])
    const mine = (await ledger(coach)).completed.flatMap((m) => m.rows)
    expect(mine.flatMap((r) => r.actions.map((a) => a.key))).toEqual(['markNotPaid'])
  })
})

describe('offered descriptors against their real commands, and why the others are not offered', () => {
  it('before the pay window the coach has one early Got it row without Remind and the real Remind refuses; once the window is open the same row gains Remind and the real command accepts it', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    const early = await pending(coach)
    expect(early).toHaveLength(1)
    expect(early[0].actions.map((a) => a.key)).toEqual(['gotIt'])
    await expect(as(coach)('money.remind', { bookingId: booked.booking.id })).rejects.toMatchObject({ details: { reason: 'not_started' } })
    await startSession(sessionId)
    expect(await pending(coach)).toHaveLength(1)
    expect((await pending(coach))[0].id).toBe(early[0].id)
    const remind = (await pending(coach))[0].actions.find((a) => a.key === 'remind')!
    expect(remind).toEqual({ key: 'remind', command: 'money.remind', input: { bookingId: booked.booking.id } })
    await as(coach)('money.remind', remind.input as { bookingId: string })
    expect((await pending(coach))[0].actions.map((a) => a.key)).toEqual(['gotIt'])
    await expect(as(coach)('money.remind', remind.input as { bookingId: string })).rejects.toMatchObject({ details: { reason: 'reminded_today' } })
  })

  it('a registration Remind follows the same 24 hour rule as the real command', async () => {
    const { coach, dave, noah, camp } = await world()
    const c = await camp()
    const [day] = await db.query<{ id: string }>(
      `SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1`, [c.eventId])
    const dayPath = `/sessions/${day.id}`
    const signed = await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-ledger-remind-reg', entries: [{ playerId: noah, optionId: c.optionId }] })
    const registrationId = signed.registrations[0].id
    expect((await pending(coach))[0].actions.map((a) => a.key)).toEqual(['gotIt', 'remind'])
    await as(coach)('money.remind', { registrationId })
    expect((await pending(coach))[0].actions.map((a) => a.key)).toEqual(['gotIt'])
    await expect(as(coach)('money.remind', { registrationId })).rejects.toMatchObject({ details: { reason: 'reminded_today' } })
  })

  it('a member Pay command would pay the whole order, so no member Pay is offered: the order row carries the order command only', async () => {
    const { dave, noah, leo, lesson } = await world()
    const sessionId = await lesson({ kind: 'group', capacity: 4, priceCents: 4000, methods: ['card', 'venmo'], cardTiming: 'at_booking' })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'card', requestId: 'req-ledger-expand-1' })
    await db.query(`UPDATE payments SET status = 'canceled' WHERE booking_id = ANY($1)`, [booked.bookings.map((b) => b.id)])
    await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL, charge_failed_at = now() WHERE order_id = $1`, [booked.order!.id])
    await startSession(sessionId)
    const rows = await pending(dave)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'order', ref: booked.order!.id })
    expect(rows[0].actions.find((a) => a.key === 'pay')).toEqual({ key: 'pay', command: 'orders.payByCard', input: { orderId: booked.order!.id } })
    expect(rows[0].actions.some((a) => a.command === 'bookings.payBalance')).toBe(false)
    await as(dave)('bookings.payBalance', { bookingId: booked.bookings[0].id })
    const open = await db.query<{ booking_id: string }>(`SELECT booking_id FROM payments WHERE status = 'pending' AND booking_id = ANY($1)`, [booked.bookings.map((b) => b.id)])
    expect(new Set(open.map((p) => p.booking_id))).toEqual(new Set(booked.bookings.map((b) => b.id)))
  })

  it('a standalone failed card: the offered Pay command opens one payment for that booking only', async () => {
    const { dave, noah, leo, lesson } = await world()
    const [a, b] = [await lesson({ methods: ['card', 'venmo'], cardTiming: 'at_booking', startTime: '08:00' }), await lesson({ methods: ['card', 'venmo'], cardTiming: 'at_booking', startTime: '10:00' })]
    const first = await as(dave)('bookings.create', { sessionId: a, playerIds: [noah], method: 'card' })
    const second = await as(dave)('bookings.create', { sessionId: b, playerIds: [leo], method: 'card' })
    await db.query(`UPDATE payments SET status = 'canceled' WHERE booking_id = ANY($1)`, [[first.booking.id, second.booking.id]])
    await db.query(`UPDATE bookings SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL, charge_failed_at = now() WHERE id = ANY($1)`, [[first.booking.id, second.booking.id]])
    await startSession(a)
    await startSession(b)
    const pay = (await pending(dave)).find((r) => r.ref === first.booking.id)!.actions.find((x) => x.key === 'pay')!
    expect(pay).toEqual({ key: 'pay', command: 'bookings.payBalance', input: { bookingId: first.booking.id } })
    const done = await as(dave)('bookings.payBalance', pay.input as { bookingId: string })
    expect(typeof done.checkoutUrl).toBe('string')
    const open = await db.query<{ booking_id: string }>(`SELECT booking_id FROM payments WHERE status = 'pending' AND booking_id = ANY($1)`, [[first.booking.id, second.booking.id]])
    expect(open.map((p) => p.booking_id)).toEqual([first.booking.id])
  })

  it('a co-host who manages money is not a provider of the camp: no ledger row, and the existing Money summary shows nothing either', async () => {
    const { coach, dave, noah, camp } = await world()
    const c = await camp()
    const [day] = await db.query<{ id: string }>(
      `SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1`, [c.eventId])
    const dayPath = `/sessions/${day.id}`
    await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-ledger-cohost', entries: [{ playerId: noah, optionId: c.optionId }] })
    const cohost = await makeProvider('Beth Coach')
    await db.query(`INSERT INTO event_hosts (id, event_id, user_id, role, status) VALUES ('eho_cohost_1', $1, $2, 'cohost', 'accepted')`, [c.eventId, cohost.userId])
    expect(await pending(cohost)).toEqual([])
    expect((await as(cohost)('money.summary', { days: 30 })).owedEvents).toEqual([])
    expect((await pending(coach))).toHaveLength(1)
  })
})
