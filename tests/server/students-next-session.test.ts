import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function coachWithVenmo(name = 'Alex Rivera', opts: { coaching?: boolean; hitting?: boolean } = {}) {
  const coach = await makeProvider(name, opts)
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: `${name.split(' ')[0].toLowerCase()}-tennis` })
  return coach
}

async function parent(coach: ProviderActor, name = 'Dave Kim') {
  const dave = await makeUser(name)
  const kid = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  return { dave, kid, coach }
}

const startsAt = async (sessionId: string) => new Date((await db.query<{ at: Date }>(`SELECT starts_at AS at FROM sessions WHERE id = $1`, [sessionId]))[0].at).getTime()
const row = async (coach: ProviderActor, playerId: string) => (await as(coach)('clients.list', { includeArchived: true })).find((c) => c.playerId === playerId)!
const next = async (coach: ProviderActor, playerId: string) => {
  const at = (await row(coach, playerId)).nextSessionAt
  return at ? new Date(at).getTime() : null
}

async function lesson(coach: ProviderActor, over: Record<string, unknown> = {}) {
  return (await makeSeries(coach, { title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 9000, startDate: daysFromToday(4), ...over })).sessionIds[0]
}

describe('clients.list nextSessionAt: the soonest lesson or camp day a student is really booked into', () => {
  it('is the confirmed lesson’s start; the earliest of several; and the other fields keep their meaning', async () => {
    const { dave, kid, coach } = await parent(await coachWithVenmo())
    const later = await lesson(coach, { startDate: daysFromToday(6) })
    const sooner = await lesson(coach, { startDate: daysFromToday(3), startTime: '08:00' })
    await as(dave)('bookings.create', { sessionId: later, playerIds: [kid], method: 'venmo' })
    expect(await next(coach, kid)).toBe(await startsAt(later))
    await as(dave)('bookings.create', { sessionId: sooner, playerIds: [kid], method: 'venmo' })
    expect(await next(coach, kid)).toBe(await startsAt(sooner))
    const r = await row(coach, kid)
    expect(r).toMatchObject({ upcoming: 2, lastSessionAt: null, owedCents: 0, status: 'active', junior: true })
    expect(r.upcomingText).toBeTruthy()
  })

  it('is null with no upcoming lesson: nothing booked after cancelling, or only a past attended lesson', async () => {
    const { dave, kid, coach } = await parent(await coachWithVenmo())
    const first = await lesson(coach)
    const booked = await as(dave)('bookings.create', { sessionId: first, playerIds: [kid], method: 'venmo' })
    await as(dave)('bookings.cancel', { bookingId: booked.booking.id })
    expect(await next(coach, kid)).toBeNull()
    const past = await lesson(coach, { startTime: '07:00', startDate: daysFromToday(2) })
    const pastBooking = await as(dave)('bookings.create', { sessionId: past, playerIds: [kid], method: 'venmo' })
    await startSession(past, 5)
    await as(coach)('bookings.attendance', { bookingId: pastBooking.booking.id, outcome: 'attended' })
    const r = await row(coach, kid)
    expect(r.nextSessionAt).toBeNull()
    expect(r.lastSessionAt).not.toBeNull()
    expect(r.upcoming).toBe(0)
  })

  it('counts only confirmed bookings: a held card booking, a waitlisted one and a cancelled one are not upcoming lessons', async () => {
    const { dave, kid, coach } = await parent(await coachWithVenmo())
    const held = await lesson(coach, { methods: ['card'], cardTiming: 'at_booking', startDate: daysFromToday(3) })
    await as(dave)('bookings.create', { sessionId: held, playerIds: [kid], method: 'card' })
    const full = await lesson(coach, { startDate: daysFromToday(5), startTime: '08:00' })
    await as(await makeUser('Fill One'))('bookings.create', { sessionId: full, method: 'venmo' })
    const waiting = await as(dave)('bookings.create', { sessionId: full, playerIds: [kid], method: 'venmo' })
    expect(waiting.booking.status).toBe('waitlisted')
    expect(await next(coach, kid)).toBeNull()
    expect((await row(coach, kid)).upcoming).toBe(0)
    const sure = await lesson(coach, { startDate: daysFromToday(7), startTime: '07:00' })
    await as(dave)('bookings.create', { sessionId: sure, playerIds: [kid], method: 'venmo' })
    expect(await next(coach, kid)).toBe(await startsAt(sure))
  })

  it('a cancelled session does not count', async () => {
    const { dave, kid, coach } = await parent(await coachWithVenmo())
    const session = await lesson(coach, { startDate: daysFromToday(3) })
    const later = await lesson(coach, { startDate: daysFromToday(8) })
    await as(dave)('bookings.create', { sessionId: session, playerIds: [kid], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: later, playerIds: [kid], method: 'venmo' })
    await as(coach)('sessions.cancel', { sessionId: session })
    expect(await next(coach, kid)).toBe(await startsAt(later))
  })

  it('a provider sees only their own sessions for the same student', async () => {
    const alex = await coachWithVenmo('Alex Rivera')
    const beth = await coachWithVenmo('Beth Coach')
    const { dave, kid } = await parent(alex)
    const withAlex = await lesson(alex, { startDate: daysFromToday(9) })
    const withBeth = await lesson(beth, { startDate: daysFromToday(3) })
    await as(dave)('bookings.create', { sessionId: withAlex, playerIds: [kid], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: withBeth, playerIds: [kid], method: 'venmo' })
    expect(await next(alex, kid)).toBe(await startsAt(withAlex))
    expect(await next(beth, kid)).toBe(await startsAt(withBeth))
  })

  it('a paid hitter’s hitting session counts for the paid hitter’s own list', async () => {
    const hitter = await coachWithVenmo('Sam Okafor', { coaching: false, hitting: true })
    const maya: Actor = await makeUser('Maya Chen')
    const session = (await makeSeries(hitter, { title: 'Paid hitting', kind: 'hitting', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000, startDate: daysFromToday(3) })).sessionIds[0]
    await as(maya)('bookings.create', { sessionId: session, method: 'venmo' })
    const mine = (await as(hitter)('clients.list', { includeArchived: true })).find((c) => c.playerId === maya.playerId)!
    expect(new Date(mine.nextSessionAt!).getTime()).toBe(await startsAt(session))
    expect(mine.upcoming).toBe(1)
  })
})

