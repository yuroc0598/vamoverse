import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function family() {
  const dave = await makeUser('Dave Kim')
  const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${y - 11}-05-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  return { dave, noah, leo }
}

async function coachWithCamp(methods: string[]) {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const made = await as(coach)('events.create', {
    title: 'Winter Camp', audience: 'juniors', methods, capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 37500 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  return { coach, eventId: made.event.id, optionId: (await as(coach)('events.get', { eventId: made.event.id })).options[0].id }
}

describe('Money › You pay', () => {
  it('a two-kid order by Venmo is one To pay line for the total', async () => {
    const c = await coachWithCamp(['venmo'])
    const f = await family()
    await as(f.dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-two-kids-venmo', entries: [{ playerId: f.noah, optionId: c.optionId }, { playerId: f.leo, optionId: c.optionId }] })
    const toPay = await as(f.dave)('payments.toPay', {})
    expect(toPay).toMatchObject({ count: 1, totalCents: 75000, items: [{ playerName: 'Noah and Leo', title: 'Winter Camp · Whole camp', amountText: '$750' }] })
    const pay = (await as(f.dave)('todo.list', {})).cards.filter((card) => card.kind === 'pay')
    expect(pay).toHaveLength(1)
  })

  it('receipts: one per card order with both names, and Venmo the coach confirmed is there too', async () => {
    const c = await coachWithCamp(['card'])
    const f = await family()
    const signed = await as(f.dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'card', requestId: 'req-two-kids-card', entries: [{ playerId: f.noah, optionId: c.optionId }, { playerId: f.leo, optionId: c.optionId }] })
    await payCheckout(signed.checkoutUrl)
    const { sessionIds: [sessionId] } = await makeSeries(c.coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 6, methods: ['venmo'], priceCents: 3000, startDate: daysFromToday(4), startTime: '16:00', repeatWeekdays: null })
    const lesson = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.leo], method: 'venmo', requestId: 'req-leo-venmo' })
    await as(c.coach)('bookings.markPaid', { bookingId: lesson.bookings[0].id, method: 'venmo' })
    const { receipts } = await as(f.dave)('payments.mine', {})
    expect(receipts.map((r) => [r.title, r.how])).toEqual(expect.arrayContaining([['Winter Camp · Noah and Leo', 'Card'], ['Junior Clinic · Leo', 'Venmo']]))
    expect(receipts).toHaveLength(2)
    expect(receipts.find((r) => r.how === 'Card')!.amountCents).toBeGreaterThan(75000)
    expect(receipts.find((r) => r.how === 'Venmo')).toMatchObject({ amountText: '$30', link: `/b/${lesson.bookings[0].id}` })
  })
})

describe('people a coach has', () => {
  it('a tournament entrant becomes the coach’s client, like a camp sign-up', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const created = await as(coach)('events.create', {
      kind: 'match', title: 'Open', audience: 'adults', methods: ['venmo'], capacity: 32,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(15), startTime: '08:00', endTime: '18:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 0 },
      options: [{ label: 'Singles', priceCents: 6000, capacity: 16, division: { format: 'singles', gender: 'open', ageMin: null, ageMax: null, level: null } }],
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const optionId = (await as(coach)('events.get', { eventId: created.event.id })).options[0].id
    const maya = await makeUser('Maya Chen')
    await as(maya)('events.register', { eventId: created.event.id, optionId, playerId: maya.playerId!, photoConsent: true, method: 'venmo' } as never)
    expect(await db.query(`SELECT status FROM clients WHERE provider_id = $1 AND player_id = $2`, [coach.providerId, maya.playerId])).toEqual([{ status: 'active' }])
  })
})

describe('a coach’s move names the kid and the old time', () => {
  it('a kid’s lesson moved to another day reads with both dates, and the notice asks for an answer', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const f = await family()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Development', audience: 'juniors', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: daysFromToday(5), startTime: '15:30', repeatWeekdays: null })
    const { bookings: [booking] } = await as(f.dave)('bookings.create', { sessionId, playerIds: [f.leo], method: 'cash', requestId: 'req-leo-move-day' })
    await as(coach)('sessions.move', { sessionId, startTime: '16:30' })
    const sameDay = (await as(f.dave)('bookings.get', { bookingId: booking.id })).moveAsk!.text
    expect(sameDay).toMatch(/^Alex moved Leo’s Junior Development from [A-Z][a-z]{2} 3:30 to 4:30 PM\. Can you make it\?$/)
    expect((await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'session.moved'`, [f.dave.userId]))[0].body).toBe(`${sameDay} Tap to answer.`)
    await as(coach)('sessions.move', { sessionId, date: daysFromToday(6) })
    expect((await as(f.dave)('bookings.get', { bookingId: booking.id })).moveAsk!.text)
      .toMatch(/^Alex moved Leo’s Junior Development from [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, 3:30\s?PM to [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, 4:30\s?PM\. Can you make it\?$/)
  })
})
