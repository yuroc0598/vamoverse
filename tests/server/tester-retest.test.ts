import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makePaidSeries, makeProvider, makeSeries, makeUser, payCheckout, startSession } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const notes = (userId: string, kind: string) =>
  db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at`, [userId, kind])

async function camp(coach: ProviderActor, capacity: number, kind: 'camp' | 'match' = 'camp') {
  const detail = await as(coach)('events.create', {
    kind, title: kind === 'camp' ? 'Junior Camp' : 'Fremont Open', audience: 'adults', methods: kind === 'camp' ? ['cash'] : [], capacity,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: kind === 'camp' ? [{ label: 'Mon–Wed', priceCents: 27000 }] : [{ label: 'Open singles', priceCents: 0, capacity, division: { format: 'singles', gender: 'open' } }],
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  const view = await as(coach)('events.get', { eventId: detail.event.id })
  return { eventId: detail.event.id, optionId: view.options[0].id }
}

const signUp = (player: Actor, c: { eventId: string; optionId: string }, method: string | null = 'cash') =>
  as(player)('events.register', { eventId: c.eventId, optionId: c.optionId, playerId: player.playerId, photoConsent: true, method } as never)

describe('Money uses the same rows for the last 30 days and the month', () => {
  it('counts a lesson marked paid as money in, dated when it was marked paid, in both views', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['cash'], priceCents: 3500, title: 'Clinic' })
    const leo = await makeUser('Leo Kim')
    const { booking } = await as(leo)('bookings.create', { sessionId, method: 'cash' })
    await startSession(sessionId, 2)
    expect((await as(coach)('money.summary', {})).collectedCents).toBe(0)
    await as(coach)('bookings.markPaid', { bookingId: booking.id })
    const summary = await as(coach)('money.summary', {})
    expect(summary).toMatchObject({ collectedCents: 3500, paidOutsideCents: 3500, refundedCents: 0 })
    expect(summary.rows).toEqual([expect.objectContaining({ type: 'paid_outside', amountCents: 3500, payerName: 'Leo Kim', detail: 'Marked paid · Cash' })])
    const month = (await db.query<{ m: string }>(`SELECT to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM') AS m`))[0].m
    const report = await as(coach)('money.month', { month })
    expect(report).toMatchObject({ collectedCents: 3500, paidOutsideCents: 3500 })
    expect(report.rows.map((r) => r.detail)).toEqual(summary.rows.map((r) => r.detail))
  })
})

describe('Money, given back', () => {
  it('shows only the period’s refunds, with the card fee inside the refunded amount', async () => {
    const { coach, sessionIds } = await makePaidSeries({ cardTiming: 'at_booking' })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId: sessionIds[0] })
    await payCheckout(booked.checkoutUrl)
    await as(maya)('bookings.cancel', { bookingId: booked.booking.id })
    const summary = await as(coach)('money.summary', {})
    const refund = summary.rows.find((r) => r.type === 'refund')!
    expect(summary.refundedCents).toBe(4000)
    expect(refund.amountCents).toBe(-4000)
    expect(refund.detail).toMatch(/^Refunded \$41\.\d{2} \(includes the \$1\.\d{2} card fee\)$/)
    await db.query(`UPDATE payments SET paid_at = now() - interval '40 days', created_at = now() - interval '40 days'`)
    await db.query(`UPDATE payment_refunds SET refunded_at = now() - interval '40 days'`)
    const old = await as(coach)('money.summary', {})
    expect(old).toMatchObject({ collectedCents: 0, refundedCents: 0, rows: [], recent: [] })
  })
})