describe('camp days and tournaments', () => {
  async function camp(coach: ProviderActor, kind: 'camp' | 'match', options: Record<string, unknown>[]) {
    const startDate = daysFromToday(10)
    const made = await as(coach)('events.create', {
      title: kind === 'camp' ? 'Winter Junior Camp' : 'Fremont Open', kind, audience: kind === 'camp' ? 'juniors' : 'all', methods: ['venmo'], capacity: 10,
      ...(kind === 'camp' ? { ageMin: 8, ageMax: 14 } : {}),
      schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options,
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const detail = await as(coach)('events.get', { eventId: made.event.id })
    return { eventId: made.event.id, startDate, options: detail.options }
  }

  const dayStart = async (eventId: string, index: number) => new Date((await db.query<{ at: Date }>(`SELECT starts_at AS at FROM event_days WHERE event_id = $1 ORDER BY date OFFSET $2 LIMIT 1`, [eventId, index]))[0].at).getTime()

  it('an earlier day the student did not pick is not their next day: only the days of their option count', async () => {
    const { dave, kid, coach } = await parent(await coachWithVenmo())
    const startDate = daysFromToday(10)
    const c = await camp(coach, 'camp', [
      { label: 'Whole camp', priceCents: 24000 },
      { label: 'Last two days', priceCents: 16000, dates: [addDays(startDate, 1), addDays(startDate, 2)] },
    ])
    const lastTwo = c.options.find((o) => o.label === 'Last two days')!
    await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-next-camp-1', entries: [{ playerId: kid, optionId: lastTwo.id }] })
    expect(await next(coach, kid)).toBe(await dayStart(c.eventId, 1))
    expect(await next(coach, kid)).not.toBe(await dayStart(c.eventId, 0))
    expect((await row(coach, kid)).upcoming).toBe(1)
  })

  it('a whole-camp registration starts at the first day; a cancelled day is skipped', async () => {
    const { dave, kid, coach } = await parent(await coachWithVenmo())
    const c = await camp(coach, 'camp', [{ label: 'Whole camp', priceCents: 24000 }])
    await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-next-camp-2', entries: [{ playerId: kid, optionId: c.options[0].id }] })
    expect(await next(coach, kid)).toBe(await dayStart(c.eventId, 0))
    const [first] = await db.query<{ id: string }>(`SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1`, [c.eventId])
    await as(coach)('events.cancelDay', { eventId: c.eventId, dayId: first.id, reason: null })
    expect((await db.query<{ status: string }>(`SELECT status FROM event_days WHERE id = $1`, [first.id]))[0].status).toBe('cancelled')
    expect(await next(coach, kid)).toBe(await dayStart(c.eventId, 1))
  })

  it('a lesson sooner than the camp wins, and a camp sooner than the lesson wins', async () => {
    const { dave, kid, coach } = await parent(await coachWithVenmo())
    const c = await camp(coach, 'camp', [{ label: 'Whole camp', priceCents: 24000 }])
    await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-next-camp-3', entries: [{ playerId: kid, optionId: c.options[0].id }] })
    const soon = await lesson(coach, { startDate: daysFromToday(3) })
    await as(dave)('bookings.create', { sessionId: soon, playerIds: [kid], method: 'venmo' })
    expect(await next(coach, kid)).toBe(await startsAt(soon))
    const late = await lesson(coach, { startDate: daysFromToday(20), startTime: '07:00' })
    await as(dave)('bookings.cancel', { bookingId: (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1`, [soon]))[0].id })
    await as(dave)('bookings.create', { sessionId: late, playerIds: [kid], method: 'venmo' })
    expect(await next(coach, kid)).toBe(await dayStart(c.eventId, 0))
  })

  it('a tournament registration alone is not an upcoming lesson: nextSessionAt stays null while the existing upcoming count still counts it', async () => {
    const coach = await coachWithVenmo()
    const maya: Actor = await makeUser('Maya Chen')
    const c = await camp(coach, 'match', [{ label: 'Open singles', priceCents: 3000, capacity: 8, division: { format: 'singles', gender: 'open' } }])
    await as(maya)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-next-match-1', entries: [{ playerId: maya.playerId!, optionId: c.options[0].id }] })
    const mine = (await as(coach)('clients.list', { includeArchived: true })).find((r) => r.playerId === maya.playerId)!
    expect(mine.nextSessionAt).toBeNull()
    expect(mine.upcoming).toBe(1)
  })

  it('a held camp registration is not counted', async () => {
    const { dave, kid, coach } = await parent(await coachWithVenmo())
    const c = await camp(coach, 'camp', [{ label: 'Whole camp', priceCents: 24000 }])
    await as(dave)('events.register', { eventId: c.eventId, photoConsent: true, method: 'venmo', requestId: 'req-next-camp-4', entries: [{ playerId: kid, optionId: c.options[0].id }] })
    await db.query(`UPDATE event_registrations SET status = 'held', hold_expires_at = now() + interval '1 hour' WHERE player_id = $1`, [kid])
    expect(await next(coach, kid)).toBeNull()
  })
})
