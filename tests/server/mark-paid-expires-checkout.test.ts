import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { getProcessor } from '@/server/modules/payments/processor'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function cardBooking() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo', 'card', 'cash'], cardTiming: 'at_booking' })
  const maya = await makeUser('Maya Chen')
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
  await db.query(`UPDATE bookings SET pay_method = 'card', card_timing = 'after_session', payment_status = 'failed' WHERE id = $1`, [booking.id])
  await as(maya)('bookings.payBalance', { bookingId: booking.id })
  const [page] = await db.query<{ sessionId: string }>(`SELECT checkout_session_id AS "sessionId" FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'`, [booking.id])
  return { coach, bookingId: booking.id, sessionId: page.sessionId }
}

async function cardRegistration() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const kid = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const made = await as(coach)('events.create', {
    title: 'Winter Junior Camp', audience: 'juniors', methods: ['card', 'cash', 'venmo'], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate: daysFromToday(10), endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
  const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-m3-camp', entries: [{ playerId: kid, optionId }] })
  await as(dave)('events.payBalance', { registrationId: signed.registrations[0].id })
  const [page] = await db.query<{ sessionId: string }>(`SELECT checkout_session_id AS "sessionId" FROM payments WHERE registration_id = $1 AND status = 'pending' AND mode = 'checkout'`, [signed.registrations[0].id])
  return { coach, registrationId: signed.registrations[0].id, sessionId: page.sessionId }
}

describe('M3: Got-it expires the open card page (build 79)', () => {
  it('bookings.markPaid cash expires the left-open card checkout', async () => {
    const { coach, bookingId, sessionId } = await cardBooking()
    expect(sessionId).toBeTruthy()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    await as(coach)('bookings.markPaid', { bookingId, method: 'cash' })
    expect(expire).toHaveBeenCalledWith(sessionId)
    expire.mockRestore()
  })

  it('events.markPaid cash expires the left-open card checkout', async () => {
    const { coach, registrationId, sessionId } = await cardRegistration()
    expect(sessionId).toBeTruthy()
    const expire = vi.spyOn(await getProcessor(), 'expireCheckout')
    await as(coach)('events.markPaid', { registrationId, method: 'cash' })
    expect(expire).toHaveBeenCalledWith(sessionId)
    expire.mockRestore()
  })
})
