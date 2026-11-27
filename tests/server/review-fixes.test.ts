import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { icsText } from '@/server/modules/notifications/ics'
import { sendPhoneCode } from '@/server/modules/users/phone'
import { ensureActor } from '@/server/modules/users/accounts'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { bookPayAfterPrivate, makeProvider, makeSeries, makeUser, startSession } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const notes = (userId: string, kind: string) =>
  db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = $2 ORDER BY created_at`, [userId, kind])

async function camp(twoDayCapacity: number | null = null) {
  const coach = await makeProvider()
  const start = daysFromToday(10)
  const created = await as(coach)('events.create', {
    title: 'Camp', audience: 'adults', methods: ['cash'], capacity: 10,
    schedule: { startDate: start, endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: [{ label: 'Whole camp', priceCents: 30000 }, { label: 'Two days', priceCents: 30000, capacity: twoDayCapacity, dates: [start, daysFromToday(11)] }],
  } as never)
  await as(coach)('events.publish', { eventId: created.event.id })
  const view = await as(coach)('events.get', { eventId: created.event.id })
  const join = async (name: string, optionId: string) => {
    const player = await makeUser(name)
    const signed = await as(player)('events.register', { eventId: created.event.id, optionId, playerId: player.playerId!, photoConsent: true })
    return { player, registrationId: signed.registration.id }
  }
  return { coach, eventId: created.event.id, whole: view.options[0], two: view.options[1], join }
}

describe('server review queue', () => {
  it('R5: won’t make a draw while an entry is still paying or deciding', async () => {
    const coach = await makeProvider()
    const created = await as(coach)('events.create', {
      kind: 'match', title: 'Open', audience: 'adults', methods: [], capacity: 100,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(15), startTime: '08:00', endTime: '18:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 0 },
      options: [{ label: 'Singles', priceCents: 0, capacity: 16, division: { format: 'singles', gender: 'open', ageMin: null, ageMax: null, level: null } }],
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const optionId = (await as(coach)('events.get', { eventId: created.event.id })).options[0].id
    const ids: string[] = []
    for (const name of ['Ann', 'Bo', 'Cy']) {
      const p = await makeUser(name)
      ids.push((await as(p)('events.register', { eventId: created.event.id, optionId, playerId: p.playerId!, photoConsent: true } as never)).registration.id)
    }
    await db.query(`UPDATE event_registrations SET status = 'offered', offer_expires_at = now() + interval '1 hour' WHERE id = $1`, [ids[2]])
    await expect(as(coach)('draws.generate', { optionId, format: 'round_robin', seeding: 'random' })).rejects.toMatchObject({ details: { reason: 'entries_paying', count: 1 } })
    await db.query(`UPDATE event_registrations SET status = 'confirmed' WHERE id = $1`, [ids[2]])
    await expect(as(coach)('draws.generate', { optionId, format: 'round_robin', seeding: 'random' })).resolves.toBeDefined()
  })

  it('R7: a no-show fee charged to the card states the processing fee', async () => {
    const { coach, maya, sessionId, bookingId } = await bookPayAfterPrivate()
    await db.query(`UPDATE providers SET no_show_fee_pct = 50 WHERE id = $1`, [coach.providerId])
    await startSession(sessionId, 2)
    await as(coach)('bookings.attendance', { bookingId, outcome: 'no_show' })
    expect((await notes(maya.userId, 'booking.no_show'))[0].body).toMatch(/No-show fee: \$45 \(\+ \$1\.66 processing fee\)\.$/)
  })

  it('R10: only US and Canada numbers, and at most 10 codes an hour from one address', async () => {
    const fresh = (name: string) => ensureActor(db, { id: newId('usr'), email: `${name.toLowerCase()}@example.com`, name })
    const first = await fresh('First')
    await expect(as(first)('account.sendPhoneCode', { phone: '+44 7911 123456' })).rejects.toMatchObject({ details: { reason: 'phone_not_supported' } })
    for (let i = 0; i < 10; i++) {
      const user = await fresh(`U${i}`)
      await sendPhoneCode(db, user, `(415) 555-01${String(i).padStart(2, '0')}`, '203.0.113.9')
    }
    const late = await fresh('Late')
    await expect(sendPhoneCode(db, late, '(415) 555-0150', '203.0.113.9')).rejects.toMatchObject({ details: { reason: 'rate_limited' } })
    await expect(sendPhoneCode(db, late, '(415) 555-0150', '198.51.100.7')).resolves.toMatchObject({ phone: '+14155550150' })
  })

  it('R11: calendar text has no carriage returns or control characters', () => {
    expect(icsText('Court 1\r\nBring water, hat; \u0007ok')).toBe('Court 1\\nBring water\\, hat\\; ok')
  })

  it('R12: moving doesn’t count the mover’s own seat toward the target option', async () => {
    const c = await camp(1)
    await c.join('Bo', c.two.id)
    const a = await c.join('Ann', c.whole.id)
    const { targets } = await as(c.coach)('events.moveTargets', { registrationId: a.registrationId })
    expect(targets.find((t) => t.optionId === c.two.id)).toMatchObject({ allowed: false, reason: 'full', seatsLeft: 0 })
  })

  it('R13: Mark paid and Waive only for a booked or signed-up player', async () => {
    const c = await camp()
    const a = await c.join('Ann', c.whole.id)
    await db.query(`UPDATE event_registrations SET status = 'cancelled' WHERE id = $1`, [a.registrationId])
    await expect(as(c.coach)('events.markPaid', { registrationId: a.registrationId })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    await expect(as(c.coach)('events.waive', { registrationId: a.registrationId })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    const coach = await makeProvider('Coach Bo')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { priceCents: 3000, methods: ['cash'], capacity: 4 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [booking.id])
    await expect(as(coach)('bookings.markPaid', { bookingId: booking.id })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    await expect(as(coach)('bookings.waiveFee', { bookingId: booking.id })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
  })

  it('R14: moving into an option the player is already in says so', async () => {
    const c = await camp()
    const a = await c.join('Ann', c.whole.id)
    await as(a.player)('events.register', { eventId: c.eventId, optionId: c.two.id, playerId: a.player.playerId!, photoConsent: true })
    await expect(as(c.coach)('events.moveRegistration', { registrationId: a.registrationId, toOptionId: c.two.id })).rejects.toMatchObject({ details: { reason: 'already_registered' } })
  })

  it('R15: a day added later goes into every option', async () => {
    const c = await camp()
    await as(c.coach)('events.addDay', { eventId: c.eventId, date: daysFromToday(13), startTime: '09:00', endTime: '12:00' })
    const view = await as(c.coach)('events.get', { eventId: c.eventId })
    const added = view.days.find((d) => d.date === daysFromToday(13))!
    expect(view.options.every((o) => o.dayIds.includes(added.id))).toBe(true)
  })

  it('R16: the coach can’t remove a player once the session has started', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { priceCents: 0, capacity: 4 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId })
    await startSession(sessionId, 0)
    await expect(as(coach)('bookings.cancel', { bookingId: booking.id })).rejects.toMatchObject({ details: { reason: 'session_started' } })
  })
})

describe('US and Canada numbers only (R10)', () => {
  it('accepts US, Canada and Puerto Rico mobiles and refuses other NANP and non-mobile codes', async () => {
    const { toNorthAmericanPhone } = await import('@/lib/phone')
    expect(['(415) 555-0100', '+1 604 555 0100', '1-787-555-0100', '939 555 0100'].map(toNorthAmericanPhone)).toEqual(['+14155550100', '+16045550100', '+17875550100', '+19395550100'])
    expect(['+1 876 555 0100', '809-555-0100', '+1 268 555 0100', '671 555 0100', '800 555 0100', '911 555 0100', '415 155 0100', '+44 7911 123456', '555-0100'].map(toNorthAmericanPhone)).toEqual(Array(9).fill(null))
  })
})
