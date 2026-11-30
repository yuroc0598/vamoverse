import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { answerClaimChecks, connectPayouts, forceBooking, makeProvider, makeSeries, makeUser, payCheckout, verifySafety, openPayWindow } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const notes = (userId: string, kind: string) =>
  db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = $2`, [userId, kind])

async function coach(card: boolean) {
  const c = await makeProvider()
  if (card) await connectPayouts(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  return c
}

async function fullLesson(c: ProviderActor, method: 'card' | 'venmo') {
  const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', capacity: 1, priceCents: 3500, methods: [method], cardTiming: 'at_booking' })
  const maya = await makeUser('Maya Chen')
  const first = await as(maya)('bookings.create', { sessionId, method })
  if (method === 'card') await payCheckout(first.checkoutUrl)
  const ava = await makeUser('Ava Patel')
  const waiting = await as(ava)('bookings.create', { sessionId, method })
  expect(waiting.booking.status).toBe('waitlisted')
  return { sessionId, ava, bookingId: waiting.booking.id }
}

async function fullCamp(c: ProviderActor, method: 'card' | 'venmo') {
  await verifySafety(c)
  const detail = await as(c)('events.create', {
    title: 'Junior Camp', audience: 'juniors', methods: [method], capacity: 1,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 27000 }],
  } as never)
  await as(c)('events.publish', { eventId: detail.event.id })
  const optionId = (await as(c)('events.get', { eventId: detail.event.id })).options[0].id
  const register = async (name: string) => {
    const parent = await makeUser(`${name} Parent`)
    const kid = await as(parent)('family.addJunior', { displayName: name, birthDate: `${new Date().getUTCFullYear() - 11}-04-01`, signatureName: `${name} Parent`, consent: true, level: { tier: 'green_ball' } })
    return { parent, signed: await as(parent)('events.register', { eventId: detail.event.id, optionId, playerId: kid!.id, photoConsent: true, method } as never) }
  }
  const first = await register('Leo Kim')
  if (method === 'card') await payCheckout(first.signed.checkoutUrl)
  const mia = await register('Mia Patel')
  expect(mia.signed.registration.status).toBe('waitlisted')
  return { eventId: detail.event.id, parent: mia.parent, registrationId: mia.signed.registration.id }
}

describe('admitting from the waitlist into a full lesson', () => {
  it('shows Admit on the waiting row with the new size, then by Venmo puts them straight in with what to pay', async () => {
    const c = await coach(false)
    const { sessionId, ava, bookingId } = await fullLesson(c, 'venmo')
    const row = (await as(c)('sessions.roster', { sessionId })).find((r) => r.bookingId === bookingId)!
    expect(row).toMatchObject({ admitLabel: 'Admit Ava', admitConfirm: 'Clinic is full (1 spot). Admit Ava anyway? That makes 2 players, and Ava Patel will be asked to pay $35 by Venmo.', actions: { admit: true } })
    expect(await as(c)('bookings.admit', { bookingId })).toEqual({ message: 'Ava is in. Ava Patel was told.' })
    const session = await as(c)('sessions.get', { sessionId })
    expect(session).toMatchObject({ capacity: 1, seatsTaken: 2 })
    expect((await notes(ava.userId, 'waitlist.confirmed'))[0].title).toBe('Coach made room for you: you’re in Clinic')
    expect((await notes(ava.userId, 'waitlist.confirmed'))[0].body).toMatch(/^Ava Patel · .+\. Pay \$35 to Coach by Venmo\.$/)
  })

  it('by card gives a payment hold with a take-it-by time', async () => {
    const c = await coach(true)
    const { ava, bookingId } = await fullLesson(c, 'card')
    const done = await as(c)('bookings.admit', { bookingId })
    expect(done.message).toMatch(/^Ava has until .+ to pay\.$/)
    const [b] = await db.query<{ status: string; expires: Date | null }>(`SELECT status, offer_expires_at AS expires FROM bookings WHERE id = $1`, [bookingId])
    expect(b.status).toBe('offered')
    expect(b.expires).not.toBeNull()
    expect((await notes(ava.userId, 'waitlist.offered'))[0].body).toMatch(/Pay \$36\.\d{2} by card by .+ to keep the spot\.$/)
  })

  it('handles a double tap and a player who already left', async () => {
    const c = await coach(false)
    const { sessionId, bookingId } = await fullLesson(c, 'venmo')
    const results = await Promise.allSettled([as(c)('bookings.admit', { bookingId }), as(c)('bookings.admit', { bookingId })])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { message: 'Ava isn’t on the waitlist any more.', details: { reason: 'not_waiting' } } })
    expect((await as(c)('sessions.get', { sessionId })).capacity).toBe(1)
    const c2 = await coach(false)
    const other = await fullLesson(c2, 'venmo')
    await as(other.ava)('bookings.cancel', { bookingId: other.bookingId })
    await expect(as(c2)('bookings.admit', { bookingId: other.bookingId })).rejects.toMatchObject({ details: { reason: 'not_waiting' } })
  })
})

describe('admitting from the waitlist into a full camp group', () => {
  it('by Venmo puts the kid in, adds a place, and tells the family what to pay', async () => {
    const c = await coach(false)
    const { eventId, parent, registrationId } = await fullCamp(c, 'venmo')
    const row = (await as(c)('events.registrations', { eventId })).find((r) => r.registrationId === registrationId)!
    expect(row).toMatchObject({ admitLabel: 'Admit Mia', admitConfirm: 'Mon–Wed is full (1 spot). Admit Mia anyway? That makes 2 kids, and Mia Patel Parent will be asked to pay $270 by Venmo.', actions: { admit: true } })
    expect(await as(c)('events.admit', { registrationId })).toEqual({ message: 'Mia is in. Mia Patel Parent was told.' })
    expect((await as(parent)('events.registration', { registrationId })).registration.status).toBe('confirmed')
    expect((await notes(parent.userId, 'event.waitlist_confirmed'))[0]).toMatchObject({ title: 'Coach made room for Mia: Mia is in Junior Camp · Mon–Wed.', body: 'Pay $270 to Coach by Venmo.' })
    expect((await db.query<{ capacity: number }>(`SELECT capacity FROM events WHERE id = $1`, [eventId]))[0].capacity).toBe(1)
    await expect(as(c)('events.admit', { registrationId })).rejects.toMatchObject({ message: 'Mia isn’t on the waitlist any more.' })
  })

  it('by card offers the place with a take-it-by time', async () => {
    const c = await coach(true)
    const { parent, registrationId } = await fullCamp(c, 'card')
    expect((await as(c)('events.admit', { registrationId })).message).toMatch(/^Mia has until .+ to pay\.$/)
    expect((await as(parent)('events.registration', { registrationId })).registration.status).toBe('offered')
  })
})

describe('admit limits', () => {
  it('never turns a private lesson into a two-player one, and stops semi-private at 4', async () => {
    const c = await coach(false)
    const { sessionIds: [privateId] } = await makeSeries(c, { kind: 'private', title: 'Private', capacity: 1, priceCents: 9000, methods: ['venmo'] })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: privateId, method: 'venmo' })
    await openPayWindow(privateId)
    const ava = await makeUser('Ava Patel')
    const waiting = await as(ava)('bookings.create', { sessionId: privateId, method: 'venmo' })
    await openPayWindow(privateId)
    expect(waiting.booking.status).toBe('waitlisted')
    const row = (await as(c)('sessions.roster', { sessionId: privateId })).find((r) => r.bookingId === waiting.booking.id)!
    expect(row).toMatchObject({ admitLabel: null, admitConfirm: null, actions: { admit: false } })
    await expect(as(c)('bookings.admit', { bookingId: waiting.booking.id })).rejects.toMatchObject({ message: 'A private lesson is for one player.', details: { reason: 'capacity_max' } })
    const { sessionIds: [semiId] } = await makeSeries(c, { kind: 'semi_private', title: 'Semi', capacity: 4, priceCents: 5000, methods: ['venmo'], startTime: '08:00' })
    for (const name of ['A One', 'B Two', 'C Three', 'D Four']) await as(await makeUser(name))('bookings.create', { sessionId: semiId, method: 'venmo' })
    const fifth = await as(await makeUser('E Five'))('bookings.create', { sessionId: semiId, method: 'venmo' })
    expect(fifth.booking.status).toBe('waitlisted')
    expect((await as(c)('sessions.roster', { sessionId: semiId })).find((r) => r.bookingId === fifth.booking.id)!.actions.admit).toBe(false)
    await expect(as(c)('bookings.admit', { bookingId: fifth.booking.id })).rejects.toMatchObject({ details: { reason: 'capacity_max' } })
  })
})

describe('admitting when the camp’s daily limit is full', () => {
  it('lets that one kid in over the daily limit without raising it, so the other groups’ waitlists stay put', async () => {
    const c = await coach(false)
    const d1 = daysFromToday(14)
    const d2 = daysFromToday(15)
    const detail = await as(c)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['venmo'], capacity: 1,
      schedule: { startDate: d1, endDate: d2, startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [{ label: 'Day 1', priceCents: 15000, dates: [d1] }, { label: 'Day 2', priceCents: 15000, dates: [d2] }],
    } as never)
    await as(c)('events.publish', { eventId: detail.event.id })
    const [day1, day2] = (await as(c)('events.get', { eventId: detail.event.id })).options
    const sign = async (name: string, optionId: string) => {
      const u = await makeUser(name)
      return { u, reg: await as(u)('events.register', { eventId: detail.event.id, optionId, playerId: u.playerId, photoConsent: true, method: 'venmo' } as never) }
    }
    await sign('Leo Kim', day1.id)
    await sign('Ben Ross', day2.id)
    const mia = await sign('Mia Patel', day1.id)
    const sam = await sign('Sam Okafor', day2.id)
    expect([mia.reg.registration.status, sam.reg.registration.status]).toEqual(['waitlisted', 'waitlisted'])
    const row = (await as(c)('events.registrations', { eventId: detail.event.id })).find((r) => r.registrationId === mia.reg.registration.id)!
    expect(row.admitConfirm).toBe('Day 1 is full: the daily limit is 1 spot. Admit Mia anyway? That makes 2 on the busiest day, and Mia Patel will be asked to pay $150 by Venmo.')
    expect(await as(c)('events.admit', { registrationId: mia.reg.registration.id })).toEqual({ message: 'Mia is in. Mia Patel was told.' })
    expect((await as(sam.u)('events.registration', { registrationId: sam.reg.registration.id })).registration.status).toBe('waitlisted')
    expect((await db.query<{ capacity: number }>(`SELECT capacity FROM events WHERE id = $1`, [detail.event.id]))[0].capacity).toBe(1)
  })
})

describe('admit never changes the coach’s limit', () => {
  it('admit then leave returns to the limit; while over, the lesson is Full and nobody is promoted', async () => {
    const c = await coach(false)
    const { sessionId, ava, bookingId } = await fullLesson(c, 'venmo')
    const sam = await makeUser('Sam Okafor')
    const samBooking = await as(sam)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    expect(samBooking.booking.status).toBe('waitlisted')
    const booked = (await as(c)('sessions.roster', { sessionId })).find((r) => r.status === 'confirmed')!
    expect(booked.removeConfirm!.endsWith(' Ava Patel, who is waiting, gets the spot and will be asked to pay $35.')).toBe(true)
    await as(c)('bookings.admit', { bookingId })
    expect((await as(c)('sessions.roster', { sessionId })).find((r) => r.bookingId === booked.bookingId)!.removeConfirm).not.toContain('who is waiting')
    const over = await as(c)('sessions.get', { sessionId })
    expect(over).toMatchObject({ capacity: 1, seatsTaken: 2 })
    const firstBooked = (await as(c)('sessions.roster', { sessionId })).find((r) => r.status === 'confirmed' && r.bookingId !== bookingId)!
    await as(c)('bookings.cancel', { bookingId: firstBooked.bookingId })
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [samBooking.booking.id]))[0].status).toBe('waitlisted')
    await as(ava)('bookings.cancel', { bookingId })
    expect((await as(c)('sessions.get', { sessionId })).capacity).toBe(1)
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [samBooking.booking.id]))[0].status).toBe('confirmed')
  })

  it('a camp group over its limit shows Full to the public, promotes nobody, and is back to the limit once the extra kid leaves', async () => {
    const c = await coach(false)
    const { eventId, registrationId } = await fullCamp(c, 'venmo')
    const ren = await makeUser('Ren Ito Parent')
    const renKid = await as(ren)('family.addJunior', { displayName: 'Ren Ito', birthDate: `${new Date().getUTCFullYear() - 11}-04-01`, signatureName: 'Ren Ito Parent', consent: true, level: { tier: 'green_ball' } })
    const optionId = (await as(c)('events.get', { eventId })).options[0].id
    const renReg = await as(ren)('events.register', { eventId, optionId, playerId: renKid!.id, photoConsent: true, method: 'venmo' } as never)
    expect(renReg.registration.status).toBe('waitlisted')
    await as(c)('events.admit', { registrationId })
    const view = await as(ren)('events.view', { eventId })
    expect(view.options[0]).toMatchObject({ seatsLeft: 0, full: true, seatsText: 'Full · 1 waiting' })
    const leo = (await as(c)('events.registrations', { eventId })).find((r) => r.playerName === 'Leo Kim')!
    await as(c)('events.removeRegistration', { registrationId: leo.registrationId, refund: 'none' } as never)
    expect((await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [renReg.registration.id]))[0].status).toBe('waitlisted')
    await as(c)('events.removeRegistration', { registrationId, refund: 'none' } as never)
    expect((await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [renReg.registration.id]))[0].status).toBe('confirmed')
    expect((await db.query<{ capacity: number }>(`SELECT capacity FROM events WHERE id = $1`, [eventId]))[0].capacity).toBe(1)
  })
})

describe('review fixes for the limit rule and fixing payments', () => {
  const net = async (col: 'booking_id' | 'registration_id', id: string) => (await db.query<{ n: number; live: number }>(
    `SELECT COALESCE(sum(amount_cents), 0)::int AS n, count(*) FILTER (WHERE amount_cents > 0 AND NOT EXISTS (SELECT 1 FROM outside_receipts x WHERE x.reverses_id = r.id))::int AS live
     FROM outside_receipts r WHERE ${col} = $1`, [id]))[0]

  it('mark paid, undo, then mark paid again records a claimed payment once, for lessons and camps', async () => {
    const c = await coach(false)
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', capacity: 4, priceCents: 8000, methods: ['venmo'] })
    const dana = await makeUser('Dana Lee')
    const { booking } = await as(dana)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    await as(dana)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await as(c)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    await as(c)('bookings.unmarkPaid', { bookingId: booking.id })
    await as(c)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    expect(await net('booking_id', booking.id)).toEqual({ n: 8000, live: 1 })
    await as(c)('bookings.markNotPaid', { bookingId: booking.id })
    expect(await net('booking_id', booking.id)).toEqual({ n: 0, live: 0 })
    const { parent, registrationId } = await fullCamp(c, 'venmo')
    await as(c)('events.admit', { registrationId })
    await as(parent)('events.markSent', { registrationId, method: 'venmo' })
    await as(c)('events.markPaid', { registrationId, method: 'venmo' })
    await as(c)('events.unmarkPaid', { registrationId })
    await as(c)('events.markPaid', { registrationId, method: 'venmo' })
    expect(await net('registration_id', registrationId)).toEqual({ n: 27000, live: 1 })
  })

  it('after an undo, a no-show and a late cancel with a claim still record what was sent', async () => {
    const c = await coach(false)
    await as(c)('provider.update', { noShowFeePct: 50, lateCancelFeePct: 50, cancelWindowHours: 48 } as never)
    const { sessionIds: [sessionId] } = await makeSeries(c, { title: 'Clinic', capacity: 4, priceCents: 8000, methods: ['venmo'], startDate: daysFromToday(1) })
    const dana = await makeUser('Dana Lee')
    const { booking } = await as(dana)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    await as(dana)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await as(c)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    await as(c)('bookings.unmarkPaid', { bookingId: booking.id })
    await as(dana)('bookings.cancel', { bookingId: booking.id })
    expect((await net('booking_id', booking.id)).n).toBe(0)
    await answerClaimChecks(c)
    expect((await net('booking_id', booking.id)).n).toBe(8000)
    const sam = await makeUser('Sam Okafor')
    const second = await as(sam)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    await as(sam)('bookings.markSent', { bookingId: second.booking.id, method: 'venmo' })
    await as(c)('bookings.markPaid', { bookingId: second.booking.id, method: 'venmo' })
    await as(c)('bookings.unmarkPaid', { bookingId: second.booking.id })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    await as(c)('bookings.attendance', { bookingId: second.booking.id, outcome: 'no_show' })
    await answerClaimChecks(c)
    expect((await net('booking_id', second.booking.id)).n).toBe(8000)
  })

  it('a lesson or camp over its limit can still be edited, and saving the series keeps the coach’s limit', async () => {
    const c = await coach(false)
    const { sessionId, bookingId } = await fullLesson(c, 'venmo')
    await as(c)('bookings.admit', { bookingId })
    const s = await as(c)('sessions.get', { sessionId })
    await as(c)('sessions.update', { sessionId, capacity: 1, note: 'Bring balls' } as never)
    await expect(as(c)('sessions.update', { sessionId, capacity: 1 } as never)).resolves.toBeDefined()
    const offeringId = s.offeringId
    await as(c)('offerings.update', { offeringId, priceCents: 4000 } as never)
    expect((await as(c)('sessions.get', { sessionId })).capacity).toBe(1)
    const { sessionIds: [groupId] } = await makeSeries(c, { title: 'Group', capacity: 3, priceCents: 3500, methods: ['venmo'], startTime: '08:00' })
    for (const n of ['A One', 'B Two', 'C Three']) await as(await makeUser(n))('bookings.create', { sessionId: groupId, method: 'venmo' })
    await expect(as(c)('sessions.update', { sessionId: groupId, capacity: 2 } as never)).rejects.toMatchObject({ message: '3 players are booked; the limit can’t go below that.' })
    const { eventId, registrationId } = await fullCamp(c, 'venmo')
    await as(c)('events.admit', { registrationId })
    await expect(as(c)('events.update', { eventId, description: 'Bring water.', capacity: 1 } as never)).resolves.toBeDefined()
  })

  it('admitting into a private lesson that clashes asks first', async () => {
    const c = await coach(false)
    const day = daysFromToday(3)
    const a = await makeSeries(c, { kind: 'private', title: 'Private A', capacity: 1, priceCents: 9000, methods: ['venmo'], startDate: day, startTime: '16:00' })
    const b = await makeSeries(c, { kind: 'private', title: 'Private B', capacity: 1, priceCents: 9000, methods: ['venmo'], startDate: day, startTime: '16:00' })
    const maya = await makeUser('Maya Chen')
    const held = await as(maya)('bookings.create', { sessionId: b.sessionIds[0], method: 'venmo' })
    const sam = await makeUser('Sam Okafor')
    const waiting = await as(sam)('bookings.create', { sessionId: b.sessionIds[0], method: 'venmo' })
    expect(waiting.booking.status).toBe('waitlisted')
    await forceBooking(a.sessionIds[0], await makeUser('Leo Kim'))
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [held.booking.id])
    const row = (await as(c)('sessions.roster', { sessionId: b.sessionIds[0] })).find((r) => r.bookingId === waiting.booking.id)!
    expect(row.admitConfirm).toMatch(/^You already have Leo Kim at 4:00 PM on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\. Admit Sam anyway\? You’d have two lessons at the same time\.$/)
  })
})
