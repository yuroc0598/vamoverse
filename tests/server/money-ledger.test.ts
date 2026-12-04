import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, startSession, answerClaimChecks, legacyNotReceived } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const kept = async (coach: ProviderActor) => {
  const m = await as(coach)('money.summary', {})
  return { collected: m.collectedCents, givenBack: m.refundedCents, kept: m.collectedCents - m.refundedCents }
}

async function coachWithVenmo(noShowFeePct = 25) {
  const coach = await makeProvider()
  await as(coach)('provider.update', { noShowFeePct })
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  return coach
}

async function startedLesson(coach: ProviderActor, method: 'cash' | 'venmo') {
  const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['cash', 'venmo'], priceCents: 10000, title: 'Private' })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId, method })
  await startSession(sessionId, 2)
  return { maya, bookingId: booking.id }
}

describe('money received outside the app never shrinks; money sent back is subtracted once', () => {
  it('a $100 lesson marked paid in cash, then a no-show with a 25% fee: the coach keeps $25', async () => {
    const coach = await coachWithVenmo(25)
    const { bookingId } = await startedLesson(coach, 'cash')
    await as(coach)('bookings.markPaid', { bookingId })
    await as(coach)('bookings.attendance', { bookingId, outcome: 'no_show' })
    await answerClaimChecks(coach)
    await as(coach)('bookings.refundSent', { bookingId })
    expect(await kept(coach)).toEqual({ collected: 10000, givenBack: 7500, kept: 2500 })
  })

  it('the same lesson with the fee waived: the coach keeps $0', async () => {
    const coach = await coachWithVenmo(25)
    const { bookingId } = await startedLesson(coach, 'cash')
    await as(coach)('bookings.markPaid', { bookingId })
    await as(coach)('bookings.attendance', { bookingId, outcome: 'no_show', waiveFee: true })
    await as(coach)('bookings.refundSent', { bookingId })
    expect(await kept(coach)).toEqual({ collected: 10000, givenBack: 10000, kept: 0 })
  })

  it('“I sent it” by Venmo, then a no-show with a 25% fee: the coach keeps $25', async () => {
    const coach = await coachWithVenmo(25)
    const { maya, bookingId } = await startedLesson(coach, 'venmo')
    await as(maya)('bookings.markSent', { bookingId, method: 'venmo' })
    await as(coach)('bookings.attendance', { bookingId, outcome: 'no_show' })
    await answerClaimChecks(coach)
    await as(coach)('bookings.refundSent', { bookingId })
    expect(await kept(coach)).toEqual({ collected: 10000, givenBack: 7500, kept: 2500 })
  })

  it('a $300 camp paid in cash with 1 of 3 days cancelled: the coach keeps $200, and the earlier receipt is not rewritten', async () => {
    const coach = await coachWithVenmo()
    const detail = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: daysFromToday(10), endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: detail.event.id })
    const view = await as(coach)('events.get', { eventId: detail.event.id })
    const leo = await makeUser('Leo Kim')
    const reg = await as(leo)('events.register', { eventId: detail.event.id, optionId: view.options[0].id, playerId: leo.playerId, photoConsent: true, method: 'cash' } as never)
    await as(coach)('events.markPaid', { registrationId: reg.registration.id })
    const receipt = (await db.query<{ amount: number }>(`SELECT amount_cents AS amount FROM outside_receipts`))[0]
    await as(coach)('events.cancelDay', { eventId: detail.event.id, dayId: view.days[2].id, reason: null })
    await as(coach)('events.refundSent', { registrationId: reg.registration.id })
    expect(await kept(coach)).toEqual({ collected: 30000, givenBack: 10000, kept: 20000 })
    expect((await db.query<{ amount: number }>(`SELECT amount_cents AS amount FROM outside_receipts`))[0]).toEqual(receipt)
  })

  it('“I sent it” $300 by Venmo, camp cancelled before it was marked paid, $300 sent back: the coach keeps $0', async () => {
    const coach = await coachWithVenmo()
    const detail = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['venmo'], capacity: 10,
      schedule: { startDate: daysFromToday(10), endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: detail.event.id })
    const view = await as(coach)('events.get', { eventId: detail.event.id })
    const leo = await makeUser('Leo Kim')
    const reg = await as(leo)('events.register', { eventId: detail.event.id, optionId: view.options[0].id, playerId: leo.playerId, photoConsent: true, method: 'venmo' } as never)
    await as(leo)('events.markSent', { registrationId: reg.registration.id, method: 'venmo' })
    await as(coach)('events.cancel', { eventId: detail.event.id, reason: null })
    expect((await kept(coach)).collected).toBe(0)
    await answerClaimChecks(coach)
    await as(coach)('events.refundSent', { registrationId: reg.registration.id })
    expect(await kept(coach)).toEqual({ collected: 30000, givenBack: 30000, kept: 0 })
  })
})

describe('Not received undoes a claimed receipt', () => {
  it('“I sent it” $300, a day cancelled, Not received, then $200 marked paid in cash: the coach has $200', async () => {
    const coach = await coachWithVenmo()
    const detail = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['venmo', 'cash'], capacity: 10,
      schedule: { startDate: daysFromToday(10), endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: detail.event.id })
    const view = await as(coach)('events.get', { eventId: detail.event.id })
    const leo = await makeUser('Leo Kim')
    const reg = await as(leo)('events.register', { eventId: detail.event.id, optionId: view.options[0].id, playerId: leo.playerId, photoConsent: true, method: 'venmo' } as never)
    await as(leo)('events.markSent', { registrationId: reg.registration.id, method: 'venmo' })
    await as(coach)('events.cancelDay', { eventId: detail.event.id, dayId: view.days[0].id, reason: null })
    expect((await kept(coach)).collected).toBe(0)
    await legacyNotReceived({ registrationId: reg.registration.id })
    expect(await kept(coach)).toEqual({ collected: 0, givenBack: 0, kept: 0 })
    expect((await db.query<{ n: number }>(`SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts`))[0].n).toBe(0)
    await as(coach)('events.markPaid', { registrationId: reg.registration.id })
    expect(await kept(coach)).toEqual({ collected: 20000, givenBack: 0, kept: 20000 })
  })
})
