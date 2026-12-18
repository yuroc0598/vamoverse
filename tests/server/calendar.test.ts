import { db } from '@/server/db'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { daysFromToday, weekdayOf, zonedToUtc } from '@/lib/time'
import { coveredMs, hoursText, timeRangeText, weekRangeText } from '@/server/modules/calendar/coach'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser, startSession, inviteCode } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

async function publishedCamp(coach: ProviderActor, first: number, last: number) {
  const created = await as(coach)('events.create', {
    title: 'Summer Camp', audience: 'adults', methods: ['cash'], capacity: 10,
    schedule: { startDate: daysFromToday(first), endDate: daysFromToday(last), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }],
  } as never)
  await as(coach)('events.publish', { eventId: created.event.id })
  return created.event.id
}

async function week() {
  const coach = await makeProvider()
  const { sessionIds: [group] } = await makeSeries(coach, { title: 'Clinic', methods: ['cash'], priceCents: 4000, startDate: daysFromToday(2), startTime: '18:00' })
  const { sessionIds: [open] } = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, methods: ['cash'], priceCents: 9000, startDate: daysFromToday(2), startTime: '16:00' })
  const { sessionIds: [overlap] } = await makeSeries(coach, { title: 'Morning private', kind: 'private', capacity: 1, methods: ['cash'], priceCents: 9000, startDate: daysFromToday(1), startTime: '10:00' })
  const maya = await makeUser('Maya Chen')
  await as(maya)('bookings.create', { sessionId: group, method: 'cash' })
  await forceBooking(overlap, await makeUser('Leo Kim'))
  const eventId = await publishedCamp(coach, 1, 3)
  return { coach, group, open, overlap, eventId }
}

