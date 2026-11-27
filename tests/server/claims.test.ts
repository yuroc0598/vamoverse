import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { canDrawQr, qrSvg } from '@/server/qr-svg'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const ZELLE_QR = 'https://enroll.zellepay.com/qr-codes?data=eyJuYW1lIjoiQWxleCJ9'

const notes = (userId: string, kind: string) =>
  db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at`, [userId, kind])

async function coach() {
  const c = await makeProvider()
  await connectPayouts(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  await db.query(`UPDATE providers SET zelle_qr = $2 WHERE id = $1`, [c.providerId, ZELLE_QR])
  return c
}

async function camp(methods: string[] = ['card', 'venmo']) {
  const c = await coach()
  const start = daysFromToday(10)
  const created = await as(c)('events.create', {
    title: 'Camp', audience: 'adults', methods, capacity: 10,
    schedule: { startDate: start, endDate: daysFromToday(13), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'Whole camp', priceCents: 40000 }, { label: 'Two days', priceCents: 25000, dates: [start, daysFromToday(11)] }],
  } as never)
  await as(c)('events.publish', { eventId: created.event.id })
  const view = await as(c)('events.get', { eventId: created.event.id })
  const maya = await makeUser('Maya Chen')
  const signed = await as(maya)('events.register', { eventId: created.event.id, optionId: view.options[0].id, playerId: maya.playerId!, photoConsent: true, method: methods.includes('venmo') ? 'venmo' : 'cash' })
  return { coach: c, maya, eventId: created.event.id, registrationId: signed.registration.id, days: view.days, options: view.options }
}

describe('a claim lapses when the amount owed changes (S5 review #1)', () => {
  it('keeps what they said they sent, stops pausing anything, tells the coach, and a new “I’ve sent it” replaces it', async () => {
    const c = await camp()
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[3].id, reason: null })
    const detail = await as(c.maya)('events.registration', { registrationId: c.registrationId })
    expect(detail.howToPay).toMatchObject({ amountCents: 30000, sent: null, lapsed: { method: 'venmo', amountCents: 40000 }, canMarkSent: true })
    const [row] = await as(c.coach)('events.registrations', { eventId: c.eventId })
    expect(row).toMatchObject({ owedCents: 30000, sentClaim: null, lapsedClaim: { method: 'venmo', amountCents: 40000 }, actions: { notReceived: false, markPaid: true } })
    expect((await as(c.coach)('money.summary', {})).owedEvents[0]).toMatchObject({ sentClaim: null, lapsedClaim: { amountCents: 40000 }, actions: { notReceived: false } })
    const [told] = await notes(c.coach.userId, 'payment.claim_lapsed')
    expect(told).toEqual({ title: 'Maya Chen owes $300 now', body: 'They said they sent $400 by Venmo before the amount changed. Check what arrived before you mark it paid.' })
    await expect(as(c.coach)('events.notReceived', { registrationId: c.registrationId })).rejects.toMatchObject({ details: { reason: 'not_marked_sent' } })
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    expect((await as(c.maya)('events.registration', { registrationId: c.registrationId })).howToPay).toMatchObject({ sent: { amountCents: 30000 }, lapsed: null })
    expect(await notes(c.coach.userId, 'payment.sent')).toHaveLength(2)
  })

  it('clears a lapsed claim on Mark paid, and clears any claim when the money comes by card', async () => {
    const c = await camp()
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[3].id, reason: null })
    await as(c.coach)('events.markPaid', { registrationId: c.registrationId })
    const claim = async (id: string) => (await db.query(`SELECT 1 FROM event_registrations WHERE id = $1 AND sent_at IS NULL AND lapsed_at IS NULL`, [id])).length
    expect(await claim(c.registrationId)).toBe(1)
    const d = await camp()
    await as(d.maya)('events.markSent', { registrationId: d.registrationId, method: 'venmo' })
    const { checkoutUrl } = await as(d.maya)('events.payBalance', { registrationId: d.registrationId })
    await payCheckout(checkoutUrl)
    expect(await claim(d.registrationId)).toBe(1)
    expect(await notes(d.coach.userId, 'payment.claim_lapsed')).toHaveLength(0)
    expect(await notes(d.coach.userId, 'payment.claim_cleared')).toEqual([{ title: 'Check for a double payment from Maya Chen', body: 'Maya Chen paid by card. Maya Chen also said they sent $400 by Venmo. If it arrived, refund them directly.' }])
    expect(await notes(c.coach.userId, 'payment.claim_cleared')).toHaveLength(0)
  })

  it('clears a booking claim when the coach waives what is owed', async () => {
    const c = await coach()
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['venmo'], capacity: 4 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await as(c)('bookings.waiveFee', { bookingId: booking.id })
    expect((await db.query(`SELECT 1 FROM bookings WHERE id = $1 AND sent_at IS NULL`, [booking.id])).length).toBe(1)
  })
})

describe('cancelling with money sent outside the app (review #4, N2)', () => {
  it('tells the coach to refund directly and the player to ask for it back', async () => {
    const c = await coach()
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['venmo'], capacity: 4 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await as(maya)('bookings.cancel', { bookingId: booking.id })
    expect((await notes(c.userId, 'booking.cancelled'))[0].body).toContain('Maya said they sent $60 by Venmo. Refund them directly.')
    expect((await notes(maya.userId, 'booking.cancelled'))[0].body).toContain('Ask Coach Alex for your $60 back.')
    expect((await db.query(`SELECT 1 FROM bookings WHERE id = $1 AND sent_at IS NULL`, [booking.id])).length).toBe(1)
  })

  it('claimed money follows the cancellation rule: part back on a late cancel, none at 100%, and none when removed without a refund', async () => {
    const c = await coach()
    const { sessionIds: [first] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['venmo'], capacity: 4, startTime: '09:00' })
    const { sessionIds: [second] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['venmo'], capacity: 4, startTime: '13:00' })
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = ANY($1)`, [[first, second]])
    const maya = await makeUser('Maya')
    const sam = await makeUser('Sam')
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1`, [c.providerId])
    const a = (await as(maya)('bookings.create', { sessionId: first, method: 'venmo' })).booking
    await as(maya)('bookings.markSent', { bookingId: a.id, method: 'venmo' })
    await as(maya)('bookings.cancel', { bookingId: a.id })
    expect((await notes(maya.userId, 'booking.cancelled'))[0].body).toContain('Ask Coach Alex for your $30 back.')
    expect((await notes(c.userId, 'booking.cancelled'))[0].body).toContain('Maya said they sent $60 by Venmo. Refund them $30 directly.')
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 100 WHERE id = $1`, [c.providerId])
    const b = (await as(sam)('bookings.create', { sessionId: second, method: 'venmo' })).booking
    await as(sam)('bookings.markSent', { bookingId: b.id, method: 'venmo' })
    await as(sam)('bookings.cancel', { bookingId: b.id })
    expect((await notes(sam.userId, 'booking.cancelled'))[0].body).not.toContain('Ask Coach Alex')
    expect((await notes(c.userId, 'booking.cancelled'))[1].body).toContain('Sam said they sent $60 by Venmo. Under your cancellation policy it’s yours to keep.')
    const e = await camp()
    await as(e.maya)('events.markSent', { registrationId: e.registrationId, method: 'venmo' })
    await as(e.coach)('events.removeRegistration', { registrationId: e.registrationId, refund: 'none' })
    expect((await notes(e.maya.userId, 'event.removed'))[0].body).toBe('No refund.')
    expect((await notes(e.coach.userId, 'payment.refund_directly'))[0]).toEqual({ title: 'Maya Chen said they paid you', body: 'Camp: Maya Chen was removed. Maya Chen said they sent $400 by Venmo; it’s yours to keep or return.' })
  })

  it('when the coach cancels a lesson paid outside the app, both are told what goes back', async () => {
    const c = await coach()
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['cash'], capacity: 4 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await as(c)('bookings.markPaid', { bookingId: booking.id })
    await as(c)('sessions.cancel', { sessionId, reason: 'Rain' })
    expect((await notes(maya.userId, 'session.cancelled'))[0].body).toContain('Ask Coach Alex for your $60 back.')
    expect((await notes(c.userId, 'payment.refund_directly'))[0].body).toContain('Give Maya $60 back')
  })

  it('removing a sign-up or cancelling the event tells cash payers and the organizer', async () => {
    const c = await camp(['cash'])
    await as(c.coach)('events.markPaid', { registrationId: c.registrationId })
    await as(c.coach)('events.removeRegistration', { registrationId: c.registrationId, refund: 'full' })
    expect((await notes(c.maya.userId, 'event.removed'))[0].body).toBe('Ask Coach Alex for $400 back.')
    expect(await notes(c.coach.userId, 'event.money_back')).toHaveLength(1)
    const d = await camp(['cash'])
    await as(d.coach)('events.markPaid', { registrationId: d.registrationId })
    await as(d.coach)('events.cancel', { eventId: d.eventId, reason: null })
    expect((await notes(d.maya.userId, 'event.cancelled'))[0].body).toContain('Ask Coach Alex for $400 back.')
  })
})

