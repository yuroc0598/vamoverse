import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { canDrawQr, qrSvg } from '@/server/qr-svg'
import { resetDb } from '../helpers/db'
import { answerClaimChecks, connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, startSession, openPayWindow, openPayWindowKeepFee } from '../helpers/factories'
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

describe('an open “I’ve sent it” never lapses (no difference tracking)', () => {
  it('a cancelled camp day keeps the claim open and the day’s share goes back directly', async () => {
    const c = await camp()
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[3].id, reason: null })
    const detail = await as(c.maya)('events.registration', { registrationId: c.registrationId })
    expect(detail).toMatchObject({ howToPay: { amountCents: 0, payNow: false, sent: { method: 'venmo', amountCents: 40000, backCents: 10000 }, canMarkSent: false }, balanceDueCents: 0, canPayBalance: false, payByCard: null })
    const [row] = await as(c.coach)('events.registrations', { eventId: c.eventId })
    expect(row).toMatchObject({ owedCents: 0, sentClaim: { method: 'venmo', amountCents: 40000, backCents: 10000 }, actions: { notReceived: true, markPaid: true } })
    expect((await notes(c.maya.userId, 'event.day_cancelled'))[0].body).toMatch(/ Coach will check that your \$400 arrived, then send \$100 back\.$/)
    expect(await answerClaimChecks(c.coach)).toBe(1)
    expect(await notes(c.coach.userId, 'payment.claim_lapsed')).toHaveLength(0)
    const two = (await as(c.coach)('events.moveTargets', { registrationId: c.registrationId })).targets.find((t) => t.optionId === c.options[1].id)
    expect(two?.refundOptions?.full).toBe('Full refund: $300 — you send it back by Venmo')
    expect(two?.confirm).toBe('Maya Chen says they sent $400 by Venmo. Maya’s Whole camp spot is cancelled. Then Maya Chen pays $250 for Two days.')
    expect((await as(c.maya)('events.registration', { registrationId: c.registrationId })).cancelTerms?.summary).toBe('Coach will check that your $400 arrived, then send $300 back.')
    await as(c.coach)('events.markPaid', { registrationId: c.registrationId })
    expect((await db.query(`SELECT 1 FROM event_registrations WHERE id = $1 AND sent_at IS NULL AND payment_status = 'paid_external'`, [c.registrationId])).length).toBe(1)
  })

  it('after a cancelled day, cancelling the event gives back only what is left of the claim', async () => {
    const c = await camp()
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[3].id, reason: null })
    await answerClaimChecks(c.coach)
    await as(c.coach)('events.cancel', { eventId: c.eventId, reason: null })
    await answerClaimChecks(c.coach)
    expect((await notes(c.maya.userId, 'event.cancelled'))[0].body).toContain('Coach will check that your $400 arrived, then send $300 back.')
  })

  it('a claim for less than what is owed gives nothing back on a cancelled day; it only lowers what is owed', async () => {
    const c = await camp()
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    await db.query(`UPDATE event_registrations SET sent_cents = 25000 WHERE id = $1`, [c.registrationId])
    const preview = await as(c.coach)('events.cancelDayPreview', { eventId: c.eventId, dayId: c.days[3].id })
    expect(preview).toMatchObject({ directRefunds: [], summary: 'Nobody gets money back.' })
    const done = await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[3].id, reason: null })
    expect(done).toMatchObject({ directRefunds: [], summary: 'Day cancelled; 1 told. Nobody gets money back.' })
    expect(await notes(c.coach.userId, 'payment.refund_directly')).toHaveLength(0)
    expect((await notes(c.maya.userId, 'event.day_cancelled'))[0].body).toMatch(/ You now pay \$100 less\.$/)
    expect((await as(c.maya)('events.registration', { registrationId: c.registrationId })).howToPay).toMatchObject({ amountCents: 5000, payNow: true, sent: { amountCents: 25000, backCents: 0 } })
  })

  it('the cancel-day preview lists who to refund directly, and changes nothing', async () => {
    const c = await camp()
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    const preview = await as(c.coach)('events.cancelDayPreview', { eventId: c.eventId, dayId: c.days[3].id })
    expect(preview).toMatchObject({ notified: 1, refundedCents: 0, directRefunds: [{ registrationId: c.registrationId, playerName: 'Maya Chen', amountCents: 10000, method: 'venmo' }], summary: 'You send back: Maya Chen $100 by Venmo.' })
    expect((await as(c.coach)('events.get', { eventId: c.eventId })).days[3].status).toBe('scheduled')
    expect(await notes(c.maya.userId, 'event.day_cancelled')).toHaveLength(0)
    const done = await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[3].id, reason: null })
    expect(done.summary).toBe('Day cancelled; 1 told. You send back: Maya Chen $100 by Venmo.')
  })

  it('hides Pay by card on a lesson while “I’ve sent it” is open', async () => {
    const c = await coach()
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['card', 'venmo'], cardTiming: 'at_booking', capacity: 4 } as never)
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).payByCard).not.toBeNull()
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    expect(await as(maya)('bookings.get', { bookingId: booking.id })).toMatchObject({ canPayBalance: false, payByCard: null })
  })

  it('the event-cancel preview shows card refunds with the fee and who to refund directly; the result matches and the give-back stays visible', async () => {
    const c = await camp()
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[3].id, reason: null })
    const ann = await makeUser('Ann Lee')
    const signed = await as(ann)('events.register', { eventId: c.eventId, optionId: c.options[1].id, playerId: ann.playerId!, photoConsent: true, method: 'card' })
    await payCheckout(signed.checkoutUrl!)
    const count = async () => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n
    const before = await count()
    const preview = await as(c.coach)('events.cancelPreview', { eventId: c.eventId })
    expect(preview).toMatchObject({ notified: 2, refundedCents: 25778, summary: 'Back to cards: $257.78. You send back: Maya Chen $300 by Venmo.' })
    expect(await count()).toBe(before)
    const done = await as(c.coach)('events.cancel', { eventId: c.eventId, reason: null })
    expect(done).toMatchObject({ refundedCents: 25778, summary: 'Event cancelled; 2 told. Back to cards: $257.78. You send back: Maya Chen $300 by Venmo.' })
    await answerClaimChecks(c.coach)
    expect((await notes(ann.userId, 'event.cancelled'))[0].body).toContain('$257.78 is on its way back to you.')
    const rows = await as(c.coach)('events.registrations', { eventId: c.eventId })
    expect(rows.find((r) => r.registrationId === c.registrationId)).toMatchObject({ closed: true, sentClaim: null, refundDirect: { amountCents: 40000, method: 'venmo', payeeName: 'Coach Alex' } })
    expect((await as(c.maya)('events.registration', { registrationId: c.registrationId })).refundDirect).toEqual({ amountCents: 40000, method: 'venmo', payeeName: 'Coach Alex', confirm: 'Did you send Maya Chen $400 by Venmo?' })
  })

  it('while the whole amount is claimed there is nothing to pay by card; after Not yet, the card pays it', async () => {
    const d = await camp()
    await as(d.maya)('events.markSent', { registrationId: d.registrationId, method: 'venmo' })
    await expect(as(d.maya)('events.payBalance', { registrationId: d.registrationId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
    expect((await as(d.coach)('events.notReceived', { registrationId: d.registrationId })).message).toBe('We told Maya it hasn’t arrived.')
    const { checkoutUrl } = await as(d.maya)('events.payBalance', { registrationId: d.registrationId })
    await payCheckout(checkoutUrl)
    expect(await db.query(`SELECT payment_status AS s FROM event_registrations WHERE id = $1`, [d.registrationId])).toEqual([{ s: 'paid' }])
  })

  it('a lesson no-show keeps the fee from what they sent, and the coach refunds the rest directly', async () => {
    const c = await coach()
    await db.query(`UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1`, [c.providerId])
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Private', kind: 'private', capacity: 1, methods: ['venmo'], priceCents: 9000 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await startSession(sessionId, 2)
    await as(c)('bookings.attendance', { bookingId: booking.id, outcome: 'no_show' })
    expect((await db.query<{ payment_status: string; sent_at: Date | null }>(`SELECT payment_status, sent_at FROM bookings WHERE id = $1`, [booking.id]))[0]).toEqual({ payment_status: 'paid_external', sent_at: null })
    expect((await notes(maya.userId, 'booking.no_show'))[0].body).toMatch(/No-show fee: \$45\. Coach will check that your \$90 arrived, then send \$45 back\.$/)
    expect((await notes(c.userId, 'payment.claim_check'))[0].body).toMatch(/Maya says they sent \$90 by Venmo\. Did you get it\? Answer on Money\.$/)
    await answerClaimChecks(c)
    const [entry] = await as(c)('sessions.roster', { sessionId })
    expect(entry).toMatchObject({ status: 'no_show', paymentStatus: 'paid_external', payMethod: 'venmo', owedCents: 0 })
    await expect(as(c)('bookings.attendance', { bookingId: booking.id, outcome: 'attended' })).rejects.toThrow('Attendance can’t change once it’s paid. Tap Don’t charge if needed.')
  })

  it('clears a booking claim when the coach waives what is owed', async () => {
    const c = await coach()
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['venmo'], capacity: 4 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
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
    await openPayWindow(sessionId)
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await as(maya)('bookings.cancel', { bookingId: booking.id })
    expect((await notes(c.userId, 'booking.cancelled'))[0].body).toContain('Maya says they sent $60 by Venmo. Did you get it? Answer on Money.')
    expect((await notes(maya.userId, 'booking.cancelled'))[0].body).toContain('Coach will check that your $60 arrived, then send $60 back.')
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
    await openPayWindowKeepFee(first)
    await as(maya)('bookings.markSent', { bookingId: a.id, method: 'venmo' })
    await as(maya)('bookings.cancel', { bookingId: a.id })
    expect((await notes(maya.userId, 'booking.cancelled'))[0].body).toContain('Coach will check that your $60 arrived, then send $30 back.')
    expect((await notes(c.userId, 'booking.cancelled'))[0].body).toContain('Maya says they sent $60 by Venmo. Did you get it? Answer on Money.')
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 100 WHERE id = $1`, [c.providerId])
    const b = (await as(sam)('bookings.create', { sessionId: second, method: 'venmo' })).booking
    await openPayWindowKeepFee(second)
    await as(sam)('bookings.markSent', { bookingId: b.id, method: 'venmo' })
    await as(sam)('bookings.cancel', { bookingId: b.id })
    expect((await notes(sam.userId, 'booking.cancelled'))[0].body).toContain('Coach will check that your $60 arrived.')
    expect((await notes(c.userId, 'booking.cancelled'))[1].body).toContain('Sam says they sent $60 by Venmo. Did you get it? Answer on Money.')
    await answerClaimChecks(c)
    const e = await camp()
    await as(e.maya)('events.markSent', { registrationId: e.registrationId, method: 'venmo' })
    await as(e.coach)('events.removeRegistration', { registrationId: e.registrationId, refund: 'none' })
    expect((await notes(e.maya.userId, 'event.removed'))[0].body).toBe('Coach will check that your $400 arrived.')
    expect((await notes(e.coach.userId, 'payment.claim_check'))[0]).toEqual({ title: 'Maya Chen says they paid you', body: 'Camp: Maya Chen was removed. Maya says they sent $400 by Venmo. Did you get it? Answer on Money.' })
  })

  it('when the coach cancels a lesson paid outside the app, both are told what goes back', async () => {
    const c = await coach()
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['cash'], capacity: 4 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await openPayWindow(sessionId)
    await as(c)('bookings.markPaid', { bookingId: booking.id })
    await as(c)('sessions.cancel', { sessionId, reason: 'Rain' })
    expect((await notes(maya.userId, 'session.cancelled'))[0].body).toContain('Coach will send your $60 back')
    expect((await notes(c.userId, 'payment.refund_directly'))[0].body).toContain('Send them $60 back')
  })

  it('removing a sign-up or cancelling the event tells cash payers and the organizer', async () => {
    const c = await camp(['cash'])
    await as(c.coach)('events.markPaid', { registrationId: c.registrationId })
    await as(c.coach)('events.removeRegistration', { registrationId: c.registrationId, refund: 'full' })
    expect((await notes(c.maya.userId, 'event.removed'))[0].body).toMatch(/^Coach will send your \$400 back( by Venmo| by Zelle| in cash)?\.$/)
    expect(await notes(c.coach.userId, 'event.money_back')).toHaveLength(1)
    const d = await camp(['cash'])
    await as(d.coach)('events.markPaid', { registrationId: d.registrationId })
    await as(d.coach)('events.cancel', { eventId: d.eventId, reason: null })
    expect((await notes(d.maya.userId, 'event.cancelled'))[0].body).toContain('Coach will send your $400 back')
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
    await openPayWindow(sessionId)
    await db.query(`UPDATE offerings SET status = 'archived' WHERE id = $1`, [offering.id])
    await expect(as(c)('payHow.update', { venmoHandle: null })).rejects.toMatchObject({ message: '1 player hasn’t paid you by Venmo yet. Mark them paid or drop the charge first.', details: { reason: 'method_in_use', titles: [], owedCount: 1 } })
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
    await openPayWindowKeepFee(sessionId)
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 0 WHERE id = $1`, [c.providerId])
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).cancelTerms).toMatchObject({ summary: 'No charge.', claimBackCents: 0 })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).cancelTerms).toMatchObject({ summary: 'Coach will check that your $60 arrived, then send $60 back.', claimBackCents: 6000 })
    await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [sessionId])
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 50 WHERE id = $1`, [c.providerId])
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).cancelTerms).toMatchObject({ summary: 'Coach will check that your $60 arrived, then send $30 back.', claimBackCents: 3000 })
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 100 WHERE id = $1`, [c.providerId])
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).cancelTerms?.summary).toBe('Coach will check that your $60 arrived.')
  })

  it('does the same for an event sign-up, early and late', async () => {
    const c = await camp()
    expect((await as(c.maya)('events.registration', { registrationId: c.registrationId })).cancelTerms?.summary).toBe('Cancel for free.')
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    expect((await as(c.maya)('events.registration', { registrationId: c.registrationId })).cancelTerms).toMatchObject({ summary: 'Coach will check that your $400 arrived, then send $400 back.', claimBackCents: 40000 })
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '7 days', ends_at = ends_at - interval '7 days', date = date - 7 WHERE event_id = $1`, [c.eventId])
    expect((await as(c.maya)('events.registration', { registrationId: c.registrationId })).cancelTerms).toMatchObject({ summary: 'Coach will check that your $400 arrived, then send $200 back.', claimBackCents: 20000 })
    const done = await as(c.maya)('events.cancelRegistration', { registrationId: c.registrationId })
    expect(done.summary).toBe('Coach will check that your $400 arrived, then send $200 back.')
    expect((await notes(c.coach.userId, 'payment.claim_check'))[0]).toEqual({ title: 'Maya Chen cancelled their Camp sign-up', body: 'Maya says they sent $400 by Venmo. Did you get it? Answer on Money.' })
  })
})

describe('Mark paid shows how they paid', () => {
  it('uses the method they says they sent, else the one they chose, and stays plain when unknown', async () => {
    const { paymentLabel } = await import('@/lib/format')
    const c = await coach()
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 6000, methods: ['venmo', 'zelle', 'cash'], capacity: 4 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'zelle' })
    await as(c)('bookings.markPaid', { bookingId: booking.id })
    const [entry] = await as(c)('sessions.roster', { sessionId })
    expect(entry).toMatchObject({ paymentStatus: 'paid_external', payMethod: 'zelle' })
    expect(paymentLabel(entry.paymentStatus, entry.payMethod)).toBe('Paid · Zelle')
    const ev = await camp(['cash'])
    await as(ev.coach)('events.markPaid', { registrationId: ev.registrationId })
    const [row] = await as(ev.coach)('events.registrations', { eventId: ev.eventId })
    expect(paymentLabel(row.paymentStatus, row.payMethod)).toBe('Paid · Cash')
    expect(paymentLabel('paid_external', 'card')).toBe('Paid')
    expect(paymentLabel('paid_external', null)).toBe('Paid')
  })
})

describe('Refund sent (to-refund items)', () => {
  it('adds up every give-back on a sign-up, lists it on Money, and Refund sent closes it once and tells the family', async () => {
    const c = await camp()
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[3].id, reason: null })
    await answerClaimChecks(c.coach)
    let [row] = await as(c.coach)('events.registrations', { eventId: c.eventId })
    expect(row).toMatchObject({ refundDirect: { amountCents: 10000, method: 'venmo', payeeName: 'Coach Alex', confirm: 'Did you send Maya Chen $100 by Venmo?' }, actions: { refundSent: true } })
    expect((await as(c.coach)('events.get', { eventId: c.eventId })).counts.owedCents).toBe(0)
    await as(c.coach)('events.cancel', { eventId: c.eventId, reason: null })
    await answerClaimChecks(c.coach)
    const money = await as(c.coach)('money.summary', {})
    expect(money.toRefund).toEqual([expect.objectContaining({ registrationId: c.registrationId, playerName: 'Maya Chen', title: 'Camp', amountCents: 40000, method: 'venmo' })])
    expect(money.toRefund[0]).toMatchObject({ reasons: [expect.stringMatching(/ cancelled$/), 'Camp cancelled'], confirm: 'Did you send Maya Chen $400 by Venmo?' })
    const stranger = await makeProvider('Coach Bo')
    await expect(as(stranger)('events.refundSent', { registrationId: c.registrationId })).rejects.toBeDefined()
    const [x, y] = await Promise.all([as(c.coach)('events.refundSent', { registrationId: c.registrationId }), as(c.coach)('events.refundSent', { registrationId: c.registrationId })])
    expect([x.sent, y.sent].sort()).toEqual([false, true])
    expect(await as(c.coach)('events.refundSent', { registrationId: c.registrationId })).toEqual({ sent: false })
    const told = await notes(c.maya.userId, 'payment.refund_sent')
    expect(told).toEqual([{ title: 'Coach sent your $400 back by Venmo.', body: 'Camp · Maya Chen.' }])
    const after = await as(c.coach)('money.summary', {})
    expect(after).toMatchObject({ collectedCents: 40000, refundedCents: 40000 })
    expect((await as(c.coach)('money.summary', {})).toRefund).toEqual([])
    ;[row] = await as(c.coach)('events.registrations', { eventId: c.eventId })
    expect(row).toMatchObject({ refundDirect: null, actions: { refundSent: false }, refundSent: { amountCents: 40000, method: 'venmo' } })
    expect(row.refundSent?.text).toMatch(/^You sent \$400 back by Venmo · [A-Z][a-z]{2} \d{1,2}$/)
    const detail = await as(c.maya)('events.registration', { registrationId: c.registrationId })
    expect(detail).toMatchObject({ refundDirect: null, refundSent: { amountCents: 40000, method: 'venmo', payeeName: 'Coach Alex' } })
  })

  it('Not received drops the give-back that came from the claim', async () => {
    const c = await camp()
    await as(c.maya)('events.markSent', { registrationId: c.registrationId, method: 'venmo' })
    await as(c.coach)('events.cancelDay', { eventId: c.eventId, dayId: c.days[3].id, reason: null })
    await as(c.coach)('events.notReceived', { registrationId: c.registrationId })
    const [row] = await as(c.coach)('events.registrations', { eventId: c.eventId })
    expect(row).toMatchObject({ refundDirect: null, owedCents: 30000, sentClaim: null })
    expect((await as(c.coach)('money.summary', {})).toRefund).toEqual([])
  })

  it('a lesson no-show give-back shows on the roster and the booking until Refund sent', async () => {
    const c = await coach()
    await db.query(`UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1`, [c.providerId])
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Private', kind: 'private', capacity: 1, methods: ['venmo'], priceCents: 9000 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await startSession(sessionId, 2)
    await as(c)('bookings.attendance', { bookingId: booking.id, outcome: 'no_show' })
    await answerClaimChecks(c)
    expect((await as(c)('sessions.roster', { sessionId }))[0]).toMatchObject({ refundDirect: { amountCents: 4500, method: 'venmo' }, actions: { refundSent: true } })
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).refundDirect).toMatchObject({ amountCents: 4500, payeeName: 'Coach Alex' })
    expect(await as(c)('bookings.refundSent', { bookingId: booking.id })).toEqual({ sent: true })
    expect((await notes(maya.userId, 'payment.refund_sent'))[0].title).toBe('Coach sent your $45 back by Venmo.')
    expect(await as(maya)('bookings.get', { bookingId: booking.id })).toMatchObject({ refundDirect: null, refundSent: { amountCents: 4500 } })
  })
})

describe('give-backs the review found missing', () => {
  async function venmoLesson(late = false) {
    const c = await coach()
    await db.query(`UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1`, [c.providerId])
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Private', kind: 'private', capacity: 1, methods: ['venmo'], priceCents: 9000 })
    if (late) await db.query(`UPDATE sessions SET starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1`, [sessionId])
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    if (late) await openPayWindowKeepFee(sessionId)
    else await openPayWindow(sessionId)
    await as(c)('bookings.markPaid', { bookingId: booking.id })
    return { c, maya, sessionId, bookingId: booking.id }
  }

  it('a lesson paid outside the app and then a no-show keeps the fee and owes the rest back', async () => {
    const { c, maya, sessionId, bookingId } = await venmoLesson()
    await startSession(sessionId, 2)
    await as(c)('bookings.attendance', { bookingId, outcome: 'no_show' })
    expect((await as(c)('sessions.roster', { sessionId }))[0]).toMatchObject({ paymentStatus: 'paid_external', refundDirect: { amountCents: 4500, method: 'venmo' }, actions: { refundSent: true } })
    expect((await notes(maya.userId, 'booking.no_show'))[0].body).toMatch(/No-show fee: \$45, kept from what you paid\. Coach will send your \$45 back( by Venmo| by Zelle| in cash)?\.$/)
    expect((await notes(c.userId, 'payment.refund_directly'))[0].body).toMatch(/Maya didn’t show up\. Maya paid you \$90 by Venmo; send them \$45 back\.$/)
    expect((await db.query<{ b: number }>(`SELECT balance_due_cents AS b FROM bookings WHERE id = $1`, [bookingId]))[0].b).toBe(4500)
    await expect(as(c)('bookings.attendance', { bookingId, outcome: 'attended' })).rejects.toThrow('Attendance can’t change once it’s paid.')
  })

  it('a late cancel after paying outside the app owes the rest back too', async () => {
    const { c, maya, bookingId } = await venmoLesson(true)
    await as(maya)('bookings.cancel', { bookingId })
    expect((await as(c)('money.summary', {})).toRefund).toEqual([expect.objectContaining({ bookingId, amountCents: 4500, method: 'venmo' })])
  })

  it('withdrawing a match entry keeps the claim, so Remove can give the money back', async () => {
    const c = await coach()
    const created = await as(c)('events.create', {
      kind: 'match', title: 'Open', audience: 'adults', methods: ['venmo'], capacity: 32,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(15), startTime: '08:00', endTime: '18:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 0 },
      options: [{ label: 'Singles', priceCents: 6000, capacity: 16, division: { format: 'singles', gender: 'open', ageMin: null, ageMax: null, level: null } }],
    } as never)
    await as(c)('events.publish', { eventId: created.event.id })
    const optionId = (await as(c)('events.get', { eventId: created.event.id })).options[0].id
    const maya = await makeUser('Maya Chen')
    const { registration } = await as(maya)('events.register', { eventId: created.event.id, optionId, playerId: maya.playerId!, photoConsent: true, method: 'venmo' } as never)
    await as(maya)('events.markSent', { registrationId: registration.id, method: 'venmo' })
    await as(c)('events.withdraw', { registrationId: registration.id, reason: null })
    const [row] = await as(c)('events.registrations', { eventId: created.event.id })
    expect(row.refundOptions?.full).toBe('Full refund: $60 — you send it back by Venmo')
    await as(c)('events.removeRegistration', { registrationId: registration.id, refund: 'full' })
    expect((await notes(maya.userId, 'event.removed'))[0].body).toBe('Coach will check that your $60 arrived, then send $60 back.')
    expect((await notes(c.userId, 'payment.claim_check'))[0].body).toContain('Maya says they sent $60 by Venmo. Did you get it? Answer on Money.')
    await answerClaimChecks(c)
    expect((await as(c)('money.summary', {})).toRefund).toEqual([expect.objectContaining({ registrationId: registration.id, amountCents: 6000, method: 'venmo' })])
  })
})

describe('cancelling the whole event after withdrawals', () => {
  it('refunds a card-paid withdrawn entry and gives back a claimed one, and the preview lists both', async () => {
    const c = await coach()
    const created = await as(c)('events.create', {
      kind: 'match', title: 'Open', audience: 'adults', methods: ['card', 'venmo'], capacity: 32,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(15), startTime: '08:00', endTime: '18:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 0 },
      options: [{ label: 'Singles', priceCents: 6000, capacity: 16, division: { format: 'singles', gender: 'open', ageMin: null, ageMax: null, level: null } }],
    } as never)
    await as(c)('events.publish', { eventId: created.event.id })
    const optionId = (await as(c)('events.get', { eventId: created.event.id })).options[0].id
    const [ann, bo] = [await makeUser('Ann Lee'), await makeUser('Bo Diaz')]
    const a = await as(ann)('events.register', { eventId: created.event.id, optionId, playerId: ann.playerId!, photoConsent: true, method: 'card' } as never)
    await payCheckout(a.checkoutUrl!)
    const b = await as(bo)('events.register', { eventId: created.event.id, optionId, playerId: bo.playerId!, photoConsent: true, method: 'venmo' } as never)
    await as(bo)('events.markSent', { registrationId: b.registration.id, method: 'venmo' })
    for (const id of [a.registration.id, b.registration.id]) await as(c)('events.withdraw', { registrationId: id, reason: null })
    const preview = await as(c)('events.cancelPreview', { eventId: created.event.id })
    expect(preview).toMatchObject({ notified: 2, refundedCents: 6211, summary: 'Back to cards: $62.11. You send back: Bo Diaz $60 by Venmo.' })
    await as(c)('events.cancel', { eventId: created.event.id, reason: null })
    const [p] = await db.query<{ r: number; f: number }>(`SELECT refund_requested_cents AS r, fee_refund_requested_cents AS f FROM payments WHERE registration_id = $1`, [a.registration.id])
    expect(p).toEqual({ r: 6000, f: 211 })
    expect((await notes(ann.userId, 'event.cancelled'))[0].body).toContain('$62.11 is on its way back to you.')
    expect((await notes(bo.userId, 'event.cancelled'))[0].body).toContain('Coach will check that your $60 arrived, then send $60 back.')
    await answerClaimChecks(c)
    expect((await as(c)('money.summary', {})).toRefund).toEqual([expect.objectContaining({ registrationId: b.registration.id, amountCents: 6000, method: 'venmo' })])
  })
})

describe('the refunded figure on the booking screen', () => {
  it('includes the processing fee that went back with a full refund', async () => {
    const k = await coach()
    const { sessionIds: [sessionId] } = await makeSeries(k, { priceCents: 4000, methods: ['card'], cardTiming: 'at_booking', capacity: 4 } as never)
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId, method: 'card' })
    await payCheckout(booked.checkoutUrl!)
    await as(k)('bookings.cancel', { bookingId: booked.booking.id })
    expect((await as(maya)('bookings.get', { bookingId: booked.booking.id })).refundedCents).toBe(4151)
  })
})

describe('to-refund reasons', () => {
  it('say “fee kept” only when a fee was actually kept', async () => {
    const c = await coach()
    await db.query(`UPDATE providers SET no_show_fee_pct = 50, late_cancel_fee_pct = 0 WHERE id = $1`, [c.providerId])
    const { sessionIds: [a] } = await makeSeries(c, { title: 'Clinic', capacity: 4, methods: ['venmo'], priceCents: 9000 })
    const { sessionIds: [b] } = await makeSeries(c, { title: 'Drill', capacity: 4, methods: ['venmo'], priceCents: 9000 })
    const maya = await makeUser('Maya')
    const one = await as(maya)('bookings.create', { sessionId: a, method: 'venmo' })
    await openPayWindow(a)
    await as(c)('bookings.markPaid', { bookingId: one.booking.id })
    await startSession(a, 2)
    await as(c)('bookings.attendance', { bookingId: one.booking.id, outcome: 'no_show', waiveFee: true })
    const two = await as(maya)('bookings.create', { sessionId: b, method: 'venmo' })
    await openPayWindow(b)
    await as(c)('bookings.markPaid', { bookingId: two.booking.id })
    await db.query(`UPDATE sessions SET starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' WHERE id = $1`, [b])
    await as(maya)('bookings.cancel', { bookingId: two.booking.id })
    const reasons = (await as(c)('money.summary', {})).toRefund.map((r) => r.reasons)
    expect(reasons).toEqual([['Didn’t show up'], ['Cancelled late']])
  })
})

