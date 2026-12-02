import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const notices = (userId: string) =>
  db.query<{ kind: string; title: string; body: string }>(`SELECT kind, title, body FROM notifications WHERE user_id = $1 AND kind IN ('session.moved','session.cancelled') ORDER BY created_at`, [userId])

const localOf = (sessionId: string) =>
  db.query<{ date: string; time: string; status: string }>(
    `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date, to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS time, status FROM sessions WHERE id = $1`, [sessionId])

const firstOn = (weekdays: number[]) => Array.from({ length: 7 }, (_, i) => daysFromToday(8 + i)).find((d) => weekdays.includes(weekdayOf(d)))!

describe('changing a public weekly series tells everyone signed up', () => {
  it('new days: each booked lesson moves to the new day that week, and the family gets one notice', async () => {
    const coach = await makeProvider()
    const start = firstOn([1, 2, 3, 4, 5])
    const day = weekdayOf(start)
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Junior Development', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: start, startTime: '17:00', repeatWeekdays: [day], endDate: daysFromToday(40) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sessionIds[0], method: 'cash' })
    await as(maya)('bookings.create', { sessionId: sessionIds[1], method: 'cash' })
    const newDay = (day + 2) % 7
    await as(coach)('offerings.move', { offeringId: offering.id, repeatWeekdays: [newDay], startTime: '18:00' })
    for (const id of sessionIds.slice(0, 2)) {
      const [row] = await localOf(id)
      expect(row.status).toBe('scheduled')
      expect(row.time).toBe('18:00')
      expect(new Date(`${row.date}T12:00:00Z`).getUTCDay()).toBe(newDay)
    }
    const told = await notices(maya.userId)
    expect(told).toHaveLength(1)
    expect(told[0].title).toMatch(/^Your group lessons with Coach Alex are now on [A-Z][a-z]+days at 6 PM\.$/)
    expect(told[0].body).toMatch(/^New dates: [A-Z][a-z]{2} [0-9]{1,2}, (?:[A-Z][a-z]{2} )?[0-9]{1,2}\. Can’t make it\? Cancel free from your booking\.$/)
    const booked = await db.query(`SELECT 1 FROM bookings WHERE session_id = ANY($1) AND status = 'confirmed'`, [sessionIds.slice(0, 2)])
    expect(booked).toHaveLength(2)
  })

  it('two days down to one: the lesson with no new day that week is cancelled and the family is told', async () => {
    const coach = await makeProvider()
    const start = firstOn([1, 2, 3, 4, 5, 6])
    const a = weekdayOf(start)
    const b = (a + 1) % 7
    const { offering } = await makeSeries(coach, { title: 'Clinic', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: start, startTime: '17:00', repeatWeekdays: [a, b], endDate: daysFromToday(30) })
    const [first, second] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 2`, [offering.id])
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: first.id, method: 'cash' })
    await as(maya)('bookings.create', { sessionId: second.id, method: 'cash' })
    await as(coach)('offerings.move', { offeringId: offering.id, repeatWeekdays: [a] })
    expect((await localOf(first.id))[0].status).toBe('scheduled')
    expect((await localOf(second.id))[0].status).toBe('cancelled')
    const told = await notices(maya.userId)
    expect(told).toHaveLength(1)
    expect(told[0].body).toMatch(/[A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2} is cancelled\./)
  })

  it('an earlier end date cancels the booked lessons after it with one notice per family', async () => {
    const coach = await makeProvider()
    const start = daysFromToday(3)
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Clinic', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: start, startTime: '17:00', repeatWeekdays: [weekdayOf(start)], endDate: daysFromToday(40) })
    const maya = await makeUser('Maya Chen')
    for (const id of sessionIds.slice(1, 4)) await as(maya)('bookings.create', { sessionId: id, method: 'cash' })
    await as(coach)('offerings.update', { offeringId: offering.id, endDate: daysFromToday(5) })
    for (const id of sessionIds.slice(1, 4)) expect((await localOf(id))[0].status).toBe('cancelled')
    const told = await notices(maya.userId)
    expect(told).toHaveLength(1)
    expect(told[0].kind).toBe('session.cancelled')
    expect(told[0].title).toMatch(/The 3 lessons after that are cancelled\.$/)
    expect(await db.query(`SELECT 1 FROM bookings WHERE offering_id = $1 AND status = 'invited'`, [offering.id])).toHaveLength(0)
  })

  it('a new place tells each family once', async () => {
    const coach = await makeProvider()
    const start = daysFromToday(3)
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Clinic', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: start, startTime: '17:00', repeatWeekdays: [weekdayOf(start)], endDate: daysFromToday(30) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sessionIds[0], method: 'cash' })
    await as(maya)('bookings.create', { sessionId: sessionIds[1], method: 'cash' })
    await as(coach)('offerings.update', { offeringId: offering.id, locationName: 'Riverside Courts' })
    const told = await notices(maya.userId)
    expect(told).toHaveLength(1)
    expect(told[0].title).toBe('Your group lessons with Coach Alex are now at Riverside Courts.')
    expect(told[0].body).toMatch(/^From [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\. Can’t make it\? Cancel free from your booking\.$/)
  })

  it('a longer lesson tells the family the new length', async () => {
    const coach = await makeProvider()
    const start = daysFromToday(3)
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Clinic', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: start, startTime: '17:00', repeatWeekdays: [weekdayOf(start)], endDate: daysFromToday(30) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sessionIds[0], method: 'cash' })
    await as(coach)('offerings.move', { offeringId: offering.id, durationMinutes: 90 })
    const told = await notices(maya.userId)
    expect(told).toHaveLength(1)
    expect(told[0].body).toContain('Each lesson is now 90 minutes.')
  })

  it('dropping Venmo tells families who chose Venmo and haven’t paid how they can pay now', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const start = daysFromToday(3)
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Clinic', capacity: 6, methods: ['cash', 'venmo'], priceCents: 3000, startDate: start, startTime: '17:00', repeatWeekdays: [weekdayOf(start)], endDate: daysFromToday(30) })
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Okafor')
    await as(maya)('bookings.create', { sessionId: sessionIds[0], method: 'venmo' })
    await as(maya)('bookings.create', { sessionId: sessionIds[1], method: 'venmo' })
    await as(sam)('bookings.create', { sessionId: sessionIds[0], method: 'cash' })
    await as(coach)('offerings.update', { offeringId: offering.id, methods: ['cash'] })
    const told = await notices(maya.userId)
    expect(told).toEqual([{ kind: 'session.moved', title: 'Clinic: new ways to pay', body: 'Coach no longer takes Venmo, so pay in cash.' }])
    expect(await notices(sam.userId)).toEqual([])
  })
})

describe('adding a student to every week', () => {
  it('sends the family one alert, not one per lesson', async () => {
    const coach = await makeProvider('Alex Rivera')
    const start = daysFromToday(3)
    const { offering } = await makeSeries(coach, { title: 'Clinic', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: start, startTime: '17:00', repeatWeekdays: [weekdayOf(start)], endDate: daysFromToday(30) })
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { slug: (await as(coach)('provider.settings', {})).slug, playerId: leo.id })
    const [first] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [offering.id])
    const result = await as(coach)('bookings.addPlayer', { sessionId: first.id, playerId: leo.id, allFuture: true })
    expect(result.added).toBeGreaterThan(1)
    const alerts = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.invited'`, [dave.userId])
    expect(alerts).toHaveLength(1)
    expect(alerts[0].title).toMatch(new RegExp(`^Alex Rivera added Leo to ${result.added} group lessons \\([A-Z][a-z]+days, `))
    expect(alerts[0].body).toBe(`$30 each. Confirm all ${result.added} lessons.`)
  })
})