describe('coach calendar', () => {
  it('formats times, week ranges and hours the way the spec shows them', () => {
    expect(timeRangeText(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-01T01:00:00Z'), 'America/Los_Angeles')).toBe('4:00 – 5:00 PM')
    expect(timeRangeText(new Date('2026-12-01T19:00:00Z'), new Date('2026-12-01T21:00:00Z'), 'America/Los_Angeles')).toBe('11:00 AM – 1:00 PM')
    expect(weekRangeText('2026-11-23', '2026-11-29')).toBe('Nov 23 – 29')
    expect(weekRangeText('2026-11-30', '2026-12-06')).toBe('Nov 30 – Dec 6')
    expect(hoursText(14.5 * 3_600_000)).toBe('14 h 30 min on court')
    expect(hoursText(3.75 * 3_600_000)).toBe('3 h 45 min on court')
    expect(hoursText(4 * 3_600_000)).toBe('4 h on court')
    expect(hoursText(0.75 * 3_600_000)).toBe('45 min on court')
    expect(hoursText(3_600_000)).toBe('1 h on court')
    expect(hoursText(0)).toBeNull()
    const at = (h: number) => new Date(Date.UTC(2026, 11, 1, h))
    expect(coveredMs([{ startsAt: at(9), endsAt: at(12) }, { startsAt: at(10), endsAt: at(11) }, { startsAt: at(11), endsAt: at(13) }, { startsAt: at(15), endsAt: at(16) }])).toBe(5 * 3_600_000)
  })

  it('lists every day with titles, kinds, who is coming, who hasn’t paid, open slots and camp days', async () => {
    const { coach, group, open, eventId } = await week()
    const { days, today, timezone } = await as(coach)('calendar.days', { from: daysFromToday(0), to: daysFromToday(3) })
    expect(timezone).toBe('America/Los_Angeles')
    expect(today).toBe(daysFromToday(0))
    expect(days).toHaveLength(4)
    expect(days[0]).toMatchObject({ isToday: true, emptyText: 'Nothing on today.', items: [] })
    expect(days[0].title).toMatch(/^Today · [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/)
    expect(days[1].title).toMatch(/^Tomorrow · /)
    expect(days[2].title).toMatch(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/)
    expect(days[2].items.map((i) => [i.kind, i.title, i.timeText])).toEqual([
      ['camp', 'Summer Camp', '9:00 AM – 12:00 PM'], ['lesson', 'Private', '4:00 – 5:00 PM'], ['group_lesson', 'Clinic', '6:00 – 7:00 PM'],
    ])
    const [campDay, slot, clinic] = days[2].items
    expect(campDay).toMatchObject({ kindLabel: 'Camp', who: '0 of 10', dayText: 'Day 2 of 3', link: { eventId } })
    expect(slot).toMatchObject({ kindLabel: 'Lesson', open: true, who: 'No one booked yet', link: { sessionId: open } })
    expect(clinic).toMatchObject({ kindLabel: 'Group lesson', who: '1 of 2', notPaid: null, open: false, link: { sessionId: group } })
    expect(days[1].items.map((i) => i.who)).toEqual(['0 of 10', 'Leo Kim'])
    await expect(as(coach)('calendar.days', { from: daysFromToday(0), to: daysFromToday(60) })).rejects.toMatchObject({ details: { reason: 'range_invalid' } })
  })

  it('sums each week: hours counted once when things overlap, counts by kind, and a camp with no sign-ups waits under Not booked yet', async () => {
    const { coach } = await week()
    const { weeks } = await as(coach)('calendar.weeks', { from: daysFromToday(0), count: 2, weekStart: weekdayOf(daysFromToday(0)) })
    expect(weeks[0]).toMatchObject({ start: daysFromToday(0), end: daysFromToday(6), hours: '2 h on court', counts: '1 lesson · 1 group lesson', events: null, emptyText: null })
    expect(weeks[0].notBooked).toMatch(/Summer Camp \(no sign-ups yet\)$/)
    expect(weeks[0].title).toMatch(/^This week · /)
    expect(weeks[1]).toMatchObject({ hours: null, counts: null, events: null, emptyText: 'Nothing booked' })
    expect(weeks[1].title).toMatch(/^Next week · /)
    const snapped = await as(coach)('calendar.weeks', { from: daysFromToday(3), count: 1, weekStart: weekdayOf(daysFromToday(0)) })
    expect(snapped.weeks[0].start).toBe(daysFromToday(0))
  })

  it('shows only the tabs and add buttons for what the coach offers, with the not-paid badge on Money', async () => {
    const { coach } = await week()
    const nav = await as(coach)('coach.nav', {})
    expect(nav.tabs).toEqual([
      { key: 'calendar', label: 'Calendar', badge: null }, { key: 'lessons', label: 'Lessons', badge: null },
      { key: 'events', label: 'Camps & tournaments', badge: null }, { key: 'money', label: 'Money', badge: null },
    ])
    expect(nav.add.map((a) => a.label)).toEqual(['Add a lesson', 'Add a group lesson', 'New camp', 'New tournament'])
    expect(nav.menu.map((m) => m.label)).toEqual(['Settings', 'How you get paid', 'Calendar sync'])
    expect(nav.moneyNotice).toBe('Set up card payments to take cards and sell packages')
    const hitter = await makeProvider('Hana Hitter', { coaching: false, hitting: true })
    const hitterNav = await as(hitter)('coach.nav', {})
    expect(hitterNav.tabs.map((t) => t.key)).toEqual(['calendar', 'hitting', 'money'])
    expect(hitterNav.add).toEqual([{ key: 'hitting', label: 'Add paid hitting times' }])
  })

  it('fills the Lessons tab by schedule and filters camps and tournaments by kind', async () => {
    const { coach } = await week()
    await makeSeries(coach, { title: 'Tuesday group', methods: ['cash'], priceCents: 4000, startDate: daysFromToday(1), startTime: '20:00', durationMinutes: 90, repeatWeekdays: [2] })
    const once = await as(coach)('offerings.tab', { kind: 'lessons', schedule: 'once' })
    expect(once).toMatchObject({ offerings: [], offeringsEmpty: null })
    expect(once.upcoming.map((d) => [d.title.split(' · ')[0], d.items.map((i) => i.title)])).toEqual([['Tomorrow', ['Morning private']], [once.upcoming[1].title, ['Private', 'Clinic']]])
    const weekly = await as(coach)('offerings.tab', { kind: 'lessons', schedule: 'weekly' })
    expect(weekly.offerings).toEqual([expect.objectContaining({ title: 'Tuesday group', kindLabel: 'Group lesson', summary: 'Tuesdays · 8:00 – 9:30 PM · $40' })])
    expect(weekly).toMatchObject({ addLabel: 'Add a lesson', upcomingEmpty: 'Nothing coming up.' })
    const hitting = await as(coach)('offerings.tab', { kind: 'hitting', schedule: 'weekly' })
    expect(hitting).toMatchObject({ upcoming: [], offerings: [], offeringsEmpty: 'No weekly paid hitting times yet.', addLabel: 'Add paid hitting times' })
    expect((await as(coach)('events.hosting', { kind: 'camp' })).events).toHaveLength(1)
    expect((await as(coach)('events.hosting', { kind: 'match' })).events).toHaveLength(0)
  })
})

describe('adding a one-time lesson for a student', () => {
  const lesson = (overrides: Record<string, unknown> = {}) => ({
    kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(3), startTime: '18:00', durationMinutes: 60, ...overrides,
  }) as never

  it('books the chosen student in and returns the lesson to open', async () => {
    const coach = await makeProvider()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const created = await as(coach)('offerings.create', { ...(lesson() as object), playerId: maya.playerId } as never)
    expect(created.sessionId).toEqual(expect.any(String))
    expect(created.booking).toMatchObject({ status: 'invited' })
    const roster = await as(coach)('sessions.roster', { sessionId: created.sessionId! })
    expect(roster.map((r) => r.playerName)).toEqual(['Maya Chen'])
    const plain = await as(coach)('offerings.create', lesson({ startTime: '10:00' }))
    expect(plain).toMatchObject({ sessionId: expect.any(String), booking: null })
  })

  it('“For” works for a hitting session too, under the name forPlayerId; a group lesson can’t be for one student', async () => {
    const coach = await makeProvider()
    await db.query(`UPDATE providers SET offers_hitting = true WHERE id = $1`, [coach.providerId])
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const hit = await as(coach)('offerings.create', { ...(lesson({ kind: 'hitting', title: 'Hitting', startTime: '11:00' }) as object), forPlayerId: maya.playerId } as never)
    expect(hit).toMatchObject({ booking: { status: 'invited' }, offering: { visibility: 'invite' } })
    await expect(as(coach)('offerings.create', { ...(lesson({ kind: 'group', title: 'Group', capacity: 6, startTime: '12:00' }) as object), forPlayerId: maya.playerId } as never))
      .rejects.toMatchObject({ details: { reason: 'student_kind' } })
  })

  it('refuses a stranger, a missing player or open slots, and leaves nothing behind', async () => {
    const coach = await makeProvider()
    const stranger = await makeUser('Sam')
    await expect(as(coach)('offerings.create', { ...(lesson() as object), playerId: stranger.playerId } as never)).rejects.toMatchObject({ code: 'forbidden', message: 'Connect with Sam first.', details: { reason: 'not_connected' } })
    await expect(as(coach)('offerings.create', { ...(lesson() as object), playerId: 'ply_missing' } as never)).rejects.toMatchObject({ code: 'not_found' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    await expect(as(coach)('offerings.create', { ...(lesson({ repeatWeekdays: [2], holidays: 'keep', slotsPerDay: 3 }) as object), playerId: maya.playerId } as never)).rejects.toMatchObject({ details: { reason: 'student_kind' } })
    expect(await as(coach)('offerings.list', {})).toEqual([])
  })
})

describe('adding a lesson for a student is all or nothing', () => {
  it('when the student can’t be placed, no lesson is left behind and nobody else’s booking is touched', async () => {
    const coach = await makeProvider()
    const code = await inviteCode(coach)
    const maya = await makeUser('Maya Chen')
    const leo = await makeUser('Leo Kim')
    await as(maya)('clients.join', { code })
    await as(leo)('clients.join', { code })
    const lesson = { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(3), startTime: '18:00', durationMinutes: 60 }
    const first = await as(coach)('offerings.create', { ...lesson, playerId: maya.playerId } as never)
    await expect(as(coach)('offerings.create', { ...lesson, title: 'Second', playerId: leo.playerId } as never)).rejects.toMatchObject({ code: 'conflict' })
    expect((await db.query<{ title: string }>(`SELECT title FROM offerings WHERE provider_id = $1`, [coach.providerId])).map((o) => o.title)).toEqual(['Private lesson'])
    expect((await as(coach)('sessions.roster', { sessionId: first.sessionId! })).map((r) => [r.playerName, r.status])).toEqual([['Maya Chen', 'invited']])
  })
})

describe('the coach’s own bookings', () => {
  it('shows a lesson the coach booked with someone else as “Your booking”, without counting it as their own work', async () => {
    const coach = await makeProvider()
    const other = await makeProvider('Coach Bo')
    const { sessionIds: [sessionId] } = await makeSeries(other, { title: 'Serve clinic', methods: ['cash'], priceCents: 3000, startDate: daysFromToday(1), startTime: '08:00' })
    await as(coach)('account.setLevel', { playsTennis: true, level: { tier: 'intermediate' } })
    const { booking } = await as(coach)('bookings.create', { sessionId, method: 'cash' })
    const { days } = await as(coach)('calendar.days', { from: daysFromToday(1), to: daysFromToday(1) })
    expect(days[0].items).toEqual([expect.objectContaining({
      kind: 'booking', kindLabel: 'Your booking', title: 'Serve clinic · Coach Bo', who: 'Coach Alex', timeText: '8:00 – 9:00 AM', link: expect.objectContaining({ bookingId: booking.id }),
    })])
    const { weeks } = await as(coach)('calendar.weeks', { from: daysFromToday(1), count: 1, weekStart: weekdayOf(daysFromToday(1)) })
    expect(weeks[0]).toMatchObject({ hours: null, emptyText: 'Nothing booked' })
  })
})

describe('coach findings', () => {
  it('names scheduled-but-unbooked lessons on the week card instead of saying nothing is booked', async () => {
    const coach = await makeProvider()
    const today = daysFromToday(0)
    await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, startDate: daysFromToday(1), startTime: '08:00', repeatWeekdays: null })
    await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, startDate: daysFromToday(1), startTime: '10:00', repeatWeekdays: null })
    await makeSeries(coach, { title: 'Clinic', capacity: 8, startDate: daysFromToday(2), startTime: '18:00', repeatWeekdays: null })
    const { weeks } = await as(coach)('calendar.weeks', { from: today, count: 2, weekStart: weekdayOf(today) })
    expect(weeks[0]).toMatchObject({ hours: null, counts: null, notBooked: 'Not booked yet: 2 lessons · 1 group lesson', openTimes: null, notConfirmed: null, emptyText: null })
    expect(weeks[1]).toMatchObject({ notBooked: null, emptyText: 'Nothing booked' })
    const maya = await makeUser('Maya')
    const { sessionIds: [booked] } = await makeSeries(coach, { title: 'Clinic', capacity: 8, startDate: daysFromToday(3), startTime: '18:00', repeatWeekdays: null })
    await as(maya)('bookings.create', { sessionId: booked })
    const after = (await as(coach)('calendar.weeks', { from: today, count: 1, weekStart: weekdayOf(today) })).weeks[0]
    expect(after).toMatchObject({ hours: '1 h on court', counts: '1 group lesson', notBooked: 'Not booked yet: 2 lessons · 1 group lesson', emptyText: null })
  })

  it('sends one empty line on a tab with nothing at all', async () => {
    const coach = await makeProvider()
    expect(await as(coach)('offerings.tab', { kind: 'lessons', schedule: 'once' })).toMatchObject({ upcoming: [], offerings: [], emptyText: 'No one-time lessons coming up.' })
    expect(await as(coach)('offerings.tab', { kind: 'lessons', schedule: 'weekly' })).toMatchObject({ emptyText: 'No weekly lessons yet.' })
    await makeSeries(coach, { title: 'Clinic', startDate: daysFromToday(2), repeatWeekdays: null })
    expect(await as(coach)('offerings.tab', { kind: 'lessons', schedule: 'once' })).toMatchObject({ emptyText: null, offerings: [], offeringsEmpty: null, upcoming: [expect.objectContaining({ items: [expect.objectContaining({ title: 'Clinic' })] })] })
  })

  it('lets the coach add only on today or later', async () => {
    const coach = await makeProvider()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-02T20:00:00Z'))
    try {
      const { days } = await as(coach)('calendar.days', { from: '2026-12-01', to: '2026-12-03' })
      expect(days.map((d) => [d.date, d.canAdd])).toEqual([['2026-12-01', false], ['2026-12-02', true], ['2026-12-03', true]])
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts a new lesson tonight at 6 when that is an hour away, else at the next whole hour an hour out, else tomorrow, and refuses a time that has passed', async () => {
    const { defaultStart } = await import('@/server/modules/schedule/offerings')
    const LA = 'America/Los_Angeles'
    expect(defaultStart(LA, new Date('2026-11-29T00:59:00Z'))).toEqual({ date: '2026-11-28', time: '18:00' })
    expect(defaultStart(LA, new Date('2026-11-29T01:01:00Z'))).toEqual({ date: '2026-11-28', time: '19:00' })
    expect(defaultStart(LA, new Date('2026-11-29T05:34:00Z'))).toEqual({ date: '2026-11-29', time: '18:00' })
    expect(defaultStart(LA, new Date('2026-11-29T05:34:00Z'), [], '15:30')).toEqual({ date: '2026-11-29', time: '15:30' })
    expect(defaultStart('Asia/Tokyo', new Date('2026-11-29T05:34:00Z'))).toEqual({ date: '2026-11-29', time: '18:00' })
    const coach = await makeProvider()
    const settings = await as(coach)('provider.settings', {})
    expect(settings.defaultStart).toEqual(defaultStart(settings.timezone))
    const lesson = { kind: 'private', title: 'Private', capacity: 1, priceCents: 0, methods: [], startDate: daysFromToday(-1), startTime: '18:00', durationMinutes: 60 }
    await expect(as(coach)('offerings.create', lesson as never)).rejects.toMatchObject({ message: 'Pick a time that hasn’t passed yet.', details: { reason: 'start_passed' } })
  })
})

describe('review fixes', () => {
  it('starts an add on an empty day at the usual time (6 PM if none), later today at the next whole hour an hour away, and only if it ends by 10 PM', async () => {
    const { startOn } = await import('@/server/modules/schedule/offerings')
    const LA = 'America/Los_Angeles'
    expect(startOn('2026-11-29', LA, new Date('2026-11-30T03:40:00Z'))).toEqual({ date: '2026-11-29', time: '21:00' })
    expect(startOn('2026-11-29', LA, new Date('2026-11-30T04:00:00Z'))).toEqual({ date: '2026-11-29', time: '21:00' })
    expect(startOn('2026-11-29', LA, new Date('2026-11-30T04:01:00Z'))).toBeNull()
    expect(startOn('2026-11-29', LA, new Date('2026-11-30T07:10:00Z'))).toBeNull()
    expect(startOn('2026-11-29', LA, new Date('2026-11-30T06:00:00Z'))).toBeNull()
    expect(startOn('2026-12-02', LA, new Date('2026-11-30T03:40:00Z'), [], '15:30')).toEqual({ date: '2026-12-02', time: '15:30' })
    expect(startOn('2026-11-29', LA, new Date('2026-11-30T00:59:00Z'))).toEqual({ date: '2026-11-29', time: '18:00' })
    expect(startOn('2026-11-29', LA, new Date('2026-11-30T01:01:00Z'))).toEqual({ date: '2026-11-29', time: '19:00' })
    expect(startOn('2026-11-30', LA, new Date('2026-11-30T07:10:00Z'))).toEqual({ date: '2026-11-30', time: '18:00' })
    expect(startOn('2026-11-28', LA, new Date('2026-11-30T03:40:00Z'))).toBeNull()
    const at = (date: string, from: string, to: string) => ({ startsAt: zonedToUtc(date, from, LA), endsAt: zonedToUtc(date, to, LA) })
    const now = new Date('2026-11-30T03:40:00Z')
    expect(startOn('2026-12-01', LA, now, [at('2026-12-01', '16:00', '17:00'), at('2026-12-01', '18:00', '20:00')])).toEqual({ date: '2026-12-01', time: '17:00' })
    expect(startOn('2026-12-03', LA, now, [at('2026-12-03', '16:00', '19:00')])).toEqual({ date: '2026-12-03', time: '19:00' })
    expect(startOn('2026-12-03', LA, now, [at('2026-12-03', '15:30', '16:45')])).toEqual({ date: '2026-12-03', time: '17:00' })
    expect(startOn('2026-12-03', LA, now, [at('2026-12-03', '16:00', '22:00')])).toEqual({ date: '2026-12-03', time: '07:00' })
    expect(startOn('2026-12-03', LA, now, [at('2026-12-03', '16:00', '22:00')], '14:00')).toEqual({ date: '2026-12-03', time: '14:00' })
    expect(startOn('2026-12-04', LA, now, [at('2026-12-03', '16:00', '22:00')], '17:00')).toEqual({ date: '2026-12-04', time: '17:00' })
    const coach = await makeProvider()
    const { days } = await as(coach)('calendar.days', { from: daysFromToday(0), to: daysFromToday(1) })
    expect(days[1].addStart).toEqual({ date: daysFromToday(1), time: '18:00' })
    expect(days.every((d) => d.canAdd === (d.addStart !== null))).toBe(true)
  })

  it('leaves started sessions out of Not booked yet, and counts open slots as open times', async () => {
    const coach = await makeProvider()
    const today = daysFromToday(0)
    const { sessionIds: [lastWeek] } = await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, startDate: daysFromToday(1), startTime: '08:00', repeatWeekdays: null })
    await startSession(lastWeek, 24 * 7 + 2)
    const past = await as(coach)('calendar.weeks', { from: daysFromToday(-7), count: 1, weekStart: weekdayOf(daysFromToday(-7)) })
    expect(past.weeks[0]).toMatchObject({ notBooked: null, emptyText: 'Nothing booked' })
    await makeSeries(coach, { title: 'Clinic', capacity: 8, startDate: daysFromToday(2), startTime: '18:00', repeatWeekdays: null })
    await makeSeries(coach, { kind: 'private', title: 'Open times', capacity: 1, slotsPerDay: 4, durationMinutes: 60, startDate: daysFromToday(3), startTime: '09:00', repeatWeekdays: null })
    const { weeks } = await as(coach)('calendar.weeks', { from: today, count: 1, weekStart: weekdayOf(today) })
    expect(weeks[0].notBooked).toBe('Not booked yet: 1 group lesson · 4 open times')
  })

  it('accepts open slots for later today and refuses them only when every slot has passed', async () => {
    const coach = await makeProvider()
    const { timezone } = await as(coach)('provider.settings', {})
    const day = daysFromToday(1)
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(zonedToUtc(day, '10:30', timezone))
      const slots = { kind: 'private', title: 'Open times', capacity: 1, priceCents: 0, methods: [], slotsPerDay: 4, durationMinutes: 60, startDate: day, startTime: '10:00' }
      const created = await as(coach)('offerings.create', slots as never)
      expect(created.sessionsCreated).toBe(3)
      await expect(as(coach)('offerings.create', { ...slots, startTime: '06:00' } as never)).rejects.toMatchObject({ details: { reason: 'start_passed' } })
      await expect(as(coach)('offerings.create', { ...slots, slotsPerDay: 1 } as never)).rejects.toMatchObject({ details: { reason: 'start_passed' } })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('website coach follow-ups', () => {
  it('invites hold a seat and show as not confirmed on the week and in the seat line', async () => {
    const { coachSeatsLabel } = await import('@/lib/format')
    expect(coachSeatsLabel(1, 1, 0, 1)).toBe('1 of 1 · not confirmed')
    expect(coachSeatsLabel(3, 8, 0, 1)).toBe('2 of 8 booked · 1 not confirmed')
    const coach = await makeProvider()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '18:00', durationMinutes: 60, playerId: maya.playerId,
    } as never)
    const today = daysFromToday(0)
    const { weeks } = await as(coach)('calendar.weeks', { from: today, count: 1, weekStart: weekdayOf(today) })
    expect(weeks[0]).toMatchObject({ hours: null, counts: null, notBooked: 'Not booked yet: 1 not confirmed', emptyText: null })
    expect(await as(coach)('sessions.get', { sessionId: created.sessionId! })).toMatchObject({ seatsTaken: 1, invitedCount: 1 })
  })

  it('suggests the first free whole hour from the day’s first session, and an earlier hour when the evening is full', async () => {
    const { startOn, defaultStart } = await import('@/server/modules/schedule/offerings')
    const LA = 'America/Los_Angeles'
    const now = new Date('2026-11-29T20:00:00Z')
    const at = (h: number) => zonedToUtc('2026-11-30', `${h}:00`, LA)
    const busy = (from: number, to: number) => ({ startsAt: at(from), endsAt: at(to) })
    expect(startOn('2026-11-30', LA, now, [busy(18, 19)])).toEqual({ date: '2026-11-30', time: '19:00' })
    expect(startOn('2026-11-30', LA, now, [busy(18, 19), busy(19, 20)])).toEqual({ date: '2026-11-30', time: '20:00' })
    expect(startOn('2026-11-30', LA, now, [busy(18, 23)])).toEqual({ date: '2026-11-30', time: '07:00' })
    expect(startOn('2026-11-30', LA, now, [{ startsAt: zonedToUtc('2026-11-30', '18:30', LA), endsAt: zonedToUtc('2026-11-30', '19:30', LA) }])).toEqual({ date: '2026-11-30', time: '20:00' })
    expect(defaultStart(LA, new Date('2026-11-30T08:00:00Z'), [busy(18, 19)])).toEqual({ date: '2026-11-30', time: '19:00' })
    const coach = await makeProvider()
    await makeSeries(coach, { title: 'Clinic', startDate: daysFromToday(1), startTime: '18:00', durationMinutes: 60 })
    const { days } = await as(coach)('calendar.days', { from: daysFromToday(1), to: daysFromToday(1) })
    expect(days[0].addStart).toEqual({ date: daysFromToday(1), time: '19:00' })
  })
})

describe('the usual start for an empty day', () => {
  it('is the most common start of booked lessons, ties to the earlier time, else the series rule, else 6 PM', async () => {
    const { usualStart } = await import('@/server/modules/schedule/offerings')
    const coach = await makeProvider()
    expect(await usualStart(db, coach.providerId)).toBe('18:00')
    await makeSeries(coach, { title: 'Open times', kind: 'private', capacity: 1, startTime: '16:00', repeatWeekdays: [1, 2, 3, 4, 5], slotsPerDay: 3, allowOverlap: true })
    expect(await usualStart(db, coach.providerId)).toBe('16:00')
    const five = await makeSeries(coach, { title: 'Clinic 5', capacity: 4, startTime: '17:00', startDate: daysFromToday(4) })
    const seven = await makeSeries(coach, { title: 'Clinic 7', capacity: 4, startTime: '19:00', startDate: daysFromToday(5) })
    await forceBooking(seven.sessionIds[0], await makeUser('Ann Ray'))
    await forceBooking(five.sessionIds[0], await makeUser('Bo Lee'))
    expect(await usualStart(db, coach.providerId)).toBe('17:00')
    const later = await makeSeries(coach, { title: 'Clinic 7 again', capacity: 4, startTime: '19:00', startDate: daysFromToday(6) })
    await forceBooking(later.sessionIds[0], await makeUser('Cy Park'))
    expect(await usualStart(db, coach.providerId)).toBe('19:00')
  })
})

describe('the coach week counts open times', () => {
  it('says how many open times are left, as a number', async () => {
    const coach = await makeProvider()
    await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, priceCents: 0, methods: [], startDate: daysFromToday(2), startTime: '09:00', slotsPerDay: 3 })
    const { weeks } = await as(coach)('calendar.weeks', { from: daysFromToday(1), count: 1, weekStart: weekdayOf(daysFromToday(1)) })
    expect(weeks[0]).toMatchObject({ openTimes: 3, notConfirmed: null })
  })
})
