import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, formatDateTime, zonedParts, zonedToUtc, addDays } from '@/lib/time'
import { remindedText, remindedTodayError } from '@/server/modules/bookings/owed'
import { enqueueRegistrationReminders } from '@/server/modules/events/signups'
import { enqueueReminders, startsDayWord } from '@/server/modules/notifications/reminders'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, moveSessionSoon, startSession } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const plain = (s: string | null | undefined) => (s ?? '').replace(/ /g, ' ')
const LA = 'America/Los_Angeles'

async function cashCamp(coach: ProviderActor, capacity = 10) {
  const detail = await as(coach)('events.create', {
    title: 'Junior Camp', audience: 'adults', methods: ['cash'], capacity,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(18), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'Whole week', priceCents: 40000 }],
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  const view = await as(coach)('events.get', { eventId: detail.event.id })
  return { eventId: detail.event.id, optionId: view.options[0].id }
}

const signUp = (player: Actor, c: { eventId: string; optionId: string }) =>
  as(player)('events.register', { eventId: c.eventId, optionId: c.optionId, playerId: player.playerId, photoConsent: true, method: 'cash' } as never)

describe('camp sign-ups in Students', () => {
  it('adds the player to the creator’s students with the camp counted as upcoming and not paid, not to a co-host’s', async () => {
    const coach = await makeProvider()
    const cohost = await makeProvider('Coach Sam')
    const c = await cashCamp(coach)
    await as(coach)('events.inviteHost', { eventId: c.eventId, email: cohost.email })
    await as(cohost)('events.respondHost', { eventId: c.eventId, accept: true })
    const leo = await makeUser('Leo Kim')
    const signed = await signUp(leo, c)
    expect(signed.registration).toMatchObject({ status: 'confirmed', paymentStatus: 'due' })
    const students = await as(coach)('clients.list', {})
    expect(students).toEqual([expect.objectContaining({ playerName: 'Leo Kim', upcoming: 1, owedCents: 40000 })])
    expect(await as(cohost)('clients.list', {})).toEqual([])
    await as(coach)('events.markPaid', { registrationId: signed.registration.id })
    expect((await as(coach)('clients.list', {}))[0]).toMatchObject({ upcoming: 1, owedCents: 0 })
  })
})