describe('a claim only counts when the coach says it arrived', () => {
  async function claimedLesson(late = false) {
    const c = await coach()
    await db.query(`UPDATE providers SET late_cancel_fee_pct = 50, no_show_fee_pct = 50 WHERE id = $1`, [c.providerId])
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', priceCents: 4000, methods: ['venmo'], capacity: 4 })
    if (late) await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [sessionId])
    const dave = await makeUser('Dave Kim')
    const { booking } = await as(dave)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindowKeepFee(sessionId)
    await as(dave)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    return { c, dave, sessionId, bookingId: booking.id }
  }
  const received = async (bookingId: string) => (await db.query<{ n: number }>(`SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts WHERE booking_id = $1`, [bookingId]))[0].n

  it('a cancel records nothing and asks the coach; Yes records it and sets up the refund', async () => {
    const { c, bookingId } = await claimedLesson()
    await as(c)('bookings.cancel', { bookingId })
    expect(await received(bookingId)).toBe(0)
    expect(await db.query(`SELECT 1 FROM refunds_due WHERE booking_id = $1`, [bookingId])).toHaveLength(0)
    const money = await as(c)('money.summary', {})
    const ledger = await as(c)('money.ledger', {})
    expect(ledger.pending.some((row) => row.ref === bookingId || row.actions.some((action) => action.command === 'money.claimAnswer'))).toBe(false)
    expect(money.claimChecks!.rows[0]).toMatchObject({ bookingId, text: expect.stringMatching(/^Did you get Dave’s \$40 by Venmo for the lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\?$/), yesLabel: 'Yes, I got it', noLabel: 'No, it never came' })
    const yes = await as(c)('money.claimAnswer', { checkId: money.claimChecks!.rows[0].id, got: true })
    expect(yes.message).toBe('Recorded. Send Dave $40 back by Venmo; it’s on Money.')
    expect(await received(bookingId)).toBe(4000)
    expect((await as(c)('money.summary', {})).toRefund).toEqual([expect.objectContaining({ bookingId, amountCents: 4000, method: 'venmo' })])
  })

  it('a late cancel answered Yes sends back only what the policy gives back; No owes nothing and tells the family', async () => {
    const late = await claimedLesson(true)
    await as(late.dave)('bookings.cancel', { bookingId: late.bookingId })
    await answerClaimChecks(late.c, true)
    expect((await as(late.c)('money.summary', {})).toRefund).toEqual([expect.objectContaining({ bookingId: late.bookingId, amountCents: 2000 })])
    const never = await claimedLesson()
    await as(never.dave)('bookings.cancel', { bookingId: never.bookingId })
    await answerClaimChecks(never.c, false)
    expect(await received(never.bookingId)).toBe(0)
    expect((await as(never.c)('money.summary', {})).toRefund).toEqual([])
    const [note] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.not_received'`, [never.dave.userId])
    expect(note.body).toBe('Coach didn’t get your $40, so there’s nothing to send back. If you did send it, message Coach.')
  })

  it('a no-show answered No leaves the fee to pay', async () => {
    const { c, sessionId, bookingId } = await claimedLesson()
    await startSession(sessionId, 2)
    await as(c)('bookings.attendance', { bookingId, outcome: 'no_show' })
    expect(await received(bookingId)).toBe(0)
    await answerClaimChecks(c, false)
    const [b] = await db.query<{ pay: string; due: number | null }>(`SELECT payment_status AS pay, balance_due_cents AS due FROM bookings WHERE id = $1`, [bookingId])
    expect(b).toEqual({ pay: 'due', due: 2000 })
  })
})
