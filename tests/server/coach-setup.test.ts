import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { inDays, inviteCode, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const slugOf = async (coach: ProviderActor) => (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId]))[0].slug
const week = [{ weekday: 1, startTime: '15:00', endTime: '19:00' }, { weekday: 6, startTime: '08:00', endTime: '12:00' }]

describe('the coach setup flow', () => {
  it('walks through offer, hours and pay, then opens times; pay alone lets invites and lessons be booked', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    const first = await as(coach)('coach.setupSteps', {})
    expect(first.steps.map((s) => [s.key, s.done, s.required])).toEqual([['offer', false, true], ['hours', false, true], ['pay', false, true], ['cancel', true, false], ['page', false, false]])
    expect(first).toMatchObject({ openTimes: false, canTakeBookings: false, missing: ['offer', 'hours', 'pay'] })
    expect(first.steps[3].text).toBe('Free to cancel until 24 hours before.')
    await as(coach)('provider.update', { ratePrivateCents: 9000 })
    expect((await as(coach)('coach.setupSteps', {})).missing).toEqual(['offer', 'hours', 'pay'])
    await as(coach)('provider.update', { privateMinutes: 60 })
    expect((await as(coach)('provider.settings', {})).privateMinutes).toBe(60)
    await as(coach)('hours.set', { hours: week })
    expect((await as(coach)('coach.setupSteps', {})).missing).toEqual(['pay'])
    await as(coach)('payHow.update', { takesCash: true })
    expect(await as(coach)('coach.setupSteps', {})).toMatchObject({ openTimes: true, canTakeBookings: true, missing: [] })
  })

  it('asks a hitter for their hitting length and price', async () => {
    const sam = await makeProvider('Sam Hit', { coaching: false, hitting: true, paySetUp: false })
    expect((await as(sam)('coach.setupSteps', {})).steps[0].text).toBe('Your hitting session length and price.')
    await as(sam)('provider.update', { rateHittingCents: 6000, hittingMinutes: 60 })
    expect((await as(sam)('coach.setupSteps', {})).steps[0].done).toBe(true)
  })

  it('doesn’t count the default cash setting until the coach saves how they get paid; a connected card counts', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    expect((await as(coach)('coach.setupSteps', {})).canTakeBookings).toBe(false)
    await db.query(`UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1`, [coach.providerId])
    expect((await as(coach)('coach.setupSteps', {})).canTakeBookings).toBe(true)
  })
})

describe('coaches who can’t take bookings yet', () => {
  it('can’t be booked, show no sessions on their page and stay out of Find until pay is set up', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Open clinic', capacity: 4, repeatWeekdays: null, priceCents: 3000, methods: ['cash'] })
    const maya = await makeUser('Maya Chen')
    await expect(as(maya)('bookings.create', { sessionId })).rejects.toMatchObject({ code: 'conflict', message: 'Alex isn’t taking bookings yet.', details: { reason: 'coach_not_ready' } })
    const slug = await slugOf(coach)
    expect(await as(maya)('schedule.public', { slug })).toMatchObject({ canTakeBookings: false, openTimes: false, sessions: [], events: [] })
    const listed = async () => (await as(maya)('find.search', {})).people.map((p) => p.name)
    expect(await listed()).not.toContain('Alex Rivera')
    await as(coach)('payHow.update', { takesCash: true })
    expect(await as(maya)('schedule.public', { slug })).toMatchObject({ canTakeBookings: true, sessions: [expect.objectContaining({ id: sessionId })] })
    expect(await listed()).toContain('Alex Rivera')
    await expect(as(maya)('bookings.create', { sessionId })).resolves.toMatchObject({ booking: { status: 'confirmed' } })
  })

  it('stops camp sign-ups the same way', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    const detail = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 4,
      schedule: { startDate: inDays(14), endDate: inDays(15), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Both days', priceCents: 0 }],
    } as never)
    await as(coach)('events.publish', { eventId: detail.event.id })
    const optionId = (await as(coach)('events.get', { eventId: detail.event.id })).options[0].id
    const maya = await makeUser('Maya Chen')
    await expect(as(maya)('events.register', { eventId: detail.event.id, optionId, playerId: maya.playerId, photoConsent: true } as never))
      .rejects.toMatchObject({ details: { reason: 'coach_not_ready' } })
  })
})