describe('raising capacity', () => {
  it('moves the waitlist in, in the same change', async () => {
    const coach = await makeProvider()
    const c = await cashCamp(coach, 1)
    const maya = await makeUser('Maya')
    const ava = await makeUser('Ava')
    await signUp(maya, c)
    const waiting = await signUp(ava, c)
    expect(waiting.registration.status).toBe('waitlisted')
    await as(coach)('events.update', { eventId: c.eventId, capacity: 2 })
    const after = await as(ava)('events.registration', { registrationId: waiting.registration.id })
    expect(after.registration.status).toBe('confirmed')
    const note = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'event.waitlist_confirmed'`, [ava.userId])
    expect(note).toHaveLength(1)
  })
})

describe('reminded text', () => {
  it('reads the reminder time in the coach’s time zone', () => {
    expect(plain(remindedText(new Date('2026-11-28T05:00:00Z'), LA))).toBe('Reminded Nov 27, 9:00 PM')
    expect(remindedText(null, LA)).toBeNull()
  })

  it('says when they can remind again: the time if it is today for the coach, the date too if not', () => {
    const sameDay = remindedTodayError(new Date('2026-11-28T05:00:00Z'), LA, new Date('2026-11-28T15:00:00Z'))
    expect(plain(sameDay.message)).toBe('You can remind them again at 9:00 PM.')
    expect(sameDay.details).toMatchObject({ reason: 'reminded_today' })
    const nextDay = remindedTodayError(new Date('2026-11-28T15:00:00Z'), LA, new Date('2026-11-28T16:00:00Z'))
    expect(plain(nextDay.message)).toBe('You can remind them again on Nov 29 at 7:00 AM.')
    const lateEvening = remindedTodayError(new Date('2026-11-28T06:30:00Z'), LA, new Date('2026-11-28T07:30:00Z'))
    expect(plain(lateEvening.message)).toBe('You can remind them again on Nov 28 at 10:30 PM.')
  })

  it('is sent on money rows, roster rows and sign-up rows, and the second reminder explains when', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['cash'], priceCents: 3500 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await startSession(sessionId, 2)
    expect((await as(coach)('money.summary', {})).owed[0].remindedText).toBeNull()
    await as(coach)('money.remind', { bookingId: booking.id })
    const shape = /^Reminded [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M$/
    expect(plain((await as(coach)('money.summary', {})).owed[0].remindedText)).toMatch(shape)
    expect(plain((await as(coach)('sessions.roster', { sessionId }))[0].remindedText)).toMatch(shape)
    const again = await as(coach)('money.remind', { bookingId: booking.id }).catch((e) => e)
    expect(again).toMatchObject({ details: { reason: 'reminded_today' } })
    expect(plain(again.message)).toMatch(/^You can remind them again (at|on [A-Z][a-z]{2} \d{1,2} at) \d{1,2}:\d{2} [AP]M\.$/)

    const c = await cashCamp(coach)
    const leo = await makeUser('Leo')
    const reg = await signUp(leo, c)
    await as(coach)('money.remind', { registrationId: reg.registration.id })
    const rows = await as(coach)('events.registrations', { eventId: c.eventId })
    expect(plain(rows.find((r) => r.registrationId === reg.registration.id)!.remindedText)).toMatch(shape)
    expect(plain((await as(coach)('money.summary', {})).owedEvents[0].remindedText)).toMatch(shape)
  })
})

describe('reminder titles', () => {
  it('say Today or Tomorrow by the session’s own time zone, not UTC', () => {
    expect(startsDayWord(new Date('2026-11-29T17:00:00Z'), LA, new Date('2026-11-29T07:30:00Z'))).toBe('Tomorrow')
    expect(startsDayWord(new Date('2026-11-30T03:00:00Z'), LA, new Date('2026-11-29T16:00:00Z'))).toBe('Today')
    expect(startsDayWord(new Date('2026-11-30T03:00:00Z'), 'Asia/Tokyo', new Date('2026-11-29T16:00:00Z'))).toBe('Today')
    expect(startsDayWord(new Date('2026-11-29T15:30:00Z'), 'Asia/Tokyo', new Date('2026-11-29T14:30:00Z'))).toBe('Tomorrow')
    expect(plain(startsDayWord(new Date('2026-12-01T17:00:00Z'), LA, new Date('2026-11-29T16:00:00Z')))).toBe('Tue, Dec 1')
  })

  it('carry the date in the body of the day-before reminder', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior clinic' })
    const mia = await makeUser('Mia')
    await as(mia)('bookings.create', { sessionId })
    await moveSessionSoon(sessionId, 5)
    await enqueueReminders(db)
    const [row] = await db.query<{ title: string; body: string; startsAt: Date; tz: string }>(
      `SELECT n.title, n.body, s.starts_at AS "startsAt", o.timezone AS tz FROM notifications n, sessions s JOIN offerings o ON o.id = s.offering_id
       WHERE n.user_id = $1 AND n.kind = 'reminder.24h' AND s.id = $2`, [mia.userId, sessionId])
    expect(row.title).toBe(`${startsDayWord(row.startsAt, row.tz)}: Junior clinic`)
    expect(row.body).toBe(`Mia · ${formatDateTime(row.startsAt, row.tz)}.`)
  })
})

describe('camp payment reminders', () => {
  it('count from the last camp day, not the first', async () => {
    const coach = await makeProvider()
    const c = await cashCamp(coach)
    const leo = await makeUser('Leo')
    const reg = await signUp(leo, c)
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '20 days', ends_at = ends_at - interval '20 days' WHERE event_id = $1`, [c.eventId])
    const [{ lastEndsAt, tz }] = await db.query<{ lastEndsAt: Date; tz: string }>(
      `SELECT max(d.ends_at) AS "lastEndsAt", e.timezone AS tz FROM event_days d JOIN events e ON e.id = d.event_id WHERE d.event_id = $1 GROUP BY e.timezone`, [c.eventId])
    const dayAfter = zonedToUtc(addDays(zonedParts(new Date(lastEndsAt), tz).date, 1), '09:30', tz)
    expect(await enqueueRegistrationReminders(db, dayAfter)).toBe(1)
    const keys = await db.query<{ dedupe_key: string }>(`SELECT dedupe_key FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'`, [leo.userId])
    expect(keys.map((k) => k.dedupe_key)).toEqual([`unpaid:${reg.registration.id}:1`])
  })
})

describe('coach-added lessons', () => {
  it('put the confirm-by time in the invitation and move it with the lesson', async () => {
    const coach = await makeProvider()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { slug: (await as(coach)('provider.settings', {})).slug })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(5), startTime: '18:00', durationMinutes: 60, playerId: maya.playerId,
    } as never)
    const deadline = async () => (await db.query<{ expires: Date; startsAt: Date; tz: string }>(
      `SELECT b.offer_expires_at AS expires, s.starts_at AS "startsAt", o.timezone AS tz FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1`,
      [created.booking!.id]))[0]
    const before = await deadline()
    expect(new Date(before.startsAt).getTime() - new Date(before.expires).getTime()).toBe(24 * 3_600_000)
    const [invite] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.invited'`, [maya.userId])
    expect(invite.body).toContain(`Confirm by ${formatDateTime(before.expires, before.tz)} to keep the spot.`)
    await as(coach)('sessions.update', { sessionId: created.sessionId!, date: daysFromToday(7) })
    const after = await deadline()
    expect(new Date(after.startsAt).getTime() - new Date(after.expires).getTime()).toBe(24 * 3_600_000)
    expect(new Date(after.expires).getTime()).toBeGreaterThan(new Date(before.expires).getTime())
  })
})

