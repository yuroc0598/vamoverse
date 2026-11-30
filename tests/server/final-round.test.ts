import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makePaidSeries, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const notes = (userId: string) => db.query<{ kind: string; title: string; body: string }>(`SELECT kind, title, body FROM notifications WHERE user_id = $1 ORDER BY created_at`, [userId])

describe('one save, one notice', () => {
  it('a time change and a dropped way to pay reach the family as one notice, and they can pick another way', async () => {
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const start = daysFromToday(3)
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Junior Squad', capacity: 6, methods: ['cash', 'venmo'], priceCents: 4000, startDate: start, startTime: '10:00', repeatWeekdays: [weekdayOf(start)], endDate: daysFromToday(30) })
    const nina = await makeUser('Nina Lopez')
    const { booking } = await as(nina)('bookings.create', { sessionId: sessionIds[0], method: 'venmo' })
    await as(coach)('offerings.update', { offeringId: offering.id, startTime: '09:00', methods: ['cash'] })
    const told = (await notes(nina.userId)).filter((n) => n.kind === 'session.moved')
    expect(told).toHaveLength(1)
    expect(told[0].title).toBe('Your group lessons with Alex Rivera are now on ' + ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][weekdayOf(start)] + ' at 9 AM.')
    expect(told[0].body).toContain('Alex no longer takes Venmo, so pay in cash.')
    expect(told[0].body.endsWith('Can’t make it? Cancel free from your booking.')).toBe(true)
    const detail = await as(nina)('bookings.get', { bookingId: booking.id })
    expect(detail.changeMethod).toMatchObject({ title: 'How will you pay?', options: [{ method: 'cash' }] })
    expect((await as(nina)('bookings.changeMethod', { bookingId: booking.id, method: 'cash' })).message).toBe('You’ll pay by Cash.')
    expect((await as(nina)('bookings.get', { bookingId: booking.id })).changeMethod).toBeNull()
  })
})

describe('claim answers and the family’s page', () => {
  it('a cancelled camp sign-up shows the check, then Yes tells the family, and No says so with a Message button', async () => {
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const camp = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['venmo'], capacity: 10,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 37500 }],
    } as never)
    await as(coach)('events.publish', { eventId: camp.event.id })
    const view = await as(coach)('events.get', { eventId: camp.event.id })
    const dave = await makeUser('Dave Kim')
    const signed = await as(dave)('events.register', { eventId: camp.event.id, optionId: view.options[0].id, playerId: dave.playerId!, photoConsent: true, method: 'venmo' })
    await as(dave)('events.markSent', { registrationId: signed.registration.id, method: 'venmo' })
    await as(dave)('events.cancelRegistration', { registrationId: signed.registration.id })
    const toAlex = (await notes(coach.userId)).filter((n) => n.kind === 'payment.claim_check')
    expect(toAlex).toEqual([{ kind: 'payment.claim_check', title: 'Dave Kim cancelled their Junior Camp sign-up', body: 'Dave says they sent $375 by Venmo. Did you get it? Answer on Money.' }])
    const page = await as(dave)('events.registration', { registrationId: signed.registration.id })
    expect(page.claimState).toMatchObject({ text: 'Alex is checking that your $375 arrived. If it did, Alex sends it back by Venmo.', messageLabel: null })
    const [check] = (await as(coach)('money.summary', {})).claimChecks!.rows
    await as(coach)('money.claimAnswer', { checkId: check.id, got: true })
    const got = (await notes(dave.userId)).find((n) => n.kind === 'payment.received')!
    expect(got.body).toBe('Alex got your $375 and will send it back by Venmo.')
  })

  it('after No, the lesson page explains it and offers to message the coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, methods: ['venmo'], priceCents: 4000, startDate: daysFromToday(5) })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await as(maya)('bookings.cancel', { bookingId: booking.id })
    const [check] = (await as(coach)('money.summary', {})).claimChecks!.rows
    await as(coach)('money.claimAnswer', { checkId: check.id, got: false })
    const detail = await as(maya)('bookings.get', { bookingId: booking.id })
    expect(detail.claimState).toMatchObject({ text: 'Alex didn’t get your $40, so there’s nothing to send back. If you did send it, message Alex.', messageLabel: 'Message Alex', providerId: coach.providerId })
  })
})

describe('series and card wording', () => {
  it('a cancelled date in the series says why', async () => {
    const coach = await makeProvider('Alex Rivera')
    const start = daysFromToday(3)
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Clinic', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: start, startTime: '17:00', repeatWeekdays: [weekdayOf(start)], endDate: daysFromToday(30) })
    await as(coach)('sessions.cancel', { sessionId: sessionIds[1], reason: 'Court closed for maintenance' })
    await as(await makeUser('Maya Chen'))('bookings.create', { sessionId: sessionIds[2], method: 'cash' })
    const gaps = (await as(coach)('offerings.get', { offeringId: offering.id })).gaps
    expect(gaps.map((g) => g.text)).toContainEqual(expect.stringMatching(/ · cancelled · Court closed for maintenance$/))
  })

  it('a single lesson inside the window is charged now; the save-card page lists charge dates', async () => {
    const { cardSetupText } = await import('@/server/modules/bookings/checkout')
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, signatureName: 'Dave Kim', consent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { slug: (await as(coach)('provider.settings', {})).slug, playerId: leo.id })
    const start = daysFromToday(4)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card'], cardTiming: 'at_booking', startDate: start, startTime: '19:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(start)], endDate: daysFromToday(25), playerId: leo.id, holidays: 'keep',
    } as never)
    const { requireBooking: getBooking } = await import('@/server/modules/bookings/engine')
    const { requireSession } = await import('@/server/modules/schedule/sessions')
    const b = (await getBooking(db, created.booking!.id))!
    const text = await cardSetupText(db, { ...b, cardTiming: 'day_before' }, await requireSession(db, b.sessionId))
    expect(text).toMatch(/^Save your card\. Nothing is charged now\. \$93\.00 \(\$90 \+ \$3 card fee\) is charged the day before each lesson \([A-Z][a-z]{2} [0-9]{1,2}.*\)\.$|^Save your card\. Nothing is charged now\. \$93 \(\$90 \+ \$3 card fee\) is charged the day before each lesson \([A-Z][a-z]{2} [0-9]{1,2}.*\)\.$/)
    const others = await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at OFFSET 1`, [created.offering.id])
    await db.query(`UPDATE bookings SET status = 'declined' WHERE id = ANY($1)`, [others.map((o) => o.id)])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '5 hours', ends_at = now() + interval '6 hours' WHERE id = $1`, [b.sessionId])
    const picker = (await as(dave)('bookings.get', { bookingId: b.id })).invite!.payOptions.find((o) => o.method === 'card')!
    expect(picker.timingText).toBe('Charged now')
  })

  it('a free cancel of a moved lesson tells the coach why it was free and what was refunded', async () => {
    const { coach, sessionIds: [sessionId] } = await makePaidSeries()
    const mia = await makeUser('Mia Kim')
    const booked = await as(mia)('bookings.create', { sessionId })
    await payCheckout(booked.checkoutUrl)
    await as(coach)('sessions.update', { sessionId, date: daysFromToday(5), startTime: '10:00' })
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [sessionId])
    await as(mia)('bookings.cancel', { bookingId: booked.booking.id })
    const n = (await notes(coach.userId)).find((x) => x.kind === 'booking.cancelled')!
    expect(n.body).toMatch(/\. Free because you moved it; \$41\.51 refunded to Mia’s card\.$/)
  })
})
