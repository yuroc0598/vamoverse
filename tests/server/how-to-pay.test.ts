import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import type { PayMethod } from '@/lib/pay-methods'
import { enqueuePaymentReminders, reminderTime } from '@/server/modules/bookings/owed'
import { enqueueRegistrationReminders } from '@/server/modules/events/signups'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, startSession, openPayWindow } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const VENMO_QR = 'https://venmo.com/code?user_id=3141592653589793238'
const ZELLE_QR = 'https://enroll.zellepay.com/qr-codes?data=eyJuYW1lIjoiQWxleCJ9'

const notes = (userId: string, kind: string) =>
  db.query<{ title: string; body: string; link: string }>(`SELECT title, body, link FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at`, [userId, kind])

async function coachWithEverything() {
  const coach = await makeProvider()
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis', zelleContact: 'alex@example.com' })
  await db.query(`UPDATE providers SET venmo_qr = $2, zelle_qr = $3 WHERE id = $1`, [coach.providerId, VENMO_QR, ZELLE_QR])
  return coach
}

async function venmoBooking(methods: PayMethod[] = ['card', 'venmo', 'zelle', 'cash']) {
  const coach = await coachWithEverything()
  const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Private lesson', kind: 'private', capacity: 1, priceCents: 6000, methods })
  const ravi = await makeUser('Ravi Patel')
  const { booking } = await as(ravi)('bookings.create', { sessionId, method: methods.includes('venmo') ? 'venmo' : methods[0] })
  await openPayWindow(sessionId)
  return { coach, ravi, sessionId, bookingId: booking.id }
}

