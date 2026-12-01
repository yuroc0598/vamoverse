import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, formatDateTime, weekdayOf, zonedToUtc } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { answerClaimChecks, makePaidSeries, makeProvider, makeSeries, makeUser, payCheckout, startSession, verifySafety, openPayWindow } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

async function juniorStudent(coach: ProviderActor) {
  const dave = await makeUser('Dave Kim')
  const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
  await as(dave)('clients.join', { slug: (await as(coach)('provider.settings', {})).slug, playerId: leo.id })
  return { dave, leo }
}

async function studentSeries(coach: ProviderActor, playerId: string, title = 'Private lesson') {
  return as(coach)('offerings.create', {
    kind: 'private', title, capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60,
    repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId, allowOverlap: true,
  } as never)
}

const unread = async (userId: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL`, [userId]))[0].n

describe('stopping a series offers to cancel the booked lessons in one go', () => {
  it('cancels every booked lesson with one family message and the money line, and says who was told', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { dave, leo } = await juniorStudent(coach)
    const created = await studentSeries(coach, leo.id)
    const n = created.booked
    expect(created.message).toBe(`Published. Dave Kim was invited to all ${n} lessons.`)
    const preview = await as(coach)('offerings.stopPreview', { offeringId: created.offering.id })
    expect(preview).toMatchObject({
      title: `Stop Leo’s ${DAYS[weekdayOf(daysFromToday(2))]} lessons?`, bookedCount: 0,
      cancelLabel: 'Withdraw them and stop', keepLabel: null, backLabel: 'Back',
    })
    expect(preview.body).toBe(`${n} invitations Dave hasn’t confirmed yet will be withdrawn. Withdraw them and stop?`)
    const [first] = await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1`, [created.offering.id])
    await as(dave)('bookings.acceptInvite', { bookingId: first.id, method: 'cash' })
    await as(coach)('bookings.markPaid', { bookingId: first.id, method: 'cash' })
    const before = (await db.query(`SELECT 1 FROM notifications WHERE user_id = $1`, [dave.userId])).length
    const done = await as(coach)('offerings.archive', { offeringId: created.offering.id, cancelBooked: true })
    expect(done).toEqual({ keptWithBookings: 0, cancelledCount: n, message: `Stopped. ${n} lessons cancelled; Dave Kim was told.`, goTo: 'lessons' })
    expect(await db.query(`SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled'`, [created.offering.id])).toHaveLength(0)
    const sent = await db.query<{ kind: string; title: string; body: string }>(`SELECT kind, title, body FROM notifications WHERE user_id = $1 ORDER BY created_at OFFSET $2`, [dave.userId, before])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ kind: 'session.cancelled', title: 'Private lesson with Coach Alex has stopped.' })
    expect(sent[0].body).toMatch(new RegExp(`^Leo’s lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2} is cancelled\\. The ${n - 1} invitations for .+ are withdrawn\\. Coach will send your \\$90 back in cash\\.$`))
    expect(await db.query<{ cents: number }>(`SELECT amount_cents AS cents FROM refunds_due WHERE booking_id = $1`, [first.id])).toEqual([{ cents: 9000 }])
  })

  it('stops and keeps only confirmed lessons, always withdrawing invitations, and a series with nothing booked just stops', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { dave, leo } = await juniorStudent(coach)
    const created = await studentSeries(coach, leo.id)
    await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, method: 'cash' })
    const kept = await as(coach)('offerings.archive', { offeringId: created.offering.id, cancelBooked: false })
    expect(kept).toEqual({ keptWithBookings: 1, cancelledCount: 0, message: 'Stopped. 1 booked lesson stays on your schedule.', goTo: 'lessons' })
    expect(await db.query(`SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled'`, [created.offering.id])).toHaveLength(1)
    const { offering } = await makeSeries(coach, { title: 'Tuesday Clinic', repeatWeekdays: [weekdayOf(daysFromToday(3))], startDate: daysFromToday(3) })
    expect(await as(coach)('offerings.stopPreview', { offeringId: offering.id })).toMatchObject({ title: 'Stop Tuesday Clinic?', bookedCount: 0, cancelLabel: null, keepLabel: 'Stop' })
    expect((await as(coach)('offerings.archive', { offeringId: offering.id })).message).toBe('Stopped.')
  })

  it('shows a student series as not confirmed, then how many are confirmed, and lists every date', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { dave, leo } = await juniorStudent(coach)
    const created = await studentSeries(coach, leo.id)
    const view = await as(coach)('offerings.get', { offeringId: created.offering.id })
    expect(view).toMatchObject({ statusText: 'Leo Kim · not confirmed', inviteText: 'Invitation sent to Dave Kim · not confirmed yet', upcomingTitle: `${created.booked} lessons` })
    expect(view.upcoming).toHaveLength(created.booked)
    expect(view.upcoming[0].whoText).toBe('Leo Kim · invited · not confirmed yet')
    expect(view.upcoming[0].statusLabel).toBe('Invited · not confirmed yet')
    await as(dave)('bookings.acceptInvite', { bookingId: (await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1`, [created.offering.id]))[0].id, method: 'cash' })
    expect((await as(coach)('offerings.get', { offeringId: created.offering.id })).statusText).toBe(`Leo Kim · 1 of ${created.booked} confirmed`)
    const tab = await as(coach)('offerings.tab', { kind: 'lessons', schedule: 'weekly' })
    expect(tab.offerings[0]).toMatchObject({ statusLabel: `Leo Kim · 1 of ${created.booked} confirmed`, seriesText: `Every ${DAYS[weekdayOf(daysFromToday(2))]} 5 PM · Leo Kim · no end date` })
  })
})

describe('Sent back clears the coach’s “Send … money back” notice', () => {
  it('removes the bell entry and its unread count', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['cash'], priceCents: 4000 })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await openPayWindow(sessionId)
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'cash' })
    await as(coach)('bookings.cancel', { bookingId: booking.id })
    expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'payment.refund_directly'`, [coach.userId])).toHaveLength(1)
    const count = await unread(coach.userId)
    await as(coach)('bookings.refundSent', { bookingId: booking.id })
    expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'payment.refund_directly'`, [coach.userId])).toHaveLength(0)
    expect(await unread(coach.userId)).toBe(count - 1)
  })
})

async function camp(twoDayCapacity: number | null = null, audience = 'adults') {
  const coach = await makeProvider()
  if (audience === 'juniors') await verifySafety(coach)
  const start = daysFromToday(10)
  const created = await as(coach)('events.create', {
    title: 'Camp', audience, methods: ['cash'], capacity: 10,
    schedule: { startDate: start, endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'Whole camp', priceCents: 30000 }, { label: 'Two days', priceCents: 20000, capacity: twoDayCapacity, dates: [start, daysFromToday(11)] }],
  } as never)
  await as(coach)('events.publish', { eventId: created.event.id })
  const view = await as(coach)('events.get', { eventId: created.event.id })
  const join = async (name: string, optionId: string) => {
    const player = await makeUser(name)
    const signed = await as(player)('events.register', { eventId: created.event.id, optionId, playerId: player.playerId!, photoConsent: true, method: 'cash' } as never)
    return { player, registrationId: signed.registration.id }
  }
  return { coach, eventId: created.event.id, whole: view.options[0], two: view.options[1], join }
}

describe('camps', () => {
  it('moves into a full group over its limit, like Admit, without changing the limit, and says who was told', async () => {
    const c = await camp(1)
    await c.join('Bo Lee', c.two.id)
    const ann = await c.join('Ann Ray', c.whole.id)
    const target = (await as(c.coach)('events.moveTargets', { registrationId: ann.registrationId })).targets.find((t) => t.optionId === c.two.id)!
    expect(target).toMatchObject({ allowed: true, full: true, confirm: expect.stringMatching(/^Two days is full \(1 spot\)\. Move Ann anyway\? That makes 2 players\. /) })
    const moved = await as(c.coach)('events.moveRegistration', { registrationId: ann.registrationId, toOptionId: c.two.id })
    expect(moved.message).toBe('Ann moved to Two days. Ann Ray was told and asked to pay $200.')
    expect((await db.query<{ capacity: number }>(`SELECT capacity FROM event_options WHERE id = $1`, [c.two.id]))[0].capacity).toBe(1)
  })

  it('two moves into the same full group at once both go in, and the limit stays the coach’s', async () => {
    const c = await camp(1)
    await c.join('Bo Lee', c.two.id)
    const ann = await c.join('Ann Ray', c.whole.id)
    const cy = await c.join('Cy Park', c.whole.id)
    const results = await Promise.allSettled([ann, cy].map((r) => as(c.coach)('events.moveRegistration', { registrationId: r.registrationId, toOptionId: c.two.id })))
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
    expect((await db.query<{ capacity: number; taken: number }>(
      `SELECT o.capacity, (SELECT count(*)::int FROM event_registrations r WHERE r.option_id = o.id AND r.status = 'confirmed') AS taken FROM event_options o WHERE o.id = $1`, [c.two.id]))[0]).toEqual({ capacity: 1, taken: 3 })
  })

  it('shows each group’s days, price and spots, and names the payer in money texts', async () => {
    const c = await camp(1, 'juniors')
    expect(c.two).toMatchObject({ seatsText: '1 spot left', summary: expect.stringMatching(/^[A-Z][a-z]{2}–[A-Z][a-z]{2} · [A-Z][a-z]{2} \d{1,2}–\d{1,2} · \$200 · 1 spot left$|^[A-Z][a-z]{2}–[A-Z][a-z]{2} · [A-Z][a-z]{2} \d{1,2} – [A-Z][a-z]{2} \d{1,2} · \$200 · 1 spot left$/) })
    const dave = await makeUser('Dave Kim')
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'orange_ball' } }))!
    const signed = await as(dave)('events.register', { eventId: c.eventId, optionId: c.whole.id, playerId: mia.id, photoConsent: true, method: 'cash' } as never)
    await as(c.coach)('events.markPaid', { registrationId: signed.registration.id, method: 'cash' })
    const removed = await as(c.coach)('events.removeRegistration', { registrationId: signed.registration.id, refund: 'full' })
    expect(removed.message).toBe('Removed Mia Kim. Send Dave Kim $300 back in cash.')
    const row = (await as(c.coach)('events.registrations', { eventId: c.eventId })).find((r) => r.registrationId === signed.registration.id)!
    expect(row).toMatchObject({ whoText: 'Mia Kim · parent Dave Kim', paymentText: '$300 to send back in cash', refundDirect: { confirm: 'Did you send Dave Kim $300 in cash?' } })
  })
})

describe('Mark paid can be undone for 10 minutes', () => {
  async function owed() {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Development', methods: ['cash', 'venmo'], priceCents: 3500 })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    return { coach, maya, sessionId, bookingId: booking.id }
  }

  it('puts the lesson back to not paid and reverses the receipt', async () => {
    const { coach, bookingId } = await owed()
    const marked = await as(coach)('bookings.markPaid', { bookingId, method: 'cash' })
    expect(marked).toMatchObject({ message: 'Marked paid', undoLabel: 'Undo', paymentStatus: 'paid_external' })
    expect(new Date(marked.undoUntil).getTime() - Date.now()).toBeGreaterThan(9 * 60_000)
    expect(await db.query(`SELECT 1 FROM outside_receipts WHERE booking_id = $1`, [bookingId])).toHaveLength(1)
    const undone = await as(coach)('bookings.unmarkPaid', { bookingId })
    expect(undone).toMatchObject({ message: 'Back to not paid', paymentStatus: 'due', payMethod: 'venmo' })
    expect((await db.query<{ n: number }>(`SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts WHERE booking_id = $1`, [bookingId]))[0].n).toBe(0)
    expect((await as(coach)('money.summary', {})).collectedCents).toBe(0)
  })

  it('brings back an “I sent it” claim, and refuses after 10 minutes or once the money moved', async () => {
    const { coach, maya, sessionId, bookingId } = await owed()
    await as(maya)('bookings.markSent', { bookingId, method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId })
    await as(coach)('bookings.unmarkPaid', { bookingId })
    expect((await as(coach)('sessions.roster', { sessionId }))[0].sentClaim).toMatchObject({ method: 'venmo', amountCents: 3500 })
    await as(coach)('bookings.markPaid', { bookingId })
    await db.query(`UPDATE bookings SET paid_external_at = now() - interval '11 minutes' WHERE id = $1`, [bookingId])
    await expect(as(coach)('bookings.unmarkPaid', { bookingId })).rejects.toMatchObject({ details: { reason: 'undo_expired' } })
    await db.query(`UPDATE bookings SET paid_external_at = now() WHERE id = $1`, [bookingId])
    await as(coach)('bookings.cancel', { bookingId })
    await expect(as(coach)('bookings.unmarkPaid', { bookingId })).rejects.toMatchObject({ details: { reason: 'undo_blocked' } })
  })

  it('undoes a camp Mark paid too', async () => {
    const c = await camp()
    const ann = await c.join('Ann Ray', c.whole.id)
    await as(c.coach)('events.markPaid', { registrationId: ann.registrationId, method: 'cash' })
    const undone = await as(c.coach)('events.unmarkPaid', { registrationId: ann.registrationId })
    expect(undone).toMatchObject({ message: 'Back to not paid' })
    expect((await db.query(`SELECT payment_status, paid_external_cents FROM event_registrations WHERE id = $1`, [ann.registrationId]))[0]).toEqual({ payment_status: 'due', paid_external_cents: 0 })
    expect((await db.query<{ n: number }>(`SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM outside_receipts WHERE registration_id = $1`, [ann.registrationId]))[0].n).toBe(0)
  })

  it('offers Mark paid on a confirmed pay-later lesson before it starts, naming the lesson', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { dave, leo } = await juniorStudent(coach)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60, playerId: leo.id, allowOverlap: true,
    } as never)
    await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id })
    const [row] = await as(coach)('sessions.roster', { sessionId: created.sessionId! })
    expect(row.actions.markPaid).toBe(true)
    expect(row.markPaidConfirm).toMatch(/^Mark Leo Kim’s \$90 for Private lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2} paid\? How did they pay\?$/)
  })
})

describe('student page', () => {
  it('Mark paid doesn’t change what’s upcoming, and paid items show under Paid', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { dave, leo } = await juniorStudent(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Development', audience: 'juniors', methods: ['cash'], priceCents: 3500 })
    const { booking } = await as(dave)('bookings.create', { sessionId, playerIds: [leo.id], method: 'cash' })
    const before = (await as(coach)('clients.list', {}))[0]
    expect(before).toMatchObject({ upcoming: 1, upcomingText: '1 lesson', whoText: 'Leo Kim · parent Dave Kim' })
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'cash' })
    expect((await as(coach)('clients.list', {}))[0]).toMatchObject({ upcoming: 1, upcomingText: '1 lesson' })
    const page = await as(coach)('clients.get', { playerId: leo.id })
    expect(page.paid).toBeNull()
    expect(page.comingUp!.rows[0]).toMatchObject({ bookingId: booking.id, paymentText: 'Paid · Cash · $35', markPaidConfirm: null })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    expect((await as(coach)('clients.get', { playerId: leo.id })).paid).toMatchObject({ title: 'Paid (last 90 days)', rows: [{ bookingId: booking.id, title: 'Junior Development', text: 'Paid · Cash · $35' }] })
  })
})

describe('week cards', () => {
  it('a camp with no sign-ups waits under Not booked yet; once someone signs up its hours count', async () => {
    const coach = await makeProvider()
    const created = await as(coach)('events.create', {
      title: 'Holiday Mini Camp', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: daysFromToday(1), endDate: daysFromToday(3), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All days', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const week = async () => (await as(coach)('calendar.weeks', { from: daysFromToday(0), count: 1, weekStart: weekdayOf(daysFromToday(0)) })).weeks[0]
    expect(await week()).toMatchObject({ hours: null, events: null, notBooked: 'Not booked yet: Holiday Mini Camp (no sign-ups yet)', emptyText: null })
    const ann = await makeUser('Ann Ray')
    const view = await as(coach)('events.get', { eventId: created.event.id })
    await as(ann)('events.register', { eventId: created.event.id, optionId: view.options[0].id, playerId: ann.playerId!, photoConsent: true, method: 'cash' } as never)
    expect(await week()).toMatchObject({ hours: '9 h on court', events: expect.stringMatching(/^Holiday Mini Camp · [A-Z][a-z]{2} [0-9]{1,2}(–[0-9]{1,2}| – [A-Z][a-z]{2} [0-9]{1,2})$/), notBooked: null })
  })
})

describe('attendance', () => {
  it('a no-show keeps the spot, and the confirm says what happens by the real policy', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    await as(coach)('provider.update', { noShowFeePct: 100 })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Development', audience: 'all', methods: ['cash'], priceCents: 3500 })
    const { dave, leo } = await juniorStudent(coach)
    const maya = await makeUser('Maya Chen')
    await as(dave)('bookings.create', { sessionId, playerIds: [leo.id], method: 'cash' })
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await openPayWindow(sessionId)
    await startSession(sessionId, 1)
    const roster = await as(coach)('sessions.roster', { sessionId })
    expect(roster.find((r) => r.playerName === 'Leo Kim')!.noShowConfirm).toBe('Mark Leo Kim as a no-show? Dave Kim still pays your $35 no-show fee in cash, and Dave will be told.')
    expect(roster.find((r) => r.playerName === 'Maya Chen')!.noShowConfirm).toBe('Mark Maya Chen as a no-show? Maya Chen still pays your $35 no-show fee in cash, and Maya will be told.')
    await as(coach)('provider.update', { noShowFeePct: 25 })
    expect((await as(coach)('sessions.roster', { sessionId })).find((r) => r.playerName === 'Maya Chen')!.noShowConfirm).toBe('Mark Maya Chen as a no-show? Maya Chen still pays your $8.75 no-show fee in cash, and Maya will be told.')
    await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'no_show' })
    expect((await as(coach)('sessions.get', { sessionId })).seatsTaken).toBe(2)
  })
})

describe('cancel and rain-out', () => {
  it('the cancel confirm follows the money, the result counts who was told, and the calendar keeps the name', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [unpaid, paid] } = await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, methods: ['cash', 'venmo'], priceCents: 4000, repeatWeekdays: [weekdayOf(daysFromToday(2))] })
    const maya = await makeUser('Maya Chen')
    const sarah = await makeUser('Sarah Patel')
    await as(maya)('bookings.create', { sessionId: unpaid, method: 'cash' })
    await openPayWindow(unpaid)
    const { booking } = await as(sarah)('bookings.create', { sessionId: paid, method: 'venmo' })
    await openPayWindow(paid)
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    const one = await as(coach)('sessions.get', { sessionId: unpaid })
    const date = formatDateTime(one.startsAt, one.timezone, { hour: undefined, minute: undefined })
    expect(one.cancelConfirm).toBe(`Cancel Private on ${date}? Maya Chen hasn’t paid, so there’s nothing to refund. Maya will be told.`)
    expect(one.rainOutConfirm).toBe(`Cancel your lesson on ${date}? Maya Chen hasn’t paid, so there’s nothing to refund. Maya will be told.`)
    expect((await as(coach)('sessions.get', { sessionId: paid })).cancelConfirm).toMatch(/Sarah Patel gets \$40 back\. You send it by Venmo\. Sarah will be told\.$/)
    expect((await as(coach)('sessions.cancel', { sessionId: unpaid, reason: null })).message).toBe('Cancelled 1 lesson. 1 player was told.')
    const { days } = await as(coach)('calendar.days', { from: daysFromToday(2), to: daysFromToday(2) })
    expect(days[0].items[0]).toMatchObject({ who: 'Maya Chen', statusLabel: 'Cancelled', cancelled: true })
  })
})

describe('review fixes', () => {
  it('a no-show on a pay-later lesson leaves only the fee owed: 0%, 25%, 100%, cash and card after', async () => {
    for (const [pct, owed] of [[0, 0], [25, 1000], [100, 4000]] as const) {
      await resetDb()
      const coach = await makeProvider()
      await as(coach)('provider.update', { noShowFeePct: pct })
      const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['cash'], priceCents: 4000 })
      const maya = await makeUser('Maya Chen')
      const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
      await openPayWindow(sessionId)
      await startSession(sessionId, 1)
      await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'no_show' })
      const [row] = await as(coach)('sessions.roster', { sessionId })
      expect(row.owedCents).toBe(owed)
      expect(row.paymentStatus).toBe(owed ? 'due' : 'waived')
      expect(((await as(coach)('money.summary', {})).owed.find((o) => o.bookingId === booking.id)?.amountCents) ?? 0).toBe(owed)
    }
    for (const [pct, fee] of [[0, null], [25, 2000], [100, 8000]] as const) {
      await resetDb()
      const { coach, sessionIds } = await makePaidSeries({ methods: ['card'], cardTiming: 'after_session', priceCents: 8000, kind: 'private', capacity: 1, repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
      await as(coach)('provider.update', { noShowFeePct: pct })
      const maya = await makeUser('Maya Chen')
      const first = await as(maya)('bookings.create', { sessionId: sessionIds[0] })
      await payCheckout(first.checkoutUrl)
      await db.query(`UPDATE bookings SET payment_status = 'failed' WHERE id = $1`, [first.booking.id])
      await startSession(sessionIds[0], 1)
      await as(coach)('bookings.attendance', { bookingId: first.booking.id, outcome: 'no_show' })
      const charges = await db.query<{ amount: number }>(`SELECT amount_cents AS amount FROM payments WHERE booking_id = $1 AND purpose = 'no_show_fee' AND status <> 'canceled'`, [first.booking.id])
      expect(charges.map((c) => c.amount)).toEqual(fee ? [fee] : [])
      expect((await db.query<{ s: string }>(`SELECT payment_status AS s FROM bookings WHERE id = $1`, [first.booking.id]))[0].s).toBe(fee ? 'paid' : 'waived')
      const [notice] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.no_show'`, [maya.userId])
      expect(notice.body).toMatch(fee ? /No-show fee: \$[\d.]+, charged to your card \(\$[\d.]+ with the card fee\)\./ : /No fee this time\./)
    }
  })

  it('Undo is refused once a card payment for that lesson settled or changed after Mark paid', async () => {
    const { coach, sessionIds } = await makePaidSeries({ methods: ['card'], cardTiming: 'after_session', priceCents: 9000, kind: 'private', capacity: 1, repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const maya = await makeUser('Maya Chen')
    const first = await as(maya)('bookings.create', { sessionId: sessionIds[0] })
    await payCheckout(first.checkoutUrl)
    await db.query(`UPDATE payment_methods SET id = id || '0002' WHERE user_id = $1`, [maya.userId])
    await startSession(sessionIds[0], 1)
    await as(coach)('bookings.attendance', { bookingId: first.booking.id, outcome: 'attended' })
    expect((await db.query<{ s: string }>(`SELECT payment_status AS s FROM bookings WHERE id = $1`, [first.booking.id]))[0].s).toBe('failed')
    await as(coach)('bookings.markPaid', { bookingId: first.booking.id, method: 'cash' })
    const [charge] = await db.query<{ id: string; status: string }>(`SELECT id, status FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [first.booking.id])
    expect(charge.status).toBe('canceled')
    await db.query(`UPDATE payments SET status = 'succeeded' WHERE id = $1`, [charge.id])
    await expect(as(coach)('bookings.unmarkPaid', { bookingId: first.booking.id })).rejects.toMatchObject({ details: { reason: 'undo_blocked' } })
    await db.query(`UPDATE payments SET status = 'canceled' WHERE id = $1`, [charge.id])
    await db.query(`UPDATE payments SET updated_at = now() + interval '1 second' WHERE booking_id = $1 AND purpose = 'card_setup'`, [first.booking.id])
    await expect(as(coach)('bookings.unmarkPaid', { bookingId: first.booking.id })).rejects.toMatchObject({ details: { reason: 'undo_blocked' } })
  })

  it('Mark paid in cash on a declined card-after lesson works, and Undo puts the card back', async () => {
    const { coach, sessionIds } = await makePaidSeries({ methods: ['card'], cardTiming: 'after_session', priceCents: 9000, kind: 'private', capacity: 1, repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const maya = await makeUser('Maya Chen')
    const first = await as(maya)('bookings.create', { sessionId: sessionIds[0] })
    await payCheckout(first.checkoutUrl)
    await db.query(`UPDATE payment_methods SET id = id || '0002' WHERE user_id = $1`, [maya.userId])
    await startSession(sessionIds[0], 1)
    await as(coach)('bookings.attendance', { bookingId: first.booking.id, outcome: 'attended' })
    expect(await as(coach)('bookings.markPaid', { bookingId: first.booking.id, method: 'cash' })).toMatchObject({ paymentStatus: 'paid_external', payMethod: 'cash' })
    expect(await as(coach)('bookings.unmarkPaid', { bookingId: first.booking.id })).toMatchObject({ paymentStatus: 'failed', payMethod: 'card', cardTiming: 'after_session' })
    expect((await db.query<{ status: string }>(`SELECT status FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [first.booking.id]))[0].status).toBe('failed')
  })

  it('correcting a 0% no-show back to attended counts an “I sent it” claim as paid, unless that money was already sent back', async () => {
    for (const sentBack of [false, true]) {
      await resetDb()
      const coach = await makeProvider()
      await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
      await as(coach)('provider.update', { noShowFeePct: 0 })
      const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['venmo'], priceCents: 3500 })
      const maya = await makeUser('Maya Chen')
      const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
      await openPayWindow(sessionId)
      await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
      await startSession(sessionId, 1)
      await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'no_show' })
      await answerClaimChecks(coach)
      expect(await db.query(`SELECT 1 FROM refunds_due WHERE booking_id = $1 AND sent_at IS NULL`, [booking.id])).toHaveLength(1)
      if (sentBack) await as(coach)('bookings.refundSent', { bookingId: booking.id })
      await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'attended' })
      const [row] = await as(coach)('sessions.roster', { sessionId })
      expect(await db.query(`SELECT 1 FROM refunds_due WHERE booking_id = $1 AND sent_at IS NULL`, [booking.id])).toHaveLength(0)
      expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'payment.refund_directly'`, [coach.userId])).toHaveLength(0)
      expect(await db.query(`SELECT 1 FROM outside_receipts WHERE booking_id = $1`, [booking.id])).toHaveLength(1)
      const money = await as(coach)('money.summary', {})
      if (sentBack) {
        expect(row).toMatchObject({ status: 'attended', paymentStatus: 'due', owedCents: 3500 })
        expect(money.collectedCents - money.refundedCents).toBe(0)
      } else {
        expect(row).toMatchObject({ status: 'attended', paymentStatus: 'paid_external', owedCents: 0 })
        expect(money).toMatchObject({ collectedCents: 3500, refundedCents: 0 })
      }
    }
  })

  it('stopping a series also cancels future dates that only have declined or gone bookings, and the calendar hides them', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { dave, leo } = await juniorStudent(coach)
    const created = await studentSeries(coach, leo.id)
    const [first] = await db.query<{ id: string; sessionId: string; startsAt: Date }>(
      `SELECT b.id, b.session_id AS "sessionId", s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at LIMIT 1`, [created.offering.id])
    await as(dave)('bookings.declineInvite', { bookingId: first.id })
    await as(coach)('offerings.archive', { offeringId: created.offering.id, cancelBooked: false })
    expect((await db.query<{ status: string }>(`SELECT status FROM sessions WHERE id = $1`, [first.sessionId]))[0].status).toBe('cancelled')
    const { days } = await as(coach)('calendar.days', { from: daysFromToday(2), to: daysFromToday(2) })
    expect(days[0].items.map((i) => i.link.sessionId)).not.toContain(first.sessionId)
    expect(days[0].canAdd).toBe(true)
  })

  it('a day whose only lesson is late still offers a +: the usual time if it fits before, else the first free hour from 7 AM', async () => {
    const { startOn } = await import('@/server/modules/schedule/offerings')
    const LA = 'America/Los_Angeles'
    const now = new Date('2026-11-30T03:40:00Z')
    const late = [{ startsAt: zonedToUtc('2026-12-01', '21:00', LA), endsAt: zonedToUtc('2026-12-01', '22:00', LA) }]
    expect(startOn('2026-12-01', LA, now, late)).toEqual({ date: '2026-12-01', time: '18:00' })
    expect(startOn('2026-12-01', LA, now, late, '21:00')).toEqual({ date: '2026-12-01', time: '07:00' })
    const full = Array.from({ length: 15 }, (_, i) => ({ startsAt: zonedToUtc('2026-12-01', `${String(7 + i).padStart(2, '0')}:00`, LA), endsAt: zonedToUtc('2026-12-01', `${String(8 + i).padStart(2, '0')}:00`, LA) }))
    expect(startOn('2026-12-01', LA, now, full)).toBeNull()
    expect(startOn('2026-11-29', LA, new Date('2026-11-30T06:30:00Z'), [])).toBeNull()
  })

  it('confirm texts say the real card refund, card fee included, and match what is refunded', async () => {
    const { coach, sessionIds: [sessionId] } = await makePaidSeries({ kind: 'private', title: 'Private', capacity: 1, priceCents: 4000 })
    const sarah = await makeUser('Sarah Patel')
    const booked = await as(sarah)('bookings.create', { sessionId, method: 'card' })
    await payCheckout(booked.checkoutUrl)
    const confirm = (await as(coach)('sessions.get', { sessionId })).cancelConfirm!
    const amount = Number(confirm.match(/Sarah Patel gets \$([\d.]+) back on their card\./)![1]) * 100
    expect(amount).toBeGreaterThan(4000)
    await as(coach)('sessions.cancel', { sessionId, reason: null })
    const [refunded] = await db.query<{ cents: number }>(`SELECT (refund_requested_cents + fee_refund_requested_cents)::int AS cents FROM payments WHERE booking_id = $1 AND status <> 'canceled' AND purpose = 'booking'`, [booked.booking.id])
    expect(refunded.cents).toBe(Math.round(amount))
  })

  it('a 0% no-show confirm on a card-paid lesson names the full refund with the fee', async () => {
    const { coach, sessionIds: [sessionId] } = await makePaidSeries({ kind: 'private', title: 'Private', capacity: 1, priceCents: 4000 })
    await as(coach)('provider.update', { noShowFeePct: 0 })
    const sarah = await makeUser('Sarah Patel')
    const booked = await as(sarah)('bookings.create', { sessionId, method: 'card' })
    await payCheckout(booked.checkoutUrl)
    await startSession(sessionId, 1)
    const [row] = await as(coach)('sessions.roster', { sessionId })
    const amount = Number(row.noShowConfirm!.match(/so all \$([\d.]+) goes back to their card/)![1]) * 100
    await as(coach)('bookings.attendance', { bookingId: booked.booking.id, outcome: 'no_show' })
    const [refunded] = await db.query<{ cents: number }>(`SELECT (refund_requested_cents + fee_refund_requested_cents)::int AS cents FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [booked.booking.id])
    expect(refunded.cents).toBe(Math.round(amount))
    expect(amount).toBeGreaterThan(4000)
  })
})