describe('review fixes', () => {
  it('never lets a confirm-by time fall after the lesson starts, and refuses once it has started', async () => {
    const { bookingCheckoutUrl } = await import('@/server/modules/bookings/checkout')
    const coach = await makeProvider()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { slug: (await as(coach)('provider.settings', {})).slug })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(5), startTime: '18:00', durationMinutes: 60, playerId: maya.playerId,
    } as never)
    const tz = (await as(coach)('provider.settings', {})).timezone
    const soon = zonedParts(new Date(Date.now() + 15 * 60_000), tz)
    await as(coach)('sessions.update', { sessionId: created.sessionId!, date: soon.date, startTime: soon.time })
    const [row] = await db.query<{ expires: Date; startsAt: Date }>(
      `SELECT b.offer_expires_at AS expires, s.starts_at AS "startsAt" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1`, [created.booking!.id])
    expect(new Date(row.expires).getTime()).toBeLessThanOrEqual(new Date(row.startsAt).getTime())
    await db.query(`UPDATE sessions SET starts_at = now() - interval '1 minute', ends_at = now() + interval '59 minutes' WHERE id = $1`, [created.sessionId])
    await db.query(`UPDATE bookings SET offer_expires_at = now() + interval '1 hour' WHERE id = $1`, [created.booking!.id])
    await expect(as(maya)('bookings.acceptInvite', { bookingId: created.booking!.id })).rejects.toMatchObject({ message: 'This lesson has already started.', details: { reason: 'lesson_started' } })
    await expect(bookingCheckoutUrl(db, created.booking!.id)).rejects.toMatchObject({ details: { reason: 'lesson_started' } })
  })

  it('reads sign-up reminder times in the event’s time zone everywhere', async () => {
    const coach = await makeProvider()
    await db.query(`UPDATE providers SET timezone = 'America/Chicago' WHERE id = $1`, [coach.providerId])
    const c = await cashCamp(coach)
    await db.query(`UPDATE events SET timezone = 'America/Denver' WHERE id = $1`, [c.eventId])
    const leo = await makeUser('Leo')
    const reg = await signUp(leo, c)
    const sent = await as(coach)('money.remind', { registrationId: reg.registration.id })
    const want = remindedText(sent.remindedAt, 'America/Denver')
    expect((await as(coach)('money.summary', {})).owedEvents[0].remindedText).toBe(want)
    expect((await as(coach)('events.registrations', { eventId: c.eventId }))[0].remindedText).toBe(want)
    const again = await as(coach)('money.remind', { registrationId: reg.registration.id }).catch((e) => e)
    expect(again.message).toBe(remindedTodayError(sent.remindedAt, 'America/Denver').message)
  })

  it('leaves out of Students’ not paid what the family said they sent', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
    const maya = await makeUser('Maya')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['venmo'], priceCents: 6000 })
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    const detail = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['venmo'], capacity: 10,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(18), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 30000 }],
    } as never)
    await as(coach)('events.publish', { eventId: detail.event.id })
    const optionId = (await as(coach)('events.get', { eventId: detail.event.id })).options[0].id
    const reg = await as(maya)('events.register', { eventId: detail.event.id, optionId, playerId: maya.playerId, photoConsent: true, method: 'venmo' } as never)
    expect((await as(coach)('clients.list', {}))[0]).toMatchObject({ owedCents: 36000 })
    await as(maya)('events.markSent', { registrationId: reg.registration.id, method: 'venmo' })
    expect((await as(coach)('clients.list', {}))[0]).toMatchObject({ owedCents: 6000 })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    expect((await as(coach)('clients.list', {}))[0]).toMatchObject({ owedCents: 0 })
    expect((await as(coach)('money.summary', {})).owedCents).toBe(0)
  })

  it('shows a draw link only to those who can see it', async () => {
    const { drawLinkLabel } = await import('@/server/modules/events/views')
    expect(['none', 'draft', 'published'].map((s) => drawLinkLabel(s as 'none', true))).toEqual(['Run the draw', 'Finish the draw', 'See the draw'])
    expect(['none', 'draft', 'published'].map((s) => drawLinkLabel(s as 'none', false))).toEqual([null, null, 'See the draw'])
  })
})