describe('how to pay a coach directly (P3)', () => {
  it('shows every direct way the session takes once free cancelling ends, with links built for the amount', async () => {
    const { coach, ravi, bookingId } = await venmoBooking()
    const { howToPay } = await as(ravi)('bookings.get', { bookingId })
    const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric' })
      .format(new Date((await db.query<{ s: Date }>(`SELECT s.starts_at AS s FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1`, [bookingId]))[0].s))
    const note = `Private lesson ${day} – Ravi`
    expect(howToPay).toEqual({
      method: 'venmo', amountCents: 6000, amountText: '60.00', note, payeeName: 'Coach Alex',
      venmo: {
        handle: 'alex-rivera-tennis', qr: VENMO_QR,
        appUrl: `venmo://paycharge?txn=pay&recipients=alex-rivera-tennis&amount=60.00&note=${encodeURIComponent(note)}`,
        webUrl: `https://venmo.com/alex-rivera-tennis?txn=pay&amount=60.00&note=${encodeURIComponent(note)}`,
      },
      zelle: { qr: ZELLE_QR, contact: 'alex@example.com' },
      cash: true, sent: null, notReceivedAt: null, canMarkSent: true, sentLabel: 'I’ve sent it by Venmo', payNow: true,
    })
    expect((await as(coach)('bookings.get', { bookingId })).howToPay).toBeNull()
  })

  it('has nothing to mark as sent when cash is the only way (D1)', async () => {
    const { ravi, bookingId } = await venmoBooking(['cash'])
    const { howToPay } = await as(ravi)('bookings.get', { bookingId })
    expect(howToPay).toMatchObject({ method: 'cash', venmo: null, zelle: null, cash: true, canMarkSent: false })
    await expect(as(ravi)('bookings.markSent', { bookingId, method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'method_not_accepted', method: 'venmo' } })
  })

  it('puts the card first when a card payment failed, then the direct ways', async () => {
    const coach = await coachWithEverything()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'private', capacity: 1, priceCents: 9000, methods: ['card', 'zelle'], cardTiming: 'after_session' })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId, method: 'card' })
    await payCheckout(booked.checkoutUrl)
    await startSession(sessionId, 2)
    await db.query(`UPDATE bookings SET payment_status = 'failed' WHERE id = $1`, [booked.booking.id])
    const detail = await as(maya)('bookings.get', { bookingId: booked.booking.id })
    expect(detail.payByCard).toMatchObject({ amountCents: 9000 })
    expect(detail.howToPay).toMatchObject({ method: null, venmo: null, zelle: { qr: ZELLE_QR }, cash: false, canMarkSent: true })
  })

  it('is empty once nothing is owed', async () => {
    const { coach, ravi, bookingId } = await venmoBooking()
    await as(coach)('bookings.markPaid', { bookingId })
    expect((await as(ravi)('bookings.get', { bookingId })).howToPay).toBeNull()
    await expect(as(ravi)('bookings.markSent', { bookingId, method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
  })
})

describe('“I’ve sent it” and “Not received” on bookings (D6)', () => {
  it('tells the coach once, shows the claim on the roster and Money, and the coach can say it hasn’t arrived', async () => {
    const { coach, ravi, sessionId, bookingId } = await venmoBooking()
    const sent = await as(ravi)('bookings.markSent', { bookingId, method: 'zelle' })
    expect(sent.howToPay).toMatchObject({ sent: { method: 'zelle', amountCents: 6000 }, notReceivedAt: null, canMarkSent: false })
    await as(ravi)('bookings.markSent', { bookingId, method: 'venmo' })
    const told = await notes(coach.userId, 'payment.sent')
    expect(told).toEqual([expect.objectContaining({ title: 'Ravi Patel says they paid $60 by Zelle', link: `/sessions/${sessionId}` })])
    const [entry] = await as(coach)('sessions.roster', { sessionId })
    expect(entry).toMatchObject({ sentClaim: { method: 'zelle', amountCents: 6000 }, actions: { notReceived: true, markPaid: true } })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    const money = await as(coach)('money.summary', {})
    expect(money.owed).toHaveLength(0)
    expect(money.claims).toMatchObject({ title: 'Say they’ve paid · 1', rows: [{ bookingId, text: 'Says they sent $60 by Zelle', markPaidMethod: 'zelle' }] })
    expect(money.owedCents).toBe(0)
    expect(entry.owedCents).toBe(0)

    await expect(as(ravi)('bookings.notReceived', { bookingId })).rejects.toMatchObject({ code: 'forbidden' })
    await as(coach)('bookings.notReceived', { bookingId })
    const [back] = await notes(ravi.userId, 'payment.not_received')
    expect(back.title).toBe('Coach Alex hasn’t received your payment yet')
    expect(back.link).toMatch(new RegExp(`^/b/${bookingId}`))
    const after = (await as(ravi)('bookings.get', { bookingId })).howToPay
    expect(after).toMatchObject({ sent: null, canMarkSent: true })
    expect(after?.notReceivedAt).not.toBeNull()
    expect((await as(coach)('sessions.roster', { sessionId }))[0]).toMatchObject({ sentClaim: null, actions: { notReceived: false } })
    await expect(as(coach)('bookings.notReceived', { bookingId })).rejects.toMatchObject({ details: { reason: 'not_marked_sent' } })

    await as(ravi)('bookings.markSent', { bookingId, method: 'venmo' })
    expect((await as(ravi)('bookings.get', { bookingId })).howToPay).toMatchObject({ sent: { method: 'venmo' }, notReceivedAt: null })
    expect(await notes(coach.userId, 'payment.sent')).toHaveLength(2)
    await as(coach)('bookings.markPaid', { bookingId })
    expect((await db.query(`SELECT 1 FROM bookings WHERE id = $1 AND sent_at IS NULL AND not_received_at IS NULL`, [bookingId])).length).toBe(1)
  })

  it('pauses automatic reminders while a claim is open without using them up; after “Not received” the due one goes out', async () => {
    const { coach, ravi, sessionId, bookingId } = await venmoBooking()
    await startSession(sessionId, 30)
    const [{ endsAt }] = await db.query<{ endsAt: Date }>(`SELECT ends_at AS "endsAt" FROM sessions WHERE id = $1`, [sessionId])
    const tz = 'America/Los_Angeles'
    await as(ravi)('bookings.markSent', { bookingId, method: 'venmo' })
    expect(await enqueuePaymentReminders(db, new Date(reminderTime(endsAt, tz, 0).getTime() + 60_000))).toBe(0)
    expect(await db.query(`SELECT 1 FROM payment_reminders WHERE booking_id = $1`, [bookingId])).toHaveLength(0)
    await as(coach)('bookings.notReceived', { bookingId })
    expect(await enqueuePaymentReminders(db, new Date(reminderTime(endsAt, tz, 0).getTime() + 120_000))).toBe(1)
    expect(await enqueuePaymentReminders(db, new Date(reminderTime(endsAt, tz, 1).getTime() + 60_000))).toBe(1)
    expect(await notes(ravi.userId, 'payment.reminder')).toHaveLength(2)
  })
})

describe('“I’ve sent it” on event sign-ups', () => {
  async function camp() {
    const coach = await coachWithEverything()
    const start = daysFromToday(1)
    const created = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: ['venmo', 'cash'], capacity: 10,
      schedule: { startDate: start, endDate: daysFromToday(2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const maya = await makeUser('Maya Chen')
    const signed = await as(maya)('events.register', { eventId: created.event.id, optionId: created.options[0].id, playerId: maya.playerId!, photoConsent: true, method: 'venmo' })
    return { coach, maya, eventId: created.event.id, registrationId: signed.registration.id }
  }

  it('shows how to pay, tells the organizer, and the organizer can say it hasn’t arrived', async () => {
    const { coach, maya, eventId, registrationId } = await camp()
    const detail = await as(maya)('events.registration', { registrationId })
    expect(detail.howToPay).toMatchObject({ method: 'venmo', amountText: '300.00', zelle: null, cash: true, canMarkSent: true })
    expect(detail.howToPay?.note).toMatch(/^Camp \w{3} \d{1,2} – Maya$/)
    expect(detail.payByCard).toBeNull()
    await expect(as(maya)('events.markSent', { registrationId, method: 'zelle' })).rejects.toMatchObject({ details: { reason: 'method_not_accepted' } })
    const sent = await as(maya)('events.markSent', { registrationId, method: 'venmo' })
    expect(sent.howToPay).toMatchObject({ sent: { method: 'venmo' }, canMarkSent: false })
    expect(await notes(coach.userId, 'payment.sent')).toEqual([expect.objectContaining({ title: 'Maya Chen says they paid $300 by Venmo', link: `/events/${eventId}?tab=signups` })])
    const [row] = await as(coach)('events.registrations', { eventId })
    expect(row).toMatchObject({ sentClaim: { method: 'venmo', amountCents: 30000 }, actions: { notReceived: true } })
    const money = await as(coach)('money.summary', {})
    expect(money.owedEvents).toEqual([])
    expect(money.claims?.rows).toEqual([expect.objectContaining({ registrationId, text: 'Says they sent $300 by Venmo' })])

    await as(coach)('events.notReceived', { registrationId })
    expect((await notes(maya.userId, 'payment.not_received'))[0].title).toBe('Coach Alex hasn’t received your payment yet')
    expect((await as(maya)('events.registration', { registrationId })).howToPay).toMatchObject({ sent: null, canMarkSent: true })
    await expect(as(coach)('events.notReceived', { registrationId })).rejects.toMatchObject({ details: { reason: 'not_marked_sent' } })
    await as(maya)('events.markSent', { registrationId, method: 'venmo' })
    await as(coach)('events.markPaid', { registrationId })
    expect((await as(maya)('events.registration', { registrationId })).howToPay).toBeNull()
  })

  it('pauses the automatic sign-up reminders while a claim is open', async () => {
    const { maya, eventId, registrationId } = await camp()
    await as(maya)('events.markSent', { registrationId, method: 'venmo' })
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '3 days', ends_at = ends_at - interval '3 days', date = date - 3 WHERE event_id = $1`, [eventId])
    const firstEnd = (await db.query<{ e: Date }>(`SELECT min(ends_at) AS e FROM event_days WHERE event_id = $1`, [eventId]))[0].e
    expect(await enqueueRegistrationReminders(db, new Date(reminderTime(firstEnd, 'America/Los_Angeles', 0).getTime() + 60_000))).toBe(0)
    expect(await db.query(`SELECT 1 FROM payment_reminders WHERE registration_id = $1`, [registrationId])).toHaveLength(0)
  })
})