describe('editing a camp never drops a group limit by accident', () => {
  it('a description-only edit, or options sent without capacity or dates, keeps every group limit and its days; only an explicit null clears it', async () => {
    const coach = await makeProvider()
    const start = daysFromToday(10)
    const created = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['cash'], capacity: 12,
      schedule: { startDate: start, endDate: daysFromToday(14), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [{ label: 'Whole week', priceCents: 42500 }, { label: 'Mon–Wed', priceCents: 27000, capacity: 1, dates: [start, daysFromToday(11), daysFromToday(12)] }],
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const view = await as(coach)('events.get', { eventId: created.event.id })
    const [whole, monWed] = view.options
    expect([whole.groupCapacity, monWed.groupCapacity]).toEqual([null, 1])
    const mia = await makeUser('Mia Kim')
    const ava = await makeUser('Ava Patel')
    for (const p of [mia, ava]) await as(p)('events.register', { eventId: created.event.id, optionId: monWed.id, playerId: p.playerId!, photoConsent: true, method: 'cash' } as never)
    const state = async () => (await db.query<{ capacity: number | null; days: number }>(`SELECT capacity, cardinality(day_ids) AS days FROM event_options WHERE event_id = $1 ORDER BY position`, [created.event.id]))
    const avaStatus = async () => (await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE player_id = $1`, [ava.playerId]))[0].status
    expect(await state()).toEqual([{ capacity: null, days: 5 }, { capacity: 1, days: 3 }])
    expect(await avaStatus()).toBe('waitlisted')
    await as(coach)('events.update', { eventId: created.event.id, description: 'Bring water and a hat.' } as never)
    expect(await state()).toEqual([{ capacity: null, days: 5 }, { capacity: 1, days: 3 }])
    await as(coach)('events.update', { eventId: created.event.id, description: 'Bring water.', options: view.options.map((o) => ({ id: o.id, label: o.label, priceCents: o.priceCents })) } as never)
    expect(await state()).toEqual([{ capacity: null, days: 5 }, { capacity: 1, days: 3 }])
    expect(await avaStatus()).toBe('waitlisted')
    await as(coach)('events.update', { eventId: created.event.id, options: view.options.map((o) => ({ id: o.id, label: o.label, priceCents: o.priceCents, capacity: null })) } as never)
    expect((await state())[1].capacity).toBeNull()
    expect(await avaStatus()).not.toBe('waitlisted')
  })

  it('a group limit can’t go below who is in it, and new days can’t push a day over the daily limit', async () => {
    const c = await camp(2)
    await c.join('Bo Lee', c.two.id)
    await c.join('Cy Park', c.two.id)
    const options = (patch: Record<string, unknown>) => [{ id: c.whole.id, label: c.whole.label, priceCents: c.whole.priceCents }, { id: c.two.id, label: c.two.label, priceCents: c.two.priceCents, ...patch }]
    await expect(as(c.coach)('events.update', { eventId: c.eventId, options: options({ capacity: 1 }) } as never))
      .rejects.toMatchObject({ message: '2 people are in Two days; its limit can’t go below that.', details: { reason: 'capacity_below_taken' } })
    await as(c.coach)('events.update', { eventId: c.eventId, options: options({ capacity: 2 }) } as never)
    await c.join('Dee Fox', c.whole.id)
    await as(c.coach)('events.update', { eventId: c.eventId, capacity: 3 } as never)
    await expect(as(c.coach)('events.update', { eventId: c.eventId, capacity: 2 } as never)).rejects.toMatchObject({ details: { reason: 'capacity_below_taken' } })
    await expect(as(c.coach)('events.update', { eventId: c.eventId, capacity: 2, options: options({}) } as never)).rejects.toMatchObject({ details: { reason: 'capacity_below_taken' } })
    await c.join('Eve Lin', c.whole.id)
    await as(c.coach)('events.update', { eventId: c.eventId, capacity: 4 } as never)
    const lone = await as(c.coach)('events.update', { eventId: c.eventId, options: [...options({}), { label: 'Day 3', priceCents: 10000, dates: [daysFromToday(12)] }] } as never)
    const day3 = lone.options.find((o) => o.label === 'Day 3')!
    const twoDays = async () => (await db.query<{ days: string[] }>(`SELECT day_ids AS days FROM event_options WHERE id = $1`, [c.two.id]))[0].days
    const before = await twoDays()
    await c.join('Gus Orr', day3.id)
    await c.join('Hal Poe', day3.id)
    await expect(as(c.coach)('events.update', { eventId: c.eventId, options: [...options({ dates: [daysFromToday(11), daysFromToday(12)] }), { id: day3.id, label: 'Day 3', priceCents: 10000 }] } as never))
      .rejects.toMatchObject({ message: 'With those days, 6 people would be there on the busiest day. The daily limit is 4.', details: { reason: 'capacity_below_taken' } })
    expect(await twoDays()).toEqual(before)
  })

  it('a group with a gap in its days keeps exactly those days when an edit leaves them out', async () => {
    const coach = await makeProvider()
    const d = (n: number) => daysFromToday(20 + n)
    const created = await as(coach)('events.create', {
      title: 'Summer Camp', audience: 'adults', methods: ['cash'], capacity: 12,
      schedule: { startDate: d(0), endDate: d(12), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [{ label: 'Week 1', priceCents: 30000, dates: [d(0), d(1), d(2), d(12)] }, { label: 'Week 2', priceCents: 30000, dates: [d(7), d(8), d(9)] }],
    } as never)
    const dates = async () => (await db.query<{ dates: string[] }>(
      `SELECT ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY(o.day_ids) ORDER BY d.date) AS dates FROM event_options o WHERE o.event_id = $1 ORDER BY o.position`, [created.event.id])).map((r) => r.dates)
    const was = await dates()
    expect(was[0]).toEqual([d(0), d(1), d(2), d(12)])
    const view = await as(coach)('events.get', { eventId: created.event.id })
    await as(coach)('events.update', { eventId: created.event.id, title: 'Summer Camp 2', options: view.options.map((o) => ({ id: o.id, label: o.label, priceCents: o.priceCents })) } as never)
    expect(await dates()).toEqual(was)
  })

  it('move and admit say the coach’s own limit when more are in than the limit allows', async () => {
    const c = await camp(3)
    for (const name of ['Bo Lee', 'Cy Park', 'Dee Fox']) await c.join(name, c.two.id)
    const leo = await c.join('Leo Kim', c.whole.id)
    const target = async () => (await as(c.coach)('events.moveTargets', { registrationId: leo.registrationId })).targets.find((t) => t.optionId === c.two.id)!
    expect((await target()).confirm).toMatch(/^Two days is full \(3 spots\)\. Move Leo anyway\? That makes 4 players\. /)
    await db.query(`UPDATE event_options SET capacity = 2 WHERE id = $1`, [c.two.id])
    expect((await target()).confirm).toMatch(/^Two days is full: 3 signed up, limit 2\. Move Leo anyway\? That makes 4 players\. /)
    const ava = await c.join('Ava Patel', c.two.id)
    const row = (await as(c.coach)('events.registrations', { eventId: c.eventId })).find((r) => r.registrationId === ava.registrationId)!
    expect(row.admitConfirm).toBe('Two days is full: 3 signed up, limit 2. Admit Ava anyway? That makes 4 players, and Ava Patel will be asked to pay $200 in cash.')
  })
})

describe('upcoming lessons are not counted as not paid', () => {
  it('Money, the student total and the Students list leave out lessons that haven’t started; they show under Coming up and can’t be reminded yet', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds } = await makeSeries(coach, { title: 'Junior Development', methods: ['venmo'], priceCents: 9000, repeatWeekdays: [weekdayOf(daysFromToday(2))], endDate: daysFromToday(9) })
    const maya = await makeUser('Maya Chen')
    const first = await as(maya)('bookings.create', { sessionId: sessionIds[0], method: 'venmo' })
    await as(maya)('bookings.create', { sessionId: sessionIds[1], method: 'venmo' })
    const money = await as(coach)('money.summary', {})
    expect(money).toMatchObject({ owedCents: 0, owed: [], comingUp: { title: 'Coming up · 2 lessons · $180', amountCents: 18000 } })
    expect(money.comingUp!.rows.map((r) => r.actions.markPaid)).toEqual([true, true])
    const [client] = await as(coach)('clients.list', {})
    expect(client.owedCents).toBe(0)
    const student = await as(coach)('clients.get', { playerId: client.playerId })
    expect(student).toMatchObject({ notPaid: null, comingUp: { title: 'Coming up · 2 lessons · $180 not paid yet', amountCents: 18000 } })
    expect(student.comingUp!.rows.map((r) => [r.paymentText, Boolean(r.markPaidConfirm)])).toEqual([['$90 not paid yet', true], ['$90 not paid yet', true]])
    await expect(as(coach)('money.remind', { bookingId: first.booking.id })).rejects.toMatchObject({ message: 'You can send a reminder once free cancelling has ended.', details: { reason: 'not_started' } })
    const [entry] = await as(coach)('sessions.roster', { sessionId: sessionIds[0] })
    expect(entry.canRemind).toBe(false)
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionIds[0]])
    const later = await as(coach)('money.summary', {})
    expect(later).toMatchObject({ owedCents: 9000, comingUp: { title: 'Coming up · 1 lesson · $90' } })
    expect((await as(coach)('clients.get', { playerId: client.playerId })).notPaid).toMatchObject({ amountCents: 9000 })
  })
})

describe('cancel confirms group the unpaid and state the money', () => {
  it('rain-out lists each family’s money, groups who hasn’t paid, and removing a player says what was paid', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const day = daysFromToday(3)
    const a = await makeSeries(coach, { title: 'Morning', capacity: 3, methods: ['cash', 'venmo'], priceCents: 3000, startDate: day, startTime: '08:00' })
    const b = await makeSeries(coach, { title: 'Evening', capacity: 3, methods: ['cash', 'venmo'], priceCents: 3000, startDate: day, startTime: '18:00' })
    const sarah = await makeUser('Sarah Patel')
    const sam = await makeUser('Sam Okafor')
    const maya = await makeUser('Maya Chen')
    await as(sarah)('bookings.create', { sessionId: a.sessionIds[0], method: 'cash' })
    await as(sam)('bookings.create', { sessionId: a.sessionIds[0], method: 'cash' })
    const paid = await as(maya)('bookings.create', { sessionId: b.sessionIds[0], method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: paid.booking.id, method: 'venmo' })
    const morning = await as(coach)('sessions.get', { sessionId: a.sessionIds[0] })
    const date = formatDateTime(morning.startsAt, morning.timezone, { hour: undefined, minute: undefined })
    expect(morning.cancelConfirm).toBe(`Cancel Morning on ${date}? No one has paid yet, so there’s nothing to refund. 2 players will be told.`)
    expect(morning.rainOutConfirm).toBe(`Cancel both lessons on ${date}? Maya Chen gets $30 back. You send it by Venmo. Sarah Patel and Sam Okafor haven’t paid, so there’s nothing to refund for them. 3 players will be told.`)
    const roster = await as(coach)('sessions.roster', { sessionId: a.sessionIds[0] })
    expect(roster.find((r) => r.playerName === 'Sarah Patel')!.removeConfirm).toBe('Remove Sarah Patel? Nothing was paid, so there’s nothing to refund. Sarah will be told.')
    expect((await as(coach)('sessions.roster', { sessionId: b.sessionIds[0] }))[0].removeConfirm).toBe('Remove Maya Chen? You’ll need to send Maya $30 back by Venmo. Maya will be told.')
  })
})

describe('who gets a freed spot, and gaps in a series', () => {
  it('a move out of a full group says who waiting gets the spot, and nothing paid says so', async () => {
    const c = await camp(1)
    const bo = await c.join('Bo Lee', c.two.id)
    await c.join('Ann Ray', c.two.id)
    const target = (await as(c.coach)('events.moveTargets', { registrationId: bo.registrationId })).targets.find((t) => t.optionId === c.whole.id)!
    expect(target.confirm).toBe('Bo’s Two days spot is cancelled. Nothing was paid for Two days, so there’s nothing to refund. Then Bo Lee pays $300 for Whole camp. Ann Ray, who is waiting for Two days, gets the spot and will be asked to pay $200.')
    const row = (await as(c.coach)('events.registrations', { eventId: c.eventId })).find((r) => r.registrationId === bo.registrationId)!
    expect(row.freedText).toBe('Ann Ray, who is waiting for Two days, gets the spot and will be asked to pay $200.')
    expect((await as(c.coach)('money.summary', {})).owedEvents.find((o) => o.playerName === 'Bo Lee')!.methodText).toBe('Cash')
  })

  it('lists a cancelled date in a series instead of hiding it', async () => {
    const coach = await makeProvider()
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Clinic', repeatWeekdays: [weekdayOf(daysFromToday(2))], endDate: daysFromToday(23) })
    await as(coach)('sessions.cancel', { sessionId: sessionIds[1], reason: null })
    const view = await as(coach)('offerings.get', { offeringId: offering.id })
    expect(view.gaps.map((g) => g.text)).toEqual([expect.stringMatching(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2} · cancelled$/)])
    expect(view.upcoming).toHaveLength(sessionIds.length - 1)
  })
})

describe('a payment the coach marked paid can be fixed any time', () => {
  async function paidLesson() {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com' } as never)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Development', methods: ['cash', 'venmo'], priceCents: 9000 })
    const sarah = await makeUser('Sarah Patel')
    const { booking } = await as(sarah)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    const [row] = await as(coach)('sessions.roster', { sessionId })
    expect(row).toMatchObject({ markPaidMethods: ['venmo', 'cash'], markPaidMethod: 'venmo', paidFix: null })
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'cash' })
    await db.query(`UPDATE bookings SET paid_external_at = now() - interval '1 day' WHERE id = $1`, [booking.id])
    await db.query(`UPDATE outside_receipts SET received_at = now() - interval '1 day' WHERE booking_id = $1`, [booking.id])
    return { coach, sarah, sessionId, bookingId: booking.id }
  }
  const month = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(Date.now() - 86_400_000)).slice(0, 7)
  const receipts = (bookingId: string) => db.query<{ amount: number; method: string | null; reverses: string | null }>(`SELECT amount_cents AS amount, method, reverses_id AS reverses FROM outside_receipts WHERE booking_id = $1 ORDER BY created_at, amount_cents`, [bookingId])

  it('changes the method the next day with a reversing entry, and Money and the student page agree', async () => {
    const { coach, sessionId, bookingId } = await paidLesson()
    await expect(as(coach)('bookings.unmarkPaid', { bookingId })).rejects.toMatchObject({ details: { reason: 'undo_expired' } })
    const [row] = await as(coach)('sessions.roster', { sessionId })
    expect(row.paidFix).toMatchObject({ target: { bookingId }, methods: ['venmo', 'cash'], current: 'cash', changeLabel: 'Change how they paid', notPaidLabel: 'Mark not paid' })
    expect(row.paidFix!.notPaidConfirm).toMatch(/^Mark Sarah Patel’s Junior Development on .+ as not paid\? Sarah Patel isn’t told now; the usual payment reminders will go out\.$/)
    expect((await as(coach)('bookings.changePaid', { bookingId, method: 'venmo' })).message).toBe('Changed to Venmo.')
    const rows = await receipts(bookingId)
    expect(rows.map((r) => [r.amount, r.method, Boolean(r.reverses)])).toEqual([[9000, 'cash', false], [-9000, 'cash', true], [9000, 'venmo', false]])
    const m = await as(coach)('money.month', { month: month() } as never)
    expect(m.paidOutsideCents).toBe(9000)
    expect(m.rows.filter((r) => r.type === 'paid_outside').map((r) => r.detail)).toEqual([expect.stringContaining('Venmo')])
    const [client] = await as(coach)('clients.list', {})
    const student = await as(coach)('clients.get', { playerId: client.playerId })
    expect(student.paid!.rows[0]).toMatchObject({ text: 'Paid · Venmo · $90', fix: { current: 'venmo' } })
    await expect(as(coach)('bookings.changePaid', { bookingId, method: 'zelle' })).rejects.toMatchObject({ details: { reason: 'method_not_accepted' } })
  })

  it('marks not paid the next day, and the lesson is owed again everywhere', async () => {
    const { coach, bookingId } = await paidLesson()
    expect((await as(coach)('bookings.markNotPaid', { bookingId })).message).toBe('Back to not paid.')
    expect((await receipts(bookingId)).reduce((sum, r) => sum + r.amount, 0)).toBe(0)
    expect((await as(coach)('money.month', { month: month() } as never)).paidOutsideCents).toBe(0)
    const money = await as(coach)('money.summary', {})
    expect(money.owed.map((o) => o.bookingId)).toEqual([bookingId])
    const [client] = await as(coach)('clients.list', {})
    expect(client.owedCents).toBe(9000)
    await expect(as(coach)('bookings.markNotPaid', { bookingId })).rejects.toMatchObject({ details: { reason: 'not_paid_outside' } })
  })

  it('is refused after money was sent back, and for card payments', async () => {
    const { coach, bookingId } = await paidLesson()
    await as(coach)('provider.update', { noShowFeePct: 50 })
    await as(coach)('bookings.attendance', { bookingId, outcome: 'no_show' })
    await expect(as(coach)('bookings.markNotPaid', { bookingId })).rejects.toMatchObject({ message: 'Money is set to go back for this, so it can’t be changed.', details: { reason: 'money_going_back' } })
    await as(coach)('bookings.refundSent', { bookingId })
    await expect(as(coach)('bookings.changePaid', { bookingId, method: 'venmo' })).rejects.toMatchObject({ message: 'You already sent money back for this, so it can’t be changed.', details: { reason: 'money_sent_back' } })
    await expect(as(coach)('bookings.markNotPaid', { bookingId })).rejects.toMatchObject({ details: { reason: 'money_sent_back' } })
    const { coach: cardCoach, sessionIds: [cardSession] } = await makePaidSeries({ priceCents: 5000 })
    const maya = await makeUser('Maya Chen')
    const created = await as(maya)('bookings.create', { sessionId: cardSession })
    await payCheckout(created.checkoutUrl)
    await expect(as(cardCoach)('bookings.markNotPaid', { bookingId: created.booking.id })).rejects.toMatchObject({ details: { reason: 'not_paid_outside' } })
  })
})

describe('website coach recheck fixes', () => {
  it('a no-show on a card-paid lesson says the fee is covered, and nothing more to pay', async () => {
    const { coach, sessionIds: [sessionId] } = await makePaidSeries({ priceCents: 4000, title: 'Sunday Juniors Hit' })
    await as(coach)('provider.update', { noShowFeePct: 100 })
    const sarah = await makeUser('Sarah Patel')
    const created = await as(sarah)('bookings.create', { sessionId })
    await payCheckout(created.checkoutUrl)
    await startSession(sessionId, 1)
    await as(coach)('bookings.attendance', { bookingId: created.booking.id, outcome: 'no_show' })
    const [note] = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.no_show'`, [sarah.userId])
    expect(note.title).toBe('Sarah missed Sunday Juniors Hit')
    expect(note.body.endsWith('. No-show fee: $40, covered by what you paid. Nothing more to pay.')).toBe(true)
  })

  it('remove returns what happened, and a family single cancel names the lesson and the money', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 4, methods: ['cash', 'venmo'], priceCents: 4000 })
    const { dave, leo } = await juniorStudent(coach)
    const maya = await makeUser('Maya Chen')
    const paid = await as(dave)('bookings.create', { sessionId, playerIds: [leo.id], method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: paid.booking.id, method: 'venmo' })
    const unpaid = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await openPayWindow(sessionId)
    expect((await as(maya)('bookings.get', { bookingId: unpaid.booking.id })).cancelConfirm).toMatch(/^Cancel your lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\? No charge\.$/)
    expect((await as(dave)('bookings.get', { bookingId: paid.booking.id })).cancelConfirm).toMatch(/^Cancel Leo’s lesson on .+\? Coach will send your \$40 back by Venmo\.$/)
    expect((await as(coach)('bookings.cancel', { bookingId: unpaid.booking.id })).message).toBe('Maya Chen removed. Maya Chen was told.')
    expect((await as(coach)('bookings.cancel', { bookingId: paid.booking.id })).message).toBe('Leo Kim removed. Send Dave $40 by Venmo; it’s on Money.')
  })

  it('a student who cancelled every date leaves them marked, and the coach can remove the empty dates', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { dave, leo } = await juniorStudent(coach)
    const created = await studentSeries(coach, leo.id)
    await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'cash' })
    await as(dave)('bookings.cancel', { bookingId: created.booking!.id, allInSeries: true })
    const view = await as(coach)('offerings.get', { offeringId: created.offering.id })
    expect(view.upcoming[0].whoText).toBe('Leo cancelled')
    expect(view.emptyDates).toEqual({ count: created.booked, label: `Remove the ${created.booked} empty dates`, confirm: `Remove the ${created.booked} dates no one is booked for? They come off your schedule.` })
    const { days } = await as(coach)('calendar.days', { from: daysFromToday(2), to: daysFromToday(2) })
    expect(days[0].items[0].who).toBe('Leo cancelled')
    expect((await as(coach)('offerings.removeEmptyDates', { offeringId: created.offering.id })).message).toBe(`Removed ${created.booked} empty dates.`)
    const after = await as(coach)('offerings.get', { offeringId: created.offering.id })
    expect([after.upcoming.length, after.gaps.length, after.emptyDates]).toEqual([0, 0, null])
  })

  it('a camp move says who got the freed spot, tells the family the coach moved them, and the public line has dates', async () => {
    const c = await camp(1)
    const bo = await c.join('Bo Lee', c.two.id)
    const ann = await c.join('Ann Ray', c.two.id)
    const moved = await as(c.coach)('events.moveRegistration', { registrationId: bo.registrationId, toOptionId: c.whole.id })
    expect(moved.message).toBe('Bo moved to Whole camp. Bo Lee was told and asked to pay $300. Ann Ray got the Two days spot.')
    const [note] = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'event.moved'`, [bo.player.userId])
    expect(note.title).toBe('Coach moved Bo from Two days to Whole camp.')
    const [opened] = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'event.waitlist_confirmed'`, [ann.player.userId])
    expect(opened).toEqual({ title: 'A spot opened: you’re in Camp · Two days.', body: 'Pay $200 to Coach in cash.' })
    const view = await as(c.coach)('events.view', { eventId: c.eventId })
    expect(view.options[1].publicLine).toMatch(/^Two days · [A-Z][a-z]{2} [0-9]{1,2}–[0-9]{1,2} · \$200 · Full, join the waitlist$|^Two days · .+ · \$200 · Full, join the waitlist$/)
    expect((await as(c.coach)('money.summary', {})).owedEvents.every((o) => o.methodText === 'Cash')).toBe(true)
  })

  it('an invite prefers the method chosen earlier in the same series', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    await verifySafety(coach)
    const { dave, leo } = await juniorStudent(coach)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash', 'venmo'], startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId: leo.id, allowOverlap: true,
    } as never)
    const [, second] = await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at`, [created.offering.id])
    await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: false, method: 'venmo' })
    expect((await as(dave)('bookings.get', { bookingId: second.id })).invite!.preferredMethod).toBe('venmo')
  })

  it('a parent sees everything unpaid, with a pay-by date on lessons still ahead, how to pay and a total', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    await verifySafety(coach)
    const { dave, leo } = await juniorStudent(coach)
    const { sessionIds: [past, future] } = await makeSeries(coach, { title: 'Junior Development', audience: 'juniors', methods: ['venmo'], priceCents: 3500, repeatWeekdays: [weekdayOf(daysFromToday(2))], endDate: daysFromToday(9) })
    await as(dave)('bookings.create', { sessionId: past, playerIds: [leo.id], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: future, playerIds: [leo.id], method: 'venmo' })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [past])
    const toPay = await as(dave)('payments.toPay', {})
    expect(toPay).toMatchObject({ title: 'To pay · 2 items · $70', totalCents: 7000, count: 2, items: [
      { playerName: 'Leo Kim', title: 'Junior Development', amountText: '$35', howText: 'Pay Coach by Venmo', dueText: expect.stringMatching(/^Was due [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/) },
      { playerName: 'Leo Kim', title: 'Junior Development', amountText: '$35', dueText: expect.stringMatching(/^Pay by [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/) },
    ] })
    expect(await as(await makeUser('Nobody Owes'))('payments.toPay', {})).toBeNull()
  })
})

describe('round 6 C', () => {
  it('a kids camp with no level rule takes a kid without a level, says nothing is charged on the waitlist, and tells the coach who is waiting', async () => {
    const c = await camp(1, 'juniors')
    const dave = await makeUser('Dave Kim')
    const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } } as never))!
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 9}-03-01`, guardianConsent: true, level: { tier: 'orange_ball' } } as never))!
    await db.query(`UPDATE players SET tier = NULL WHERE id = $1`, [noah.id])
    await as(dave)('events.register', { eventId: c.eventId, optionId: c.two.id, playerId: mia.id, photoConsent: true, method: 'cash' } as never)
    const waiting = await as(dave)('events.register', { eventId: c.eventId, optionId: c.two.id, playerId: noah.id, photoConsent: true, method: 'cash' } as never)
    expect(waiting.message).toContain('Nothing is charged unless a spot opens')
    const [told] = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'event.waitlisted'`, [c.coach.userId])
    expect(told.title).toBe('Noah Kim is waiting for Two days in Camp.')
    const detail = await as(dave)('events.registration', { registrationId: waiting.registration.id })
    expect(detail.headline.title).toBe('On the waitlist · Nothing is charged unless a spot opens')
    const signed = await as(dave)('events.registration', { registrationId: (await db.query<{ id: string }>(`SELECT id FROM event_registrations WHERE player_id = $1`, [mia.id]))[0].id })
    expect(signed.headline.title).toBe('Signed up · pay Coach Alex')
    const view = await as(dave)('events.view', { eventId: c.eventId })
    expect(view.family.find((m) => m.displayName === 'Dave Kim')).toBeUndefined()
    expect(view.family.find((m) => m.displayName === 'Noah Kim')).toMatchObject({ attend: 'pick' })
    const mine = await as(dave)('events.mine', {})
    const miaRow = mine.find((r) => r.playerName === 'Mia Kim')!
    expect(miaRow.groupLine).toMatch(/^Two days · [A-Z][a-z]{2}–[A-Z][a-z]{2} · .+$|^Two days · .+$/)
    expect(miaRow.statusText).toBe('Signed up · $200 not paid · Pay Coach in cash')
    const target = (await as(c.coach)('events.moveTargets', { registrationId: (await db.query<{ id: string }>(`SELECT id FROM event_registrations WHERE player_id = $1`, [mia.id]))[0].id })).targets
    expect(target.map((t) => t.seatsText)).toEqual(expect.arrayContaining(['Full · 1 waiting']))
  })

  it('a lesson waitlist tells the coach, a cancelled lesson says Cancelled, and an invite notice says Confirmed once done', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Saturday Match Play', capacity: 1, methods: ['cash'], priceCents: 3000 })
    await as(await makeUser('Maya Chen'))('bookings.create', { sessionId, method: 'cash' })
    await as(await makeUser('Sam Okafor'))('bookings.create', { sessionId, method: 'cash' })
    const [told] = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.waitlisted'`, [coach.userId])
    expect(told.title).toMatch(/^Sam Okafor is waiting for Saturday Match Play · /)
    await as(coach)('sessions.cancel', { sessionId, reason: null })
    expect((await as(coach)('sessions.get', { sessionId })).seatsText).toBe('Cancelled')
    await verifySafety(coach)
    const { dave, leo } = await juniorStudent(coach)
    const created = await studentSeries(coach, leo.id)
    await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'cash' })
    const [invite] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.invited'`, [dave.userId])
    expect(invite.body).toMatch(/^Confirmed · [A-Z][a-z]+days, [A-Z][a-z]{2} [0-9]{1,2}/)
  })
})