describe('a price is required when there are ways to pay', () => {
  it('a camp with no price but a way to pay is refused', async () => {
    const coach = await makeProvider()
    await expect(as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: daysFromToday(10), endDate: daysFromToday(11), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 0 }],
    } as never)).rejects.toMatchObject({ message: 'Add a price, or make it free.' })
  })
})

describe('series page gaps and stopped series', () => {
  it('a date skipped for a camp says why and can be added back; a stopped series takes no new bookings', async () => {
    const coach = await makeProvider('Alex Rivera')
    const start = daysFromToday(9)
    const camp = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: start, endDate: start, startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 20000 }],
    } as never)
    await as(coach)('events.publish', { eventId: camp.event.id })
    const created = await as(coach)('offerings.create', {
      kind: 'group', title: 'Clinic', capacity: 6, priceCents: 3000, methods: ['cash'], startDate: daysFromToday(2), startTime: '10:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(start)], holidays: 'keep', endDate: daysFromToday(20), skipEventDays: true,
    } as never)
    const view = await as(coach)('offerings.get', { offeringId: created.offering.id })
    const gap = view.gaps.find((g) => g.date === start)!
    expect(gap.text).toMatch(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2} · skipped · Junior Camp that day$/)
    expect(gap.addBackLabel).toBe('Add it back')
    await expect(as(coach)('offerings.addDate', { offeringId: created.offering.id, date: start })).rejects.toMatchObject({ details: { reason: 'overlap_event' } })
    await db.query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [camp.event.id])
    const added = await as(coach)('offerings.addDate', { offeringId: created.offering.id, date: start })
    expect(added.message).toMatch(/^Added [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2} back\.$/)
    expect((await as(coach)('offerings.get', { offeringId: created.offering.id })).gaps.find((g) => g.date === start)).toBeUndefined()
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: added.sessionId, method: 'cash' })
    await as(coach)('offerings.archive', { offeringId: created.offering.id, cancelBooked: false })
    expect((await as(coach)('sessions.get', { sessionId: added.sessionId })).seatsText).toBe('Maya Chen booked · series stopped, no new bookings')
    expect((await as(coach)('sessions.get', { sessionId: added.sessionId })).actions).toMatchObject({ editSeries: false, addEveryWeek: false, addStudent: false })
    expect((await as(coach)('offerings.get', { offeringId: created.offering.id })).gaps.every((g) => g.addBackLabel === null)).toBe(true)
  })

  it('dates taken off because no one was booked say so', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { slug: (await as(coach)('provider.settings', {})).slug, playerId: leo.id })
    const start = daysFromToday(3)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: start, startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(start)], holidays: 'keep', endDate: daysFromToday(30), playerId: leo.id,
    } as never)
    const [, second] = await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at`, [created.offering.id])
    await as(dave)('bookings.declineInvite', { bookingId: second.id })
    await as(coach)('offerings.removeEmptyDates', { offeringId: created.offering.id })
    const gaps = (await as(coach)('offerings.get', { offeringId: created.offering.id })).gaps
    expect(gaps.some((g) => / · removed · no one was booked$/.test(g.text))).toBe(true)
  })
})

describe('US holidays in a new weekly series', () => {
  it('asks to skip them; skipped dates read “skipped · holiday”; keeping keeps them', async () => {
    const coach = await makeProvider('Alex Rivera')
    const christmas = `${new Date().getUTCFullYear()}-12-25`
    const daysOut = Math.round((Date.parse(`${christmas}T12:00:00Z`) - Date.now()) / 86_400_000)
    if (daysOut < 8 || daysOut > 80) return
    const input = {
      kind: 'group', title: 'Clinic', capacity: 6, priceCents: 3000, methods: ['cash'], startDate: `${new Date().getUTCFullYear()}-12-18`, startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [new Date(`${christmas}T12:00:00Z`).getUTCDay()], endDate: christmas,
    }
    const error = await as(coach)('offerings.create', input as never).catch((e) => e)
    expect(error.details.reason).toBe('holidays')
    expect(error.message).toMatch(/^This includes [A-Z][a-z]{2}, Dec 25 \(Christmas\)\. Skip it\?$/)
    expect(error.details.choices).toEqual({ skip: 'Skip it', keep: 'Keep it' })
    const skipped = await as(coach)('offerings.create', { ...input, holidays: 'skip' } as never)
    const gaps = (await as(coach)('offerings.get', { offeringId: skipped.offering.id })).gaps
    expect(gaps.find((g) => g.date === christmas)?.text).toMatch(/ · skipped · holiday$/)
    const kept = await as(coach)('offerings.create', { ...input, title: 'Clinic two', startTime: '09:00', holidays: 'keep' } as never)
    expect(await db.query(`SELECT 1 FROM sessions WHERE offering_id = $1 AND (starts_at AT TIME ZONE 'America/Los_Angeles')::date = $2::date`, [kept.offering.id, christmas])).toHaveLength(1)
  })

  it('a series running over Christmas this season asks before publishing', async () => {
    const coach = await makeProvider('Alex Rivera')
    const today = new Date()
    const year = today.getUTCMonth() === 11 && today.getUTCDate() >= 20 ? today.getUTCFullYear() + 1 : today.getUTCFullYear()
    const christmas = `${year}-12-25`
    const daysOut = Math.round((Date.parse(`${christmas}T12:00:00Z`) - Date.now()) / 86_400_000)
    if (daysOut < 2 || daysOut > 80) return
    const error = await as(coach)('offerings.create', {
      kind: 'group', title: 'Clinic', capacity: 6, priceCents: 3000, methods: ['cash'], startDate: daysFromToday(1), startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [new Date(`${christmas}T12:00:00Z`).getUTCDay()], endDate: `${year}-12-31`,
    } as never).catch((e) => e)
    expect(error.details.reason).toBe('holidays')
    expect(error.message).toContain('Dec 25 (Christmas)')
  })
})