describe('bookable hours', () => {
  it('saves the whole week at once with the time between lessons, and refuses overlaps, backwards times and other coaches’ courts', async () => {
    const coach = await makeProvider('Alex Rivera')
    const saved = await as(coach)('hours.set', { hours: [week[1], week[0]], gapMinutes: 15 })
    expect(saved).toEqual({ timezone: 'America/Los_Angeles', gapMinutes: 15, hours: week.map((h) => ({ ...h, courtId: null })) })
    expect(await as(coach)('hours.get', {})).toEqual(saved)
    await expect(as(coach)('hours.set', { hours: [{ weekday: 1, startTime: '15:00', endTime: '17:00' }, { weekday: 1, startTime: '16:00', endTime: '18:00' }] }))
      .rejects.toMatchObject({ code: 'bad_request', details: { reason: 'hours_overlap' } })
    await expect(as(coach)('hours.set', { hours: [{ weekday: 2, startTime: '18:00', endTime: '17:00' }] })).rejects.toMatchObject({ details: { reason: 'hours_invalid' } })
    await expect(as(coach)('hours.set', { hours: [], gapMinutes: 20 } as never)).rejects.toMatchObject({ code: 'bad_request' })
    const other = await makeProvider('Other Coach')
    const court = await as(other)('courts.save', { name: 'Their court' } as never)
    await expect(as(coach)('hours.set', { hours: [{ ...week[0], courtId: court.id }] })).rejects.toMatchObject({ code: 'not_found' })
    const mine = await as(coach)('courts.save', { name: 'My court' } as never)
    expect((await as(coach)('hours.set', { hours: [{ ...week[0], courtId: mine.id }] })).hours).toEqual([{ ...week[0], courtId: mine.id }])
    expect((await as(coach)('hours.set', { hours: [] })).hours).toEqual([])
  })
})

describe('blocked time', () => {
  it('shows once and weekly blocks as Busy on the coach’s own calendar, keeps the note in the owner’s time-off list only, across a clock change', async () => {
    const coach = await makeProvider('Alex Rivera')
    const once = await as(coach)('timeOff.add', { date: '2027-03-03', startTime: '09:00', endTime: '10:00', note: 'Dentist' })
    expect(once).toMatchObject({ weekly: false, until: null, note: 'Dentist' })
    await as(coach)('timeOff.add', { date: '2027-03-02', startTime: '12:00', endTime: '13:00', weekly: true, until: '2027-03-16' })
    const days = (await as(coach)('calendar.days', { from: '2027-03-01', to: '2027-03-21' })).days
    const blocks = days.flatMap((d) => d.blocks.map((b) => [d.date, b.timeText, b.title, b.repeatText, b.hasNote]))
    expect(blocks).toEqual([
      ['2027-03-02', '12:00 – 1:00 PM', 'Busy', 'Every week', false],
      ['2027-03-03', '9:00 – 10:00 AM', 'Busy', null, true],
      ['2027-03-09', '12:00 – 1:00 PM', 'Busy', 'Every week', false],
      ['2027-03-16', '12:00 – 1:00 PM', 'Busy', 'Every week', false],
    ])
    expect(JSON.stringify(days)).not.toContain('Dentist')
    expect((await as(coach)('timeOff.list', {})).map((b) => b.note)).toContain('Dentist')
    expect(days.every((d) => d.items.length === 0)).toBe(true)
    const other = await makeProvider('Other Coach')
    expect((await as(other)('calendar.days', { from: '2027-03-01', to: '2027-03-21' })).days.flatMap((d) => d.blocks)).toEqual([])
    await expect(as(other)('timeOff.remove', { id: once.id })).rejects.toMatchObject({ code: 'not_found' })
    await as(coach)('timeOff.remove', { id: once.id })
    expect((await as(coach)('timeOff.list', {})).map((b) => b.weekly)).toEqual([true])
    await expect(as(coach)('timeOff.add', { date: '2027-03-02', startTime: '13:00', endTime: '12:00' })).rejects.toMatchObject({ details: { reason: 'time_off_invalid' } })
    await expect(as(coach)('timeOff.add', { date: '2027-03-02', startTime: '12:00', endTime: '13:00', until: '2027-04-01' })).rejects.toMatchObject({ details: { reason: 'time_off_invalid' } })
  })
})