describe('raising capacity', () => {
  it('names who moves in before saving a lesson, changes nothing until saved, and tells them what to pay', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['cash'], priceCents: 3500, capacity: 1, title: 'Clinic' })
    const maya = await makeUser('Maya Chen')
    const ava = await makeUser('Ava Patel')
    await as(maya)('bookings.create', { sessionId, method: 'cash' })
    const waiting = await as(ava)('bookings.create', { sessionId, method: 'cash' })
    expect(waiting.booking.status).toBe('waitlisted')
    const preview = await as(coach)('sessions.updatePreview', { sessionId, capacity: 2 })
    expect(preview).toEqual({ names: ['Ava Patel'], text: 'Ava Patel is on the waitlist and will get this spot.' })
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [waiting.booking.id]))[0].status).toBe('waitlisted')
    expect(await notes(ava.userId, 'waitlist.confirmed')).toHaveLength(0)
    expect(await as(coach)('sessions.updatePreview', { sessionId, capacity: 1 })).toEqual({ names: [], text: null })
    await as(coach)('sessions.update', { sessionId, capacity: 2 })
    const [note] = await notes(ava.userId, 'waitlist.confirmed')
    expect(note.body).toMatch(/^Ava Patel · .+\. Pay \$35 to Coach in cash\.$/)
  })

  it('does the same for a camp group', async () => {
    const coach = await makeProvider()
    const c = await camp(coach, 1)
    const leo = await makeUser('Leo Kim')
    const ava = await makeUser('Ava Patel')
    await signUp(leo, c)
    const waiting = await signUp(ava, c)
    expect(waiting.registration.status).toBe('waitlisted')
    expect(await as(coach)('events.updatePreview', { eventId: c.eventId, capacity: 2 })).toEqual({ names: ['Ava Patel'], text: 'Ava Patel is on the waitlist and will get this spot.' })
    expect((await as(ava)('events.registration', { registrationId: waiting.registration.id })).registration.status).toBe('waitlisted')
    await as(coach)('events.update', { eventId: c.eventId, capacity: 2 })
    const [note] = await notes(ava.userId, 'event.waitlist_confirmed')
    expect(note).toMatchObject({ title: 'A spot opened: you’re in Junior Camp · Mon–Wed.', body: 'Pay $270 to Coach in cash.' })
  })
})

describe('Students from camps', () => {
  it('adds camp kids when they get a place, including from the waitlist, and tournament players too', async () => {
    const coach = await makeProvider()
    const c = await camp(coach, 1)
    const leo = await makeUser('Leo Kim')
    const ava = await makeUser('Ava Patel')
    await signUp(leo, c)
    await signUp(ava, c)
    expect((await as(coach)('clients.list', {})).map((s) => s.playerName)).toEqual(['Leo Kim'])
    await as(coach)('events.update', { eventId: c.eventId, capacity: 2 })
    expect((await as(coach)('clients.list', {})).map((s) => s.playerName)).toEqual(['Ava Patel', 'Leo Kim'])
    const open = await camp(coach, 16, 'match')
    const sam = await makeUser('Sam Okafor')
    await signUp(sam, open, null)
    expect((await as(coach)('clients.list', {})).map((s) => s.playerName)).toEqual(['Ava Patel', 'Leo Kim', 'Sam Okafor'])
  })
})

describe('tournament sign-up actions', () => {
  it('gives the organizer one Remove with the refund choice and no Withdraw; a co-host keeps only the no-refund remove', async () => {
    const coach = await makeProvider()
    const cohost = await makeProvider('Coach Sam')
    const t = await camp(coach, 16, 'match')
    await as(coach)('events.inviteHost', { eventId: t.eventId, userId: cohost.userId })
    await as(cohost)('events.respondHost', { eventId: t.eventId, accept: true })
    const leo = await makeUser('Leo Kim')
    await signUp(leo, t, null)
    const [own] = await as(coach)('events.registrations', { eventId: t.eventId })
    expect(own.actions).toMatchObject({ remove: true, withdraw: false })
    const [theirs] = await as(cohost)('events.registrations', { eventId: t.eventId })
    expect(theirs.actions).toMatchObject({ remove: false, withdraw: true })
  })
})

describe('add a student', () => {
  it('is offered only on a scheduled session with room that has not started', async () => {
    const coach = await makeProvider()
    const { sessionIds: [weekly] } = await makeSeries(coach, { capacity: 1, title: 'Weekly private', kind: 'private', methods: ['cash'], priceCents: 3500, repeatWeekdays: [weekdayOf(daysFromToday(2))] })
    expect((await as(coach)('sessions.get', { sessionId: weekly })).actions).toMatchObject({ addStudent: true, addEveryWeek: true })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: weekly, method: 'cash' })
    expect((await as(coach)('sessions.get', { sessionId: weekly })).actions.addStudent).toBe(false)
    const { sessionIds: [later] } = await makeSeries(coach, { capacity: 4, title: 'Clinic', startTime: '08:00' })
    await startSession(later, 0)
    expect((await as(coach)('sessions.get', { sessionId: later })).actions.addStudent).toBe(false)
  })
})