describe('other S5 review fixes', () => {
  it('won’t take a card for an event that doesn’t accept cards (#2)', async () => {
    const c = await camp(['venmo'])
    await expect(as(c.maya)('events.payBalance', { registrationId: c.registrationId })).rejects.toMatchObject({ details: { reason: 'method_not_accepted' } })
  })

  it('refuses to remove Venmo while someone still owes by Venmo (#8)', async () => {
    const c = await coach()
    const { offering, sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['venmo'], capacity: 4 })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await db.query(`UPDATE offerings SET status = 'archived' WHERE id = $1`, [offering.id])
    await expect(as(c)('payHow.update', { venmoHandle: null })).rejects.toMatchObject({ message: '1 player still owes you by Venmo. Mark them paid or waive first.', details: { reason: 'method_in_use', titles: [], owedCount: 1 } })
  })

  it('refuses a QR it couldn’t draw again, and never fails a page over one (#6)', async () => {
    const text = `${'a'.repeat(1000)}${'€'.repeat(500)}`
    expect(canDrawQr(text)).toBe(false)
    expect(await qrSvg(text)).toBeNull()
    expect(await qrSvg(ZELLE_QR)).toMatch(/^<svg/)
  })
})

describe('cancel previews include claimed money', () => {
  it('shows what comes back from the coach under the policy before a lesson is cancelled', async () => {
    const c = await coach()
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1`, [c.providerId])
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['venmo'], capacity: 4 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).cancelTerms).toMatchObject({ summary: 'No charge.', claimBackCents: 0 })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).cancelTerms).toMatchObject({ summary: 'You said you sent $60. Under the cancellation policy, $60 comes back from Coach Alex.', claimBackCents: 6000 })
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [sessionId])
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).cancelTerms).toMatchObject({ summary: 'You said you sent $60. Under the cancellation policy, $30 comes back from Coach Alex.', claimBackCents: 3000 })
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 100 WHERE id = $1`, [c.providerId])
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).cancelTerms?.summary).toBe('You said you sent $60. Under the cancellation policy, it isn’t refunded.')
  })

  it('does the same for an event sign-up, early and late', async () => {
    const c = await camp()
    expect((await as(c.maya)('events.registration', { registrationId: c.registrationId })).cancelTerms?.summary).toBe('Cancel for free.')
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    expect((await as(c.maya)('events.registration', { registrationId: c.registrationId })).cancelTerms).toMatchObject({ summary: 'You said you sent $400. Under the cancellation policy, $400 comes back from Coach Alex.', claimBackCents: 40000 })
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '7 days', ends_at = ends_at - interval '7 days', date = date - 7 WHERE event_id = $1`, [c.eventId])
    expect((await as(c.maya)('events.registration', { registrationId: c.registrationId })).cancelTerms).toMatchObject({ summary: 'You said you sent $400. Under the cancellation policy, $200 comes back from Coach Alex.', claimBackCents: 20000 })
    const done = await as(c.maya)('events.cancelRegistration', { registrationId: c.registrationId })
    expect(done.summary).toBe('You said you sent $400. Under the cancellation policy, $200 comes back from Coach Alex.')
    expect((await notes(c.coach.userId, 'payment.refund_directly'))[0].body).toContain('Refund them $200 directly.')
  })
})

describe('Mark paid shows how they paid', () => {
  it('uses the method they said they sent, else the one they chose, and stays plain when unknown', async () => {
    const { paymentLabel } = await import('@/lib/format')
    const c = await coach()
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['venmo', 'zelle', 'cash'], capacity: 4 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'zelle' })
    await as(c)('bookings.markPaid', { bookingId: booking.id })
    const [entry] = await as(c)('sessions.roster', { sessionId })
    expect(entry).toMatchObject({ paymentStatus: 'paid_external', payMethod: 'zelle' })
    expect(paymentLabel(entry.paymentStatus, entry.payMethod)).toBe('Paid · Zelle')
    const ev = await camp(['cash'])
    await as(ev.coach)('events.markPaid', { registrationId: ev.registrationId })
    const [row] = await as(ev.coach)('events.registrations', { eventId: ev.eventId })
    expect(paymentLabel(row.paymentStatus, row.payMethod)).toBe('Paid · Cash')
    expect(paymentLabel('paid_external', 'card')).toBe('Paid (outside app)')
    expect(paymentLabel('paid_external', null)).toBe('Paid (outside app)')
  })
})
