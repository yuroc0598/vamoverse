import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from './factories'
import { as } from './run'

const y = new Date().getUTCFullYear()
const TABLES = ['bookings', 'event_registrations', 'orders', 'payments', 'payment_refunds', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications', 'package_purchases']

export const world = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))

export async function family() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [mia, leo] = [await kid('Mia Kim'), await kid('Leo Kim')]
  return { coach, dave, mia, leo }
}

export async function lessonOrder(method: 'venmo' | 'card' = 'venmo') {
  const f = await family()
  const { sessionIds: [sessionId] } = await makeSeries(f.coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4, methods: ['card', 'venmo'], cardTiming: 'at_booking', priceCents: 4000, startDate: daysFromToday(5) })
  const booked = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.mia, f.leo], method, requestId: `req-claim-${method}` })
  return { ...f, sessionId, orderId: booked.order!.id, ids: booked.bookings.map((b) => b.id), booked }
}

export async function campOrder() {
  const f = await family()
  const made = await as(f.coach)('events.create', {
    title: 'Winter Junior Camp', audience: 'juniors', methods: ['card', 'venmo'], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
  } as never)
  await as(f.coach)('events.publish', { eventId: made.event.id })
  const optionId = (await as(f.coach)('events.get', { eventId: made.event.id })).options[0].id
  const signed = await as(f.dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-camp-claim', entries: [{ playerId: f.mia, optionId }, { playerId: f.leo, optionId }] })
  return { ...f, orderId: signed.order!.id, ids: signed.registrations.map((r) => r.id) }
}