describe('free lessons and clinics need no pay method', () => {
  it('a $0 session can be booked, shows on the page and in Find before pay is set up; a paid one on the same page still cannot', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    const free = (await makeSeries(coach, { title: 'Free clinic', capacity: 4, repeatWeekdays: null })).sessionIds[0]
    const paid = (await makeSeries(coach, { title: 'Paid clinic', capacity: 4, repeatWeekdays: null, priceCents: 3000, methods: ['cash'] })).sessionIds[0]
    const maya = await makeUser('Maya Chen')
    const slug = await slugOf(coach)
    const page = await as(maya)('schedule.public', { slug })
    expect(page).toMatchObject({ canTakeBookings: false, events: [] })
    expect(page.sessions.map((s) => [s.title, s.priceCents])).toEqual([['Free clinic', 0]])
    const found = await as(maya)('find.search', {})
    expect(JSON.stringify(found)).toContain(free)
    expect(JSON.stringify(found)).not.toContain(paid)
    await expect(as(maya)('bookings.create', { sessionId: paid })).rejects.toMatchObject({ details: { reason: 'coach_not_ready' } })
    await expect(as(maya)('bookings.create', { sessionId: free })).resolves.toMatchObject({ booking: { status: 'confirmed', priceCents: 0 }, checkoutUrl: null })
    expect((await as(coach)('coach.setupSteps', {})).canTakeBookings).toBe(false)
  })

  it('a free invite is accepted without a pay method, a paid invite is not, and neither changes the setup state', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const invite = async (title: string, priceCents: number, day: number) => {
      const made = await as(coach)('offerings.create', {
        kind: 'private', title, capacity: 1, priceCents, methods: priceCents ? ['cash'] : [], startDate: inDays(day), startTime: '10:00', durationMinutes: 60, holidays: 'keep', forPlayerId: maya.playerId, allowOverlap: true,
      } as never)
      return (made as { booking: { id: string } }).booking.id
    }
    const freeId = await invite('Free private', 0, 4)
    const paidId = await invite('Paid private', 6000, 6)
    await expect(as(maya)('bookings.acceptInvite', { bookingId: paidId, method: 'cash' })).rejects.toMatchObject({ details: { reason: 'coach_not_ready' } })
    await expect(as(maya)('bookings.acceptInvite', { bookingId: freeId })).resolves.toMatchObject({ confirmed: 1 })
    expect((await as(coach)('coach.setupSteps', {})).canTakeBookings).toBe(false)
  })

  it('a repeat booking checks every session it takes: all free goes through, any paid session refuses the whole repeat and leaves nothing behind', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    const day = weekdayOf(daysFromToday(2))
    const weekly = (title: string, startTime: string) => makeSeries(coach, { title, capacity: 4, repeatWeekdays: [day], startDate: daysFromToday(2), startTime, endDate: daysFromToday(30) })
    const maya = await makeUser('Maya Chen')
    const counts = async () => (await db.query<{ b: number; p: number; o: number }>(`SELECT (SELECT count(*) FROM bookings)::int AS b, (SELECT count(*) FROM payments)::int AS p, (SELECT count(*) FROM orders)::int AS o`))[0]

    const free = await weekly('Free weekly', '18:00')
    expect(free.sessionIds.length).toBeGreaterThan(2)
    const done = await as(maya)('bookings.create', { sessionId: free.sessionIds[0], repeat: { untilDate: daysFromToday(30) } })
    expect(done.bookings).toHaveLength(free.sessionIds.length)
    expect(done.bookings.every((b) => b.status === 'confirmed' && b.priceCents === 0)).toBe(true)
    expect(done.checkoutUrl).toBeNull()
    expect((await counts()).p).toBe(0)

    const mixed = await weekly('Mixed weekly', '10:00')
    await db.query(`UPDATE sessions SET price_cents = 3000 WHERE id = $1`, [mixed.sessionIds.at(-1)])
    const before = await counts()
    const refusal = await as(maya)('bookings.create', { sessionId: mixed.sessionIds[0], repeat: { untilDate: daysFromToday(30) } }).catch((e) => e)
    expect(refusal).toMatchObject({ code: 'conflict', details: { reason: 'coach_not_ready' } })
    expect(await counts()).toEqual(before)
    await expect(as(maya)('bookings.create', { sessionId: mixed.sessionIds[0] })).resolves.toMatchObject({ booking: { status: 'confirmed', priceCents: 0 } })
  })
})