describe('website recheck round 2', () => {
  it('an open slot during a lesson the coach is teaching is not offered, and says the coach is not free', async () => {
    const coach = await makeProvider()
    const day = daysFromToday(3)
    const group = await makeSeries(coach, { title: 'Group', capacity: 4, startDate: day, startTime: '17:00' })
    const slot = await makeSeries(coach, { title: 'Open slot', kind: 'private', capacity: 1, startDate: day, startTime: '17:00', allowOverlap: true })
    await as(await makeUser('Maya Chen'))('bookings.create', { sessionId: group.sessionIds[0] })
    const sam = await makeUser('Sam Okafor')
    const view = await as(sam)('sessions.view', { sessionId: slot.sessionIds[0] })
    expect(view).toMatchObject({ bookable: false, busyText: 'Coach isn’t free then. Pick another time.' })
    const page = await as(sam)('schedule.public', { slug: (await as(coach)('provider.settings', {})).slug } as never)
    expect(page.sessions.map((x) => x.id)).not.toContain(slot.sessionIds[0])
  })

  it('Money month counts the payments in the paid-outside total, a removed payer row reads plainly, and the coach notice names the payer', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    await verifySafety(coach)
    const { sessionIds } = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 6, methods: ['cash', 'venmo'], priceCents: 4000, repeatWeekdays: [weekdayOf(daysFromToday(2))], endDate: daysFromToday(9) })
    const players = await Promise.all(['A One', 'B Two', 'C Three', 'D Four'].map((n) => makeUser(n)))
    for (const p of players) {
      const { booking } = await as(p)('bookings.create', { sessionId: sessionIds[0], method: 'venmo' })
      await openPayWindow(sessionIds[0])
      await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    }
    const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date()).slice(0, 7)
    const m = await as(coach)('money.month', { month } as never)
    expect(m.monthText.endsWith(' · 4 paid by cash, Venmo or Zelle: $160')).toBe(true)
    const { dave, leo } = await juniorStudent(coach)
    const leoBooking = await as(dave)('bookings.create', { sessionId: sessionIds[1], playerIds: [leo.id], method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: leoBooking.booking.id, method: 'venmo' })
    await as(coach)('bookings.cancel', { bookingId: leoBooking.booking.id })
    const row = (await as(coach)('money.summary', {})).toRefund.find((r) => r.bookingId === leoBooking.booking.id)!
    expect(row.reasonText).toBe('Removed by you · $40 to send back by Venmo')
    const [told] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.refund_directly' ORDER BY created_at DESC`, [coach.userId])
    expect(told.body).toContain('Dave Kim paid you by Venmo. Send Dave $40 back.')
    const page = await as(coach)('clients.get', { playerId: leo.id })
    expect(page.paid!.rows[0].text).toBe('Paid · Venmo · $40 · Removed, $40 to send back')
    await as(coach)('bookings.refundSent', { bookingId: leoBooking.booking.id })
    expect((await as(coach)('clients.get', { playerId: leo.id })).paid!.rows[0].text).toBe('Paid · Venmo · $40 · Removed · Sent back')
    const mine = await as(dave)('bookings.mine', {})
    expect(mine.length === 0 || mine.every((b) => b.priceText === null || /^\$\d+ · /.test(b.priceText))).toBe(true)
  })

  it('a camp sign-up page and the student page use the group’s own dates', async () => {
    const c = await camp(1)
    const bo = await c.join('Bo Lee', c.two.id)
    const detail = await as(bo.player)('events.registration', { registrationId: bo.registrationId })
    expect(detail.groupLine).toMatch(/^Camp · Two days · [A-Z][a-z]{2} [0-9]{1,2}(–[0-9]{1,2}| – [A-Z][a-z]{2} [0-9]{1,2})$/)
    const student = (await as(c.coach)('clients.list', {})).find((x) => x.playerName === 'Bo Lee')
    if (student) expect((await as(c.coach)('clients.get', { playerId: student.playerId })).camps[0].title).toBe('Camp · Two days')
  })
})

describe('student page removed flag', () => {
  it('a card-paid kid the coach removed reads Removed', async () => {
    const { coach, sessionIds: [sessionId] } = await makePaidSeries({ priceCents: 4000, title: 'Sunday Juniors Hit' })
    const maya = await makeUser('Maya Chen')
    const created = await as(maya)('bookings.create', { sessionId })
    await payCheckout(created.checkoutUrl)
    await as(coach)('bookings.cancel', { bookingId: created.booking.id })
    const [client] = await as(coach)('clients.list', {})
    const page = await as(coach)('clients.get', { playerId: client.playerId })
    expect(page.paid!.rows[0].text).toMatch(/^Paid · Card · \$[0-9.]+ \(\+ \$[0-9.]+ card fee\) · Removed · Refunded \$[0-9.]+$/)
  })
})
