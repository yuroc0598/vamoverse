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
const snapshot = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))
const ledger = (who: Actor) => as(who)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
const completed = async (who: Actor) => (await ledger(who)).completed.flatMap((m) => m.rows)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo, ava] = [await kid('Noah Kim'), await kid('Leo Kim'), await kid('Ava Kim')]
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo', 'zelle', 'cash'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null, ...over,
  })).sessionIds[0]
  const camp = async () => {
    const startDate = daysFromToday(10)
    const made = await as(coach)('events.create', {
      title: 'Winter Camp', audience: 'juniors', methods: ['venmo', 'cash'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    return { eventId: made.event.id, optionId: (await as(coach)('events.get', { eventId: made.event.id })).options[0].id }
  }
  return { coach, dave, noah, leo, ava, lesson, camp }
}

describe('fix paid is offered on a Completed outside receipt of exactly one booking or registration, from the existing paid-outside rules', () => {
  it('a booking marked paid: change (the other ways) and not-paid (with its confirmation), equal to the legacy fix; the real commands change only that booking', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const first = await lesson({ startTime: '08:00' })
    const second = await lesson({ startTime: '11:00' })
    const a = await as(dave)('bookings.create', { sessionId: first, playerIds: [noah], method: 'venmo' })
    const b = await as(dave)('bookings.create', { sessionId: second, playerIds: [leo], method: 'venmo' })
    await startSession(first)
    await startSession(second)
    await as(coach)('bookings.markPaid', { bookingId: a.booking.id, method: 'cash' })
    await as(coach)('bookings.markPaid', { bookingId: b.booking.id, method: 'cash' })
    const rows = (await completed(coach)).filter((r) => r.id.startsWith('outside:booking'))
    const row = rows.find((r) => r.ref === a.booking.id)!
    const legacy = (await as(coach)('money.summary', { days: 30 })).rows.find((r) => r.fix && 'bookingId' in r.fix.target && r.fix.target.bookingId === a.booking.id)!.fix!
    expect(row.actions).toEqual([
      { key: 'changePaid', command: 'bookings.changePaid', input: { bookingId: a.booking.id }, methods: legacy.methods.filter((m) => m !== legacy.current) },
      { key: 'markNotPaid', command: 'bookings.markNotPaid', input: { bookingId: a.booking.id }, confirm: legacy.notPaidConfirm },
    ])
    expect(legacy.current).toBe('cash')
    expect(row.actions[0].methods).toEqual(['venmo', 'zelle'])
    await as(coach)('bookings.changePaid', { ...(row.actions[0].input as { bookingId: string }), method: 'zelle' })
    const methods = await db.query<{ id: string; pay_method: string; payment_status: string }>(`SELECT id, pay_method, payment_status FROM bookings ORDER BY id`)
    expect(Object.fromEntries(methods.map((m) => [m.id, `${m.pay_method}:${m.payment_status}`]))).toEqual({ [a.booking.id]: 'zelle:paid_external', [b.booking.id]: 'cash:paid_external' })
    await as(coach)('bookings.markNotPaid', row.actions[1].input as { bookingId: string })
    const after = await db.query<{ id: string; payment_status: string }>(`SELECT id, payment_status FROM bookings ORDER BY id`)
    expect(Object.fromEntries(after.map((m) => [m.id, m.payment_status]))).toEqual({ [a.booking.id]: 'due', [b.booking.id]: 'paid_external' })
    expect((await completed(coach)).some((r) => r.id.startsWith('outside:booking') && r.ref === a.booking.id)).toBe(false)
  })

  it('a camp registration marked paid: events.changePaid and events.markNotPaid on that registration', async () => {
    const { coach, dave, noah, camp } = await world()
    const c = await camp()
    const signed = await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-fix-reg-1', entries: [{ playerId: noah, optionId: c.optionId }] })
    const id = signed.registrations[0].id
    await as(coach)('events.markPaid', { registrationId: id, method: 'cash' })
    const row = (await completed(coach)).find((r) => r.id.startsWith('outside:registration'))!
    const legacy = (await as(coach)('money.summary', { days: 30 })).rows.find((r) => r.fix && 'registrationId' in r.fix.target)!.fix!
    expect(row.actions).toEqual([
      { key: 'changePaid', command: 'events.changePaid', input: { registrationId: id }, methods: ['venmo'] },
      { key: 'markNotPaid', command: 'events.markNotPaid', input: { registrationId: id }, confirm: legacy.notPaidConfirm },
    ])
    await as(coach)('events.changePaid', { registrationId: id, method: 'venmo' })
    expect((await db.query<{ pay_method: string }>(`SELECT pay_method FROM event_registrations WHERE id = $1`, [id]))[0].pay_method).toBe('venmo')
    await as(coach)('events.markNotPaid', { registrationId: id })
    expect((await db.query<{ payment_status: string }>(`SELECT payment_status FROM event_registrations WHERE id = $1`, [id]))[0].payment_status).toBe('due')
  })

  it('an order paid in one go has no fix on its aggregated row (the legacy fixes are per member); a refund due and the payer side have none', async () => {
    const { coach, dave, noah, leo, ava, lesson } = await world()
    const group = await lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const order = await as(dave)('bookings.create', { sessionId: group, playerIds: [noah, leo], method: 'venmo', requestId: 'req-fix-order-1' })
    const solo = await lesson({ startTime: '12:00' })
    const single = await as(dave)('bookings.create', { sessionId: solo, playerIds: [ava], method: 'venmo' })
    await startSession(group)
    await startSession(solo)
    await as(dave)('orders.markSent', { orderId: order.order!.id, method: 'venmo' })
    await as(coach)('orders.markPaid', { orderId: order.order!.id, method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: single.booking.id, method: 'cash' })
    const rows = await completed(coach)
    const orderRow = rows.find((r) => r.id.startsWith('outside:order'))!
    expect(orderRow.actions).toEqual([])
    const legacy = (await as(coach)('money.summary', { days: 30 })).rows.filter((r) => r.fix)
    expect(legacy.length).toBe(3)
    expect(rows.find((r) => r.ref === single.booking.id && r.side === 'receive')!.actions.map((a) => a.key)).toEqual(['changePaid', 'markNotPaid'])
    await db.query(`INSERT INTO refunds_due (id, provider_id, booking_id, amount_cents, method, reason) VALUES ('rfd_fix_1', $1, $2, 4500, 'venmo', 'Lesson cancelled')`, [coach.providerId, single.booking.id])
    expect((await completed(coach)).find((r) => r.id.startsWith('outside:booking') && r.ref === single.booking.id && r.side === 'receive')!.actions).toEqual([])
    expect((await as(coach)('money.summary', { days: 30 })).rows.filter((r) => r.fix && 'bookingId' in r.fix.target && r.fix.target.bookingId === single.booking.id)).toEqual([])
    for (const r of await completed(dave)) expect(r.actions, r.id).toEqual([])
  })

  it('reading writes nothing', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'cash' })
    const before = await snapshot()
    await ledger(coach)
    await ledger(dave)
    expect(await snapshot()).toBe(before)
  })

  it('receipt isolation: another coach sees no receipt row and the real commands refuse them with nothing changed; a co-host sees no row of the creator’s receipt and the real commands refuse them with nothing changed', async () => {
    const { coach, dave, noah, leo, lesson, camp } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    await as(coach)('bookings.markPaid', { bookingId: booked.booking.id, method: 'cash' })
    const c = await camp()
    const signed = await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-fix-iso-1', entries: [{ playerId: leo, optionId: c.optionId }] })
    const registrationId = signed.registrations[0].id
    await as(coach)('events.markPaid', { registrationId, method: 'cash' })
    const other = await makeProvider('Beth Coach')
    expect(await completed(other)).toEqual([])
    const before = await snapshot()
    await expect(as(other)('bookings.changePaid', { bookingId: booked.booking.id, method: 'zelle' })).rejects.toBeTruthy()
    await expect(as(other)('bookings.markNotPaid', { bookingId: booked.booking.id })).rejects.toBeTruthy()
    await expect(as(other)('events.changePaid', { registrationId, method: 'venmo' })).rejects.toBeTruthy()
    await expect(as(other)('events.markNotPaid', { registrationId })).rejects.toBeTruthy()
    expect(await snapshot()).toBe(before)
    const cohost = await makeProvider('Cam Cohost')
    await db.query(`INSERT INTO event_hosts (id, event_id, user_id, role, status) VALUES ('eho_fix_cohost', $1, $2, 'cohost', 'accepted')`, [c.eventId, cohost.userId])
    expect(await completed(cohost)).toEqual([])
    const beforeCohost = await snapshot()
    await expect(as(cohost)('events.markNotPaid', { registrationId })).rejects.toBeTruthy()
    await expect(as(cohost)('events.changePaid', { registrationId, method: 'venmo' })).rejects.toBeTruthy()
    expect(await snapshot()).toBe(beforeCohost)
    for (const r of await completed(dave)) expect(r.actions, r.id).toEqual([])
  })
})
