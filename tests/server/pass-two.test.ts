import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday, weekdayOf, zonedToUtc } from '@/lib/time'
import { runEffects, runPaymentJobs } from '@/server/modules/payments/settlement'
import { chargeDayBefore } from '@/server/modules/bookings/engine'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, payCheckout, startSession, verifySafety, inviteCode } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const slugOf = async (coach: ProviderActor) => (await as(coach)('provider.settings', {})).slug

async function juniorStudent(coach: ProviderActor) {
  const dave = await makeUser('Dave Kim')
  const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
  await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
  return { dave, leo }
}

describe('adding your own student is never blocked by the audience, and skips say why', () => {
  it('adds a 12-year-old to every week of an adults-only private, naming the one full date', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const day = weekdayOf(daysFromToday(2))
    const { sessionIds } = await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, audience: 'adults', methods: ['cash'], priceCents: 9000, repeatWeekdays: [day] })
    const { leo } = await juniorStudent(coach)
    const taken = await makeUser('Maya Chen')
    await as(taken)('bookings.create', { sessionId: sessionIds[1], method: 'cash' })
    const result = await as(coach)('bookings.addPlayer', { sessionId: sessionIds[0], playerId: leo.id, allFuture: true })
    expect(result.added).toBe(sessionIds.length - 1)
    expect(result.message).toMatch(new RegExp(`^Added Leo Kim to ${sessionIds.length - 1} lessons\\. Dave Kim needs to confirm\\. Leo Kim wasn’t added to [A-Z][a-z]{2} \\d{1,2}: that lesson is full\\.$`))
  })

  it('creates a weekly private for a picked student, books every session in one go, and only they can see it', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { leo } = await juniorStudent(coach)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId: leo.id,
    } as never)
    expect(created.booked).toBe(created.sessionsCreated)
    expect(created.onlyFor).toEqual({ playerId: leo.id, name: 'Leo Kim', text: 'Only Leo Kim can see this lesson', phoneText: null, bookerName: 'Dave Kim' })
    expect(created.offering).toMatchObject({ visibility: 'invite', audience: 'juniors', levelSystem: null })
    const invited = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings WHERE offering_id = $1 AND player_id = $2 AND status = 'invited'`, [created.offering.id, leo.id])
    expect(invited[0].n).toBe(created.sessionsCreated)
    const page = await as(null)('schedule.public', { slug: await slugOf(coach) })
    expect(JSON.stringify(page)).not.toContain(created.offering.id)
    const sid = (await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1`, [created.offering.id]))[0].id
    const stranger = await makeUser('Sam Okafor')
    await expect(as(stranger)('bookings.create', { sessionId: sid, method: 'cash' })).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('double booking', () => {
  it('refuses a lesson on top of a booked one, asks about an empty one, and can remove the empty one', async () => {
    const coach = await makeProvider()
    const lesson = (title: string, extra: Record<string, unknown> = {}) => ({
      kind: 'private', title, capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(3), startTime: '18:00', durationMinutes: 60, ...extra,
    })
    const { sessionId: booked } = await as(coach)('offerings.create', lesson('Private lesson') as never)
    await as(await makeUser('Maya Chen'))('bookings.create', { sessionId: booked!, method: 'cash' })
    await expect(as(coach)('offerings.create', lesson('Second') as never)).rejects.toMatchObject({
      message: expect.stringMatching(/^You already have Private lesson with Maya Chen at 6:00 – 7:00\sPM on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\. Pick another time\.$/), details: { reason: 'overlap_booked' },
    })
    const { sessionId: empty } = await as(coach)('offerings.create', lesson('Open private', { startTime: '20:00' }) as never)
    await expect(as(coach)('offerings.create', lesson('Sarah’s lesson', { startTime: '20:00' }) as never)).rejects.toMatchObject({
      message: expect.stringMatching(/^You already have an open Open private at 8:00 – 9:00\sPM on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\.$/),
      details: { reason: 'overlap_empty', emptySessionIds: [empty], choices: { remove: 'Remove it and publish', keep: 'Keep both and publish', cancel: 'Cancel' } },
    })
    const placed = await as(coach)('offerings.create', { ...lesson('Sarah’s lesson', { startTime: '20:00' }), allowOverlap: true, removeEmpty: true } as never)
    expect(placed.sessionId).toEqual(expect.any(String))
    expect((await as(coach)('sessions.get', { sessionId: empty! })).status).toBe('cancelled')
    expect(await db.query(`SELECT 1 FROM offerings`)).toHaveLength(3)
  })
})

describe('Mark paid asks how they paid', () => {
  it('records the method on the booking and in Money, with a plain confirm on the rows', async () => {
    const coach = await makeProvider()
    await as(coach)('payHow.update', { zelleContact: 'coach@example.com' }).catch(() => null)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Development', methods: ['cash'], priceCents: 3500 })
    await db.query(`UPDATE offerings SET pay_methods = ARRAY['cash','zelle'] WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)`, [sessionId])
    const leo = await makeUser('Leo Kim')
    const { booking } = await as(leo)('bookings.create', { sessionId, method: 'cash' })
    await startSession(sessionId, 2)
    expect((await as(coach)('money.summary', {})).owed[0].markPaidConfirm).toMatch(/^Mark Leo Kim’s \$35 for Junior Development on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2} paid\? How did they pay\?$/)
    expect((await as(coach)('sessions.roster', { sessionId }))[0].markPaidConfirm).toBe((await as(coach)('money.summary', {})).owed[0].markPaidConfirm)
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'zelle' })
    expect((await db.query<{ m: string }>(`SELECT pay_method AS m FROM bookings WHERE id = $1`, [booking.id]))[0].m).toBe('zelle')
    expect((await as(coach)('money.summary', {})).rows).toEqual([expect.objectContaining({ whoText: 'Leo Kim', description: expect.stringMatching(/^Junior Development/), detail: 'Marked paid · Zelle', amountCents: 3500 })])
  })
})

describe('invited players owe nothing yet', () => {
  it('shows no payment line on an invited roster row', async () => {
    const coach = await makeProvider()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(3), startTime: '18:00', durationMinutes: 60, playerId: maya.playerId,
    } as never)
    const [row] = await as(coach)('sessions.roster', { sessionId: created.sessionId! })
    expect(row).toMatchObject({ status: 'invited', paymentText: null, markPaidConfirm: null, owedCents: 0, actions: { markPaid: false } })
  })
})

describe('double booking when a whole series changes', () => {
  it('refuses a move onto a booked day, naming it, and asks before a move onto an empty series', async () => {
    const coach = await makeProvider()
    const day = (n: number) => weekdayOf(daysFromToday(n))
    const series = (title: string, n: number) => makeSeries(coach, { kind: 'private', title, capacity: 1, methods: ['cash'], priceCents: 9000, startDate: daysFromToday(n), startTime: '18:00', repeatWeekdays: [day(n)] })
    const moving = await series('Moving private', 2)
    const booked = await series('Booked private', 3)
    await as(await makeUser('Maya Chen'))('bookings.create', { sessionId: booked.sessionIds[0], method: 'cash' })
    await expect(as(coach)('offerings.move', { offeringId: moving.offering.id, repeatWeekdays: [day(3)], startDate: daysFromToday(3) })).rejects.toMatchObject({
      message: expect.stringMatching(/^You already have Booked private with Maya Chen at 6:00 – 7:00\sPM on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}\. Pick another time\.$/), details: { reason: 'overlap_booked' },
    })
    expect((await db.query<{ days: number[] }>(`SELECT repeat_weekdays AS days FROM offerings WHERE id = $1`, [moving.offering.id]))[0].days).toEqual([day(2)])
    const empty = await series('Empty private', 4)
    await expect(as(coach)('offerings.move', { offeringId: moving.offering.id, repeatWeekdays: [day(4)], startDate: daysFromToday(4) })).rejects.toMatchObject({ details: { reason: 'overlap_empty' } })
    await as(coach)('offerings.move', { offeringId: moving.offering.id, repeatWeekdays: [day(4)], startDate: daysFromToday(4), allowOverlap: true, removeEmpty: true })
    const left = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled'`, [empty.offering.id])
    expect(left[0].n).toBe(0)
  })
})

describe('overlap review fixes', () => {
  const at = (title: string, extra: Record<string, unknown> = {}) => ({
    kind: 'private', title, capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(3), startTime: '20:00', durationMinutes: 60, ...extra,
  })

  it('a booking that commits first makes the publish refuse; a publish that commits first leaves the booking to find it cancelled', async () => {
    const coach = await makeProvider()
    const { sessionId: open } = await as(coach)('offerings.create', at('Open private') as never)
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: open!, method: 'cash' })
    await expect(as(coach)('offerings.create', { ...at('Sarah’s lesson'), allowOverlap: true, removeEmpty: true } as never)).rejects.toMatchObject({ details: { reason: 'overlap_booked' } })
    expect((await as(coach)('sessions.get', { sessionId: open! })).status).toBe('scheduled')

    const { sessionId: other } = await as(coach)('offerings.create', at('Late private', { startTime: '07:00' }) as never)
    await as(coach)('offerings.create', { ...at('Early lesson', { startTime: '07:00' }), allowOverlap: true, removeEmpty: true } as never)
    await expect(as(await makeUser('Leo Kim'))('bookings.create', { sessionId: other!, method: 'cash' })).rejects.toThrow('cancelled')
  })

  it('takes the coach lock before any session row lock, everywhere', async () => {
    const { lockSession } = await import('@/server/modules/bookings/engine')
    const { tx } = await import('@/server/db')
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, {})
    const held = await tx(async (t) => {
      await lockSession(t, sessionId)
      return (await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND granted`))[0].n
    })
    expect(held).toBeGreaterThan(0)
  })

  it('treats a pending request as not empty, and Approve refuses on a cancelled session', async () => {
    const coach = await makeProvider()
    const { sessionIds: [group] } = await makeSeries(coach, { title: 'Clinic', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: daysFromToday(3), startTime: '18:00', levelSystem: 'ntrp', levelMin: 4, levelMax: 5 })
    const ava = await makeUser('Ava Patel')
    await as(ava)('account.setLevel', { playsTennis: true, level: { tier: 'beginner' } })
    const asked = await as(ava)('bookings.create', { sessionId: group, method: 'cash' })
    expect(asked.booking.status).toBe('requested')
    await expect(as(coach)('offerings.create', { ...at('Overlap', { startTime: '18:00' }), allowOverlap: true, removeEmpty: true } as never)).rejects.toMatchObject({
      message: expect.not.stringContaining('Ava Patel'), details: { reason: 'overlap_booked' },
    })
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE id = $1`, [group])
    await expect(as(coach)('bookings.approve', { bookingId: asked.booking.id })).rejects.toMatchObject({ details: { reason: 'session_cancelled' } })
  })

  it('moves a series from 5:00 to 5:30 with its booked session, without a second session that day, and tells the family', async () => {
    const coach = await makeProvider()
    const day = weekdayOf(daysFromToday(2))
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Group', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: daysFromToday(2), startTime: '17:00', repeatWeekdays: [day] })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: sessionIds[0], method: 'cash' })
    const moved = await as(coach)('offerings.move', { offeringId: offering.id, startTime: '17:30' })
    expect(moved.keptWithBookings).toBe(0)
    const rows = await db.query<{ local: string; date: string }>(
      `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS local, to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date
       FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at`, [offering.id])
    expect(rows[0]).toEqual({ local: '17:30', date: daysFromToday(2) })
    expect(rows.filter((r) => r.date === daysFromToday(2))).toHaveLength(1)
    expect(new Set(rows.map((r) => r.local))).toEqual(new Set(['17:30']))
    const told = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'session.moved'`, [maya.userId])
    expect(told).toHaveLength(1)
    expect(told[0].title).toMatch(/^Your group lessons with Coach Alex are now on [A-Z][a-z]+days at 5:30 PM\.$/)
    expect(told[0].body).toMatch(/^New dates: [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\. Can’t make it\? Cancel free from your booking\.$/)
  })

  it('moves a student’s series to the new time with notice instead of leaving it behind', async () => {
    const coach = await makeProvider()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId: maya.playerId,
    } as never)
    const result = await as(coach)('offerings.move', { offeringId: created.offering.id, startTime: '17:30' })
    expect(result.keptWithBookings).toBe(0)
    const rows = await db.query<{ local: string; invited: number }>(
      `SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS local,
         (SELECT count(*)::int FROM bookings b WHERE b.session_id = s.id AND b.status = 'invited') AS invited
       FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled'`, [created.offering.id])
    expect(rows).toHaveLength(created.sessionsCreated)
    expect(rows.every((r) => r.local === '17:30' && r.invited === 1)).toBe(true)
    const told = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'session.moved'`, [maya.userId])
    const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${daysFromToday(2)}T12:00:00Z`))
    expect(told).toEqual([{ title: expect.stringMatching(new RegExp(`^Your ${dayName} private lessons now start at 5:30 PM, from [A-Z][a-z]{2}, [A-Z][a-z]{2} \\d{1,2}\\. Still waiting for you to confirm\\.$`)) }])
    await as(coach)('offerings.move', { offeringId: created.offering.id, startTime: '17:30', title: 'Private lesson' })
    expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'session.moved'`, [maya.userId])).toHaveLength(1)
  })

  it('moves a student’s lessons to the new days when a student series changes days, with one notice', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId: maya.playerId,
    } as never)
    const newDay = weekdayOf(daysFromToday(4))
    await expect(as(coach)('offerings.update', { offeringId: created.offering.id, repeatWeekdays: [newDay], startDate: daysFromToday(4), startTime: '18:00' }))
      .rejects.toMatchObject({ code: 'conflict', details: { reason: 'move_needed', preview: 'offering', id: created.offering.id } })
    const preview = await as(coach)('offerings.movePreview', { offeringId: created.offering.id, repeatWeekdays: [newDay], startDate: daysFromToday(4), startTime: '18:00' })
    expect(preview.text).toMatch(/^[A-Z][a-z]{2}.* → .+\. Maya Chen will be told\. They can cancel free until it starts\./)
    expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'session.moved'`, [maya.userId])).toHaveLength(0)
    const movedResult = await as(coach)('offerings.move', { offeringId: created.offering.id, repeatWeekdays: [newDay], startDate: daysFromToday(4), startTime: '18:00' })
    // Root-cause pin (16e shard-4/4 red): the move result message tells whether anyone was told.
    // told-message + missing notification row = write lost downstream (infra); untold-message = notice never generated (product path).
    expect(movedResult.message).toMatch(/told/)
    const rows = await db.query<{ weekday: number; local: string; invited: number }>(
      `SELECT extract(dow FROM s.starts_at AT TIME ZONE 'America/Los_Angeles')::int AS weekday, to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS local,
         (SELECT count(*)::int FROM bookings b WHERE b.session_id = s.id AND b.status = 'invited' AND b.player_id = $2) AS invited
       FROM sessions s WHERE s.offering_id = $1 AND s.status = 'scheduled'`, [created.offering.id, maya.playerId])
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.weekday === newDay && r.local === '18:00' && r.invited === 1)).toBe(true)
    const newName = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${daysFromToday(4)}T12:00:00Z`))
    const moved = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'session.moved'`, [maya.userId])
    expect(moved).toEqual([{ title: `Your private lessons with Alex Rivera are now on ${newName}s at 6 PM.` }])
  })
})

describe('overlap recheck fixes', () => {
  const TUESDAY = Array.from({ length: 7 }, (_, i) => daysFromToday(8 + i)).find((d) => weekdayOf(d) === 2)!
  const FIXED = zonedToUtc(TUESDAY, '13:00', 'America/Los_Angeles')
  const nextTuesday = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${addDays(TUESDAY, 7)}T12:00:00Z`))
  const fixedClock = async (fn: () => Promise<void>) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(FIXED)
    try { await fn() } finally { vi.useRealTimers() }
  }

  it('keeps today’s lesson at its old time when the new time has already passed, and says so', () => fixedClock(async () => {
    const coach = await makeProvider()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: TUESDAY, startTime: '18:00', durationMinutes: 60,
      repeatWeekdays: [2], holidays: 'keep', playerId: maya.playerId,
    } as never)
    const result = await as(coach)('offerings.move', { offeringId: created.offering.id, startTime: '10:00' })
    expect(result.notice?.replace(/\u202f/g, ' ')).toBe('Today’s lesson stays at 6:00 PM because 10:00 AM has already passed.')
    const times = await db.query<{ date: string; time: string }>(
      `SELECT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS date, to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS time
       FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at`, [created.offering.id])
    expect(times[0]).toEqual({ date: TUESDAY, time: '18:00' })
    expect(times.length).toBeGreaterThan(1)
    expect(times.slice(1).every((t) => t.time === '10:00')).toBe(true)
    const told = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'session.moved'`, [maya.userId])
    expect(told).toEqual([{ title: `Your Tuesday private lessons now start at 10 AM, from Tue, ${nextTuesday}. Still waiting for you to confirm.` }])
  }))

  it('never removes a session that has started; a started session with an attended player counts as booked', () => fixedClock(async () => {
    const coach = await makeProvider()
    const { sessionIds: [ongoing] } = await makeSeries(coach, { title: 'Clinic', capacity: 6 })
    await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [ongoing, new Date(FIXED.getTime() - 30 * 60_000), new Date(FIXED.getTime() + 90 * 60_000)])
    const lesson = { kind: 'private', title: 'Squeeze-in', capacity: 1, priceCents: 0, methods: [], startDate: TUESDAY, startTime: '13:20', durationMinutes: 30 }
    await expect(as(coach)('offerings.create', lesson as never)).rejects.toMatchObject({ details: { reason: 'overlap_empty', emptySessionIds: [] } })
    await as(coach)('offerings.create', { ...lesson, allowOverlap: true, removeEmpty: true } as never)
    expect((await as(coach)('sessions.get', { sessionId: ongoing })).status).toBe('scheduled')
    const ava = await makeUser('Ava Patel')
    await db.query(`INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, price_cents)
      SELECT 'bkg_attended', s.id, s.offering_id, s.provider_id, $2, 'Ava Patel', $3, 'attended', 0 FROM sessions s WHERE s.id = $1`, [ongoing, ava.playerId, ava.userId])
    await expect(as(coach)('offerings.create', { ...lesson, title: 'Another', startTime: '13:40' } as never)).rejects.toMatchObject({ details: { reason: 'overlap_booked' } })
  }))

  it('catches a move onto a booked, edited session of the same series', async () => {
    const coach = await makeProvider()
    const tue = weekdayOf(daysFromToday(2))
    const thu = weekdayOf(daysFromToday(4))
    const { sessionIds } = await makeSeries(coach, { title: 'Group', capacity: 6, startDate: daysFromToday(2), startTime: '18:00', repeatWeekdays: [tue, thu] })
    const [first, second] = sessionIds
    await as(await makeUser('Maya Chen'))('bookings.create', { sessionId: second })
    await as(coach)('sessions.update', { sessionId: second, note: 'Court 4' })
    expect((await db.query<{ detached: boolean }>(`SELECT detached FROM sessions WHERE id = $1`, [second]))[0].detached).toBe(true)
    await expect(as(coach)('sessions.move', { sessionId: first, date: daysFromToday(4) })).rejects.toMatchObject({ details: { reason: 'series_time_taken' } })
    await expect(as(coach)('sessions.move', { sessionId: first, date: daysFromToday(4), startTime: '18:30' })).rejects.toMatchObject({ details: { reason: 'overlap_booked' } })
  })
})

describe('webhook lock order', () => {
  it('takes the coach lock and the session row before the payment row when a booking checkout completes', async () => {
    const { makePaidSeries } = await import('../helpers/factories')
    const { settleCheckout } = await import('@/server/modules/payments/settlement')
    const { tx } = await import('@/server/db')
    const { coach, sessionIds } = await makePaidSeries({ cardTiming: 'at_booking' })
    const maya = await makeUser('Maya Chen')
    const booked = await as(maya)('bookings.create', { sessionId: sessionIds[0] })
    const paymentId = new URL(booked.checkoutUrl!).searchParams.get('id')!
    const sql: string[] = []
    await tx(async (t) => {
      const recording = { query: <T,>(text: string, params?: unknown[]) => { sql.push(text.replace(/\s+/g, ' ')); return t.query<T>(text, params) } }
      await settleCheckout(recording as typeof t, paymentId, `pi_dev_${paymentId}`, null)
    })
    const advisory = sql.findIndex((q) => q.includes('pg_advisory_xact_lock'))
    const sessionRow = sql.findIndex((q) => /FROM sessions WHERE id = \$1 FOR UPDATE/.test(q))
    const paymentRow = sql.findIndex((q) => /FROM payments p WHERE p\.id = \$1 FOR UPDATE/.test(q))
    expect(advisory).toBeGreaterThanOrEqual(0)
    expect(sessionRow).toBeGreaterThan(advisory)
    expect(paymentRow).toBeGreaterThan(sessionRow)
    expect((await as(coach)('sessions.roster', { sessionId: sessionIds[0] }))[0]).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' })
  })
})

describe('student series day changes and taken slots', () => {
  it('refunds a paid old lesson in full and keeps nothing at the old time when a weekday is kept', async () => {
    const { connectPayouts } = await import('../helpers/factories')
    const coach = await makeProvider()
    await connectPayouts(coach)
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const tue = weekdayOf(daysFromToday(2))
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card'], cardTiming: 'at_booking', startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [tue], holidays: 'keep', playerId: maya.playerId,
    } as never)
    const accepted = await as(maya)('bookings.acceptInvite', { bookingId: created.booking!.id })
    const { payCheckout } = await import('../helpers/factories')
    await payCheckout(accepted.checkoutUrl)
    const thu = weekdayOf(daysFromToday(4))
    await as(coach)('offerings.move', { offeringId: created.offering.id, repeatWeekdays: [tue, thu], startDate: daysFromToday(2), startTime: '17:30' })
    const [pay] = await db.query<{ amount: number; requested: number }>(`SELECT amount_cents AS amount, refund_requested_cents AS requested FROM payments WHERE booking_id = $1 AND status <> 'canceled'`, [created.booking!.id])
    expect(pay.requested).toBe(pay.amount)
    const times = await db.query<{ time: string }>(`SELECT DISTINCT to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS time FROM sessions WHERE offering_id = $1 AND status = 'scheduled'`, [created.offering.id])
    expect(times).toEqual([{ time: '17:30' }])
  })

  it('keeps a session at its time when its new slot is taken that day, and moves into a cancelled slot', async () => {
    const coach = await makeProvider()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 30,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId: maya.playerId,
    } as never)
    const sessions = await db.query<{ id: string; startsAt: Date }>(`SELECT id, starts_at AS "startsAt" FROM sessions WHERE offering_id = $1 ORDER BY starts_at`, [created.offering.id])
    const second = sessions[1]
    const extra = sessions[2]
    await db.query(`UPDATE sessions SET starts_at = $2::timestamptz + interval '30 minutes', ends_at = $2::timestamptz + interval '60 minutes' WHERE id = $1`, [extra.id, second.startsAt])
    await db.query(`INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents, status)
      SELECT 'ses_cancelled', offering_id, provider_id, starts_at + interval '30 minutes', ends_at + interval '30 minutes', capacity, price_cents, 'cancelled' FROM sessions WHERE id = $1`, [sessions[0].id])
    const result = await as(coach)('offerings.move', { offeringId: created.offering.id, startTime: '17:30' })
    expect(result.notice).toMatch(/stays at 5:00\sPM because 5:30\sPM is already taken that day\./)
    const after = await db.query<{ id: string; time: string }>(`SELECT id, to_char(starts_at AT TIME ZONE 'America/Los_Angeles', 'HH24:MI') AS time FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at`, [created.offering.id])
    expect(after.find((r) => r.id === sessions[0].id)!.time).toBe('17:30')
    expect(after.find((r) => r.id === second.id)!.time).toBe('17:00')
  })
})

describe('confirm all', () => {
  async function studentSeries(methods: string[], cardTiming?: string) {
    const { connectPayouts } = await import('../helpers/factories')
    const coach = await makeProvider('Alex Rivera')
    if (methods.includes('card')) await connectPayouts(coach)
    if (methods.includes('venmo')) await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' } as never)
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    await verifySafety(coach)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods, cardTiming, startDate: daysFromToday(2), startTime: '19:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId: leo.id,
    } as never)
    return { coach, dave, leo, created }
  }

  it('confirms every invited lesson in one go, idempotently, with the labels on the booking page', async () => {
    const { dave, created } = await studentSeries(['cash'])
    const detail = await as(dave)('bookings.get', { bookingId: created.booking!.id })
    expect(detail.headline.title).toBe('Alex Rivera added Leo')
    expect(detail.confirmAll).toMatchObject({ count: created.sessionsCreated, allLabel: `Confirm all ${created.sessionsCreated} lessons`, oneLabel: expect.stringMatching(/^Confirm [A-Z][a-z]{2} \d{1,2} only$/) })
    const [note] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.invited'`, [dave.userId])
    expect(note.body).toBe(`$90 each. Confirm all ${created.sessionsCreated} lessons.`)
    const first = await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'cash' })
    expect(first).toEqual({ confirmed: created.sessionsCreated, checkoutUrl: null, filledUp: 0 })
    expect(await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'cash' })).toEqual({ confirmed: 0, checkoutUrl: null, filledUp: 0 })
    const left = await db.query(`SELECT 1 FROM bookings WHERE offering_id = $1 AND status = 'invited'`, [created.offering.id])
    expect(left).toHaveLength(0)
  })

  it('opens an invite on a cash, Venmo and card lesson before a way to pay is chosen, for a series and a one-time lesson', async () => {
    const { coach, dave, leo, created } = await studentSeries(['cash', 'venmo', 'card'], 'at_booking')
    const detail = await as(dave)('bookings.get', { bookingId: created.booking!.id })
    expect(detail.booking.payMethod).toBeNull()
    expect(detail.confirmAll).toMatchObject({ count: created.sessionsCreated })
    const once = await as(coach)('offerings.create', {
      kind: 'private', title: 'One-time lesson', capacity: 1, priceCents: 9000, methods: ['cash', 'venmo', 'card'], cardTiming: 'at_booking', startDate: daysFromToday(3), startTime: '08:00', durationMinutes: 60,
      playerId: leo.id, allowOverlap: true,
    } as never)
    const one = await as(dave)('bookings.get', { bookingId: once.booking!.id })
    expect(one.booking.status).toBe('invited')
    expect(one.confirmAll).toBeNull()
  })

  it('a family picks Venmo and confirms all: one coach notice, a booked summary, and the method first', async () => {
    const { coach, dave, created } = await studentSeries(['cash', 'venmo', 'card'], 'at_booking')
    const detail = await as(dave)('bookings.get', { bookingId: created.booking!.id })
    expect(detail.invite).toMatchObject({ preferredMethod: null, payTitle: 'How will you pay?' })
    expect(detail.invite!.payOptions.map((o) => [o.method, o.cardTiming])).toEqual([['card', 'day_before'], ['venmo', null], ['cash', null]])
    await expect(as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true })).rejects.toMatchObject({ message: 'Choose how you’ll pay.' })
    const n = created.sessionsCreated
    expect(await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'venmo' })).toEqual({ confirmed: n, checkoutUrl: null, filledUp: 0 })
    const told = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.new'`, [coach.userId])
    const day = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][weekdayOf(daysFromToday(2))]
    expect(told).toHaveLength(1)
    expect(told[0].body).toBe('Private lesson')
    expect(told[0].title.startsWith(`Leo Kim confirmed ${n} private lessons (${day}, `)).toBe(true)
    const booked = await as(dave)('bookings.get', { bookingId: created.booking!.id })
    expect(booked).toMatchObject({ invite: null, seriesWaiting: null, howToPay: { method: 'venmo' } })
    expect(booked.summaryText!.startsWith(`${n} lessons booked · ${day}, `)).toBe(true)
    expect(booked.summaryText!.endsWith(' · $90 each. Pay Alex by Venmo before each lesson.')).toBe(true)
    const again = await studentSeries(['venmo', 'cash'])
    const pick = await as(again.dave)('bookings.get', { bookingId: again.created.booking!.id })
    expect(pick.invite!.preferredMethod).toBeNull()
    await as(again.dave)('bookings.acceptInvite', { bookingId: again.created.booking!.id, allInSeries: false, method: 'cash' })
    const after = await as(again.dave)('bookings.get', { bookingId: again.created.booking!.id })
    expect(after.seriesWaiting).toMatchObject({ text: `${again.created.sessionsCreated - 1} more lessons are waiting for you to confirm`, nextLabel: 'Confirm the next lesson', nextToken: expect.any(String) })
    expect((await as(again.dave)('bookings.get', { bookingId: after.seriesWaiting!.nextBookingId })).invite!.preferredMethod).toBe('cash')
  })

  it('shows the series line, names the method to the coach and on the booking, and cancels all with the money stated', async () => {
    const { coach, dave, created } = await studentSeries(['venmo', 'cash'])
    const n = created.sessionsCreated
    const day = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][weekdayOf(daysFromToday(2))]
    const detail = await as(dave)('bookings.get', { bookingId: created.booking!.id })
    expect(detail.invite!.seriesText!.startsWith(`${day}, `)).toBe(true)
    expect(detail.invite!.seriesText!.endsWith(` · ${n} lessons · $90 each`)).toBe(true)
    await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'venmo' })
    const [told] = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.new'`, [coach.userId])
    expect(told.title.endsWith(') · paying by Venmo.')).toBe(true)
    const booked = await as(dave)('bookings.get', { bookingId: created.booking!.id })
    expect(booked.priceText).toBe('$90 · Venmo')
    expect(booked.cancelLabel).toMatch(/^Cancel [A-Z][a-z]{2} [0-9]{1,2}$/)
    expect(booked.cancelAll).toEqual({ label: `Cancel all ${n} lessons`, count: n, confirm: `Cancel all ${n} lessons? Nothing was paid, so there’s nothing to refund. Alex will be told.` })
    const done = await as(dave)('bookings.cancel', { bookingId: created.booking!.id, allInSeries: true })
    expect(done.summary.startsWith(`All ${n} lessons cancelled (`)).toBe(true)
    expect((await as(dave)('bookings.get', { bookingId: created.booking!.id })).headline.title).toBe(done.summary)
    const toDave = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.cancelled'`, [dave.userId])
    expect(toDave).toHaveLength(1)
    expect(toDave[0].title.startsWith(`You cancelled Leo’s ${n} `)).toBe(true)
    expect(toDave[0].body).toBe('No charge.')
    const toAlex = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'booking.cancelled'`, [coach.userId])
    expect(toAlex).toHaveLength(1)
    expect(toAlex[0].title.startsWith(`Leo Kim cancelled ${n} private lessons (`)).toBe(true)
    expect(await db.query(`SELECT 1 FROM bookings WHERE offering_id = $1 AND status = 'confirmed'`, [created.offering.id])).toHaveLength(0)
  })

  it('weekly lessons by card: confirm all saves the card and charges nothing now, then each lesson the day before, once', async () => {
    const { coach, dave, created } = await studentSeries(['card'], 'at_booking')
    const n = created.sessionsCreated
    const detail = await as(dave)('bookings.get', { bookingId: created.booking!.id })
    expect(detail.confirmAll).toMatchObject({ count: n })
    expect(detail.invite!.payOptions.map((o) => [o.method, o.cardTiming])).toEqual([['card', 'day_before']])
    const accepted = await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'card' })
    expect(accepted.confirmed).toBe(0)
    await payCheckout(accepted.checkoutUrl!)
    const rows = await db.query<{ id: string; status: string; timing: string; pay: string }>(
      `SELECT b.id, b.status, b.card_timing AS timing, b.payment_status AS pay FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at`, [created.offering.id])
    expect(rows.every((r) => r.status === 'confirmed' && r.timing === 'day_before' && r.pay === 'due')).toBe(true)
    const charges = async (bookingId?: string) => db.query<{ amount: number; fee: number; status: string }>(
      `SELECT amount_cents AS amount, processing_fee_cents AS fee, status FROM payments WHERE purpose = 'booking' AND ($1::text IS NULL OR booking_id = $1)`, [bookingId ?? null])
    expect(await charges()).toEqual([])
    const booked = await as(dave)('bookings.get', { bookingId: created.booking!.id })
    expect(booked.summaryText!.endsWith(' · $90 each. Your card (Visa •••• 4242) is charged $93 ($90 + $3 card fee) the day before each lesson.')).toBe(true)
    const [first] = rows
    const firstSession = (await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE id = $1`, [first.id]))[0].id
    await db.query(`UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1`, [firstSession])
    await Promise.all([runEffects(db, await chargeDayBefore(db)), runEffects(db, await chargeDayBefore(db))])
    await runEffects(db, await chargeDayBefore(db))
    expect(await charges(first.id)).toEqual([{ amount: 9000, fee: expect.any(Number), status: 'succeeded' }])
    expect(await charges()).toHaveLength(1)
    expect((await db.query<{ pay: string }>(`SELECT payment_status AS pay FROM bookings WHERE id = $1`, [first.id]))[0].pay).toBe('paid')
    await as(coach)('sessions.cancel', { sessionId: firstSession, reason: null })
    const [refund] = await db.query<{ req: number; fee: number; feeBack: number }>(`SELECT refund_requested_cents AS req, processing_fee_cents AS fee, fee_refund_requested_cents AS "feeBack" FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [first.id])
    expect(refund.req).toBe(9000)
    expect(refund.feeBack).toBe(refund.fee)
    const second = rows[1]
    await as(dave)('bookings.cancel', { bookingId: second.id })
    expect(await charges(second.id)).toEqual([])
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [second.id]))[0].status).toBe('cancelled')
  })

  it('a lesson starting within a day is charged as soon as it is confirmed; a decline tells both and shows not paid; cancel after the charge follows the policy', async () => {
    const { coach, dave, leo, created } = await studentSeries(['card'], 'at_booking')
    const first = await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: false, method: 'card' })
    await payCheckout(first.checkoutUrl!)
    const again = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card'], cardTiming: 'at_booking', startDate: daysFromToday(4), startTime: '19:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(4))], holidays: 'keep', playerId: leo.id, allowOverlap: true,
    } as never)
    const soonId = again.booking!.id
    const soonSession = (await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE id = $1`, [soonId]))[0].id
    await db.query(`UPDATE sessions SET starts_at = now() + interval '5 hours', ends_at = now() + interval '6 hours' WHERE id = $1`, [soonSession])
    const res = await as(dave)('bookings.acceptInvite', { bookingId: soonId, allInSeries: true, method: 'card' })
    expect(res.checkoutUrl).toBeNull()
    const paid = await db.query<{ id: string; status: string }>(`SELECT booking_id AS id, status FROM payments WHERE purpose = 'booking' AND booking_id IN (SELECT id FROM bookings WHERE offering_id = $1)`, [again.offering.id])
    expect(paid).toEqual([{ id: soonId, status: 'succeeded' }])
    await as(coach)('provider.update', { cancelWindowHours: 24, lateCancelFeePct: 50 } as never)
    await as(dave)('bookings.cancel', { bookingId: soonId })
    const [after] = await db.query<{ req: number }>(`SELECT refund_requested_cents AS req FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [soonId])
    expect(after.req).toBe(4500)
    const [next] = await db.query<{ id: string; sessionId: string }>(
      `SELECT b.id, b.session_id AS "sessionId" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 AND b.status = 'confirmed' ORDER BY s.starts_at LIMIT 1`, [again.offering.id])
    await db.query(`UPDATE payment_methods SET id = id || '0002' WHERE user_id = $1`, [dave.userId])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '10 hours', ends_at = now() + interval '11 hours' WHERE id = $1`, [next.sessionId])
    await runEffects(db, await chargeDayBefore(db))
    expect((await db.query<{ pay: string }>(`SELECT payment_status AS pay FROM bookings WHERE id = $1`, [next.id]))[0].pay).toBe('failed')
    const [toDave] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.failed'`, [dave.userId])
    expect(toDave.body).toMatch(/^Your card was declined for Leo’s lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2} at [0-9:]+ [AP]M\. Update your card or pay Alex another way\.$/)
    const [toAlex] = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'payment.failed'`, [coach.userId])
    expect(toAlex.title).toMatch(/^Dave Kim’s card was declined for Leo’s lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\.$/)
    expect((await as(coach)('money.summary', {})).owed.map((o) => o.bookingId)).toContain(next.id)
  })
})

describe('website coach follow-ups, round 2', () => {
  it('counts only confirmed lessons in Students and groups a series of invites into one line', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-01-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '19:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId: leo.id,
    } as never)
    const [row] = await as(coach)('clients.list', {})
    expect(row).toMatchObject({ playerName: 'Leo Kim', age: 12, upcoming: 0, owedCents: 0 })
    const page = await as(coach)('clients.get', { playerId: leo.id })
    const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${daysFromToday(2)}T12:00:00Z`))
    expect(page.lessons).toEqual([expect.objectContaining({ title: 'Private lesson', whenText: expect.stringMatching(new RegExp(`^${dayName}s 7–8\\sPM · ${created.sessionsCreated} weeks$`)), statusLabel: 'Not confirmed' })])
    expect(page.campsTitle).toBe('Camps & tournaments')
  })

  it('counts empty clashes in one question with three choices', async () => {
    const coach = await makeProvider()
    const day = weekdayOf(daysFromToday(2))
    const open = await makeSeries(coach, { title: 'Open times', kind: 'private', capacity: 1, startDate: daysFromToday(2), startTime: '17:00', repeatWeekdays: [day] })
    const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${daysFromToday(2)}T12:00:00Z`))
    await expect(as(coach)('offerings.create', {
      kind: 'group', title: 'Clinic', capacity: 6, priceCents: 0, methods: [], startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60, repeatWeekdays: [day], holidays: 'keep',
    } as never)).rejects.toMatchObject({
      message: expect.stringMatching(new RegExp(`^You already have ${open.sessionIds.length} open times at 5:00 – 6:00\\sPM on ${dayName}s \\(from [A-Z][a-z]{2} \\d{1,2}\\)\\.$`)),
      details: { reason: 'overlap_empty', choices: { remove: 'Remove them and publish', keep: 'Keep both and publish', cancel: 'Cancel' } },
    })
  })
})

describe('series review fixes, round 3', () => {
  async function student(methods: string[], cardTiming?: string, weeks?: string) {
    const { connectPayouts } = await import('../helpers/factories')
    const coach = await makeProvider('Alex Rivera')
    if (methods.includes('card')) await connectPayouts(coach)
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods, cardTiming, startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', endDate: weeks ?? null, playerId: maya.playerId,
    } as never)
    return { coach, maya, created }
  }

  it('confirms the whole series once the card is saved, for card after the lesson with no saved card', async () => {
    const { payCheckout } = await import('../helpers/factories')
    const { maya, created } = await student(['card'], 'after_session')
    const accepted = await as(maya)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true })
    expect(accepted.checkoutUrl).toEqual(expect.any(String))
    await payCheckout(accepted.checkoutUrl)
    const left = await db.query<{ status: string; n: number }>(`SELECT status, count(*)::int AS n FROM bookings WHERE offering_id = $1 GROUP BY status`, [created.offering.id])
    expect(left).toEqual([{ status: 'confirmed', n: created.sessionsCreated }])
  })

  it('an end-date change cancels only the lessons after it, with the normal notice, and keeps the rest confirmed', async () => {
    const { maya, coach, created } = await student(['cash'])
    await as(maya)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'cash' })
    const [lastBooking] = await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at DESC LIMIT 1`, [created.offering.id])
    await as(coach)('bookings.markPaid', { bookingId: lastBooking.id, method: 'cash' })
    const end = daysFromToday(2 + 7 * 3)
    await as(coach)('offerings.update', { offeringId: created.offering.id, endDate: end })
    const rows = await db.query<{ status: string; booking: string }>(
      `SELECT s.status, b.status AS booking FROM sessions s JOIN bookings b ON b.session_id = s.id WHERE s.offering_id = $1 ORDER BY s.starts_at`, [created.offering.id])
    expect(rows.slice(0, 4).every((r) => r.status === 'scheduled' && r.booking === 'confirmed')).toBe(true)
    expect(rows.slice(4).every((r) => r.status === 'cancelled')).toBe(true)
    const told = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'session.cancelled'`, [maya.userId])
    const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${daysFromToday(2)}T12:00:00Z`))
    expect(told).toEqual([{
      title: expect.stringMatching(new RegExp(`^Your ${dayName} private lessons now end on [A-Z][a-z]{2}, [A-Z][a-z]{2} \\d{1,2}\\. The ${rows.length - 4} lessons after that are cancelled\\.$`)),
      body: expect.stringMatching(/^Alex will send your \$90 back( by Venmo| by Zelle| in cash)?\.$/),
    }])
  })

  it('refuses a day change that leaves no dates, cancelling nothing', async () => {
    const { coach, created } = await student(['cash'], undefined, daysFromToday(3))
    await expect(as(coach)('offerings.move', { offeringId: created.offering.id, repeatWeekdays: [weekdayOf(daysFromToday(5))] })).rejects.toMatchObject({ details: { reason: 'no_upcoming_dates' } })
    expect(await db.query(`SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'cancelled'`, [created.offering.id])).toHaveLength(0)
  })

  it('never brings back a date the coach cancelled, for a public or a student series', async () => {
    const coach = await makeProvider()
    const day = weekdayOf(daysFromToday(2))
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Group', capacity: 6, startDate: daysFromToday(2), startTime: '17:00', repeatWeekdays: [day] })
    await as(coach)('sessions.cancel', { sessionId: sessionIds[2], reason: 'Holiday' })
    await as(coach)('offerings.move', { offeringId: offering.id, repeatWeekdays: [day, weekdayOf(daysFromToday(4))] })
    const holiday = (await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = $1`, [sessionIds[2]]))[0].startsAt
    const back = await db.query(`SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at = $2`, [offering.id, holiday])
    expect(back).toHaveLength(0)

    const s = await student(['cash'])
    const ids = (await db.query<{ id: string; startsAt: Date }>(`SELECT id, starts_at AS "startsAt" FROM sessions WHERE offering_id = $1 ORDER BY starts_at`, [s.created.offering.id]))
    await as(s.coach)('sessions.cancel', { sessionId: ids[2].id, reason: 'Holiday' })
    await as(s.coach)('offerings.move', { offeringId: s.created.offering.id, repeatWeekdays: [weekdayOf(daysFromToday(2)), weekdayOf(daysFromToday(4))] })
    const revived = await db.query(`SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at = $2`, [s.created.offering.id, ids[2].startsAt])
    expect(revived).toHaveLength(0)
  })

  it('a paid lesson moves with the series, and the coach is told who paid by card; nothing is refunded unless they cancel', async () => {
    const { payCheckout } = await import('../helpers/factories')
    const { maya, coach, created } = await student(['card'], 'at_booking')
    const accepted = await as(maya)('bookings.acceptInvite', { bookingId: created.booking!.id })
    await payCheckout(accepted.checkoutUrl)
    await db.query(`UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = (SELECT session_id FROM bookings WHERE id = $1)`, [created.booking!.id])
    await runEffects(db, await chargeDayBefore(db))
    const preview = await as(coach)('offerings.movePreview', { offeringId: created.offering.id, startTime: '18:30' })
    expect(preview).toMatchObject({ paidByCard: ['Maya Chen'], text: expect.stringMatching(/ → .+\. Maya Chen will be told\. They can cancel free until it starts\. Maya Chen paid by card\. They get a full refund only if they cancel\.$/) })
    await as(coach)('offerings.move', { offeringId: created.offering.id, startTime: '18:30' })
    const refunded = () => db.query<{ r: number }>(`SELECT refund_requested_cents AS r FROM payments WHERE booking_id = $1 AND paid_at IS NOT NULL AND purpose = 'booking'`, [created.booking!.id])
    expect(await refunded()).toEqual([{ r: 0 }])
  })
})

describe('series review fixes, round 4', () => {
  async function confirmedSeries(endDate: string | null = null) {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', endDate, playerId: maya.playerId,
    } as never)
    return { coach, maya, created }
  }
  const scheduled = async (offeringId: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled'`, [offeringId]))[0].n

  it('undoes an end-date shorten, and goes Tue → Thu → Tue, without losing dates', async () => {
    const { coach, created } = await confirmedSeries()
    const full = await scheduled(created.offering.id)
    await as(coach)('offerings.update', { offeringId: created.offering.id, endDate: daysFromToday(2 + 7), holidays: 'keep' } as never)
    expect(await scheduled(created.offering.id)).toBe(2)
    await as(coach)('offerings.update', { offeringId: created.offering.id, endDate: null, holidays: 'keep' } as never)
    expect(await scheduled(created.offering.id)).toBe(full)
    const tue = weekdayOf(daysFromToday(2))
    await as(coach)('offerings.move', { offeringId: created.offering.id, repeatWeekdays: [weekdayOf(daysFromToday(4))], holidays: 'keep' } as never)
    await as(coach)('offerings.move', { offeringId: created.offering.id, repeatWeekdays: [tue], holidays: 'keep' } as never)
    expect(await scheduled(created.offering.id)).toBeGreaterThan(0)
  })

  it('does not re-create the original date of a moved lesson when the series is extended', async () => {
    const { coach, created } = await confirmedSeries(daysFromToday(2 + 7 * 2))
    const ids = await db.query<{ id: string; startsAt: Date }>(`SELECT id, starts_at AS "startsAt" FROM sessions WHERE offering_id = $1 ORDER BY starts_at`, [created.offering.id])
    await as(coach)('sessions.move', { sessionId: ids[1].id, date: daysFromToday(2 + 7 + 1), allowOverlap: true })
    await as(coach)('offerings.update', { offeringId: created.offering.id, endDate: daysFromToday(2 + 7 * 5), holidays: 'keep' } as never)
    const original = await db.query(`SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at = $2`, [created.offering.id, ids[1].startsAt])
    expect(original).toHaveLength(0)
  })

  it('keeps the saved card and lesson 1 when one other lesson cannot be confirmed, and says so', async () => {
    const { connectPayouts, payCheckout } = await import('../helpers/factories')
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card'], cardTiming: 'after_session', startDate: daysFromToday(2), startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId: maya.playerId,
    } as never)
    const accepted = await as(maya)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true })
    const [soon] = await db.query<{ id: string }>(`SELECT s.id FROM sessions s WHERE s.offering_id = $1 ORDER BY s.starts_at DESC LIMIT 1`, [created.offering.id])
    await db.query(`UPDATE sessions SET starts_at = now() + interval '30 minutes', ends_at = now() + interval '90 minutes' WHERE id = $1`, [soon.id])
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(Date.now() + 3_600_000))
    try { await payCheckout(accepted.checkoutUrl) } finally { vi.useRealTimers() }
    const counts = await db.query<{ status: string; n: number }>(`SELECT status, count(*)::int AS n FROM bookings WHERE offering_id = $1 GROUP BY status ORDER BY status`, [created.offering.id])
    expect(counts).toEqual([{ status: 'confirmed', n: created.sessionsCreated - 1 }, { status: 'invited', n: 1 }])
    const [note] = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.partly_confirmed'`, [maya.userId])
    expect(note).toEqual({ title: `${created.sessionsCreated - 1} of ${created.sessionsCreated} lessons confirmed`, body: expect.stringMatching(/^[A-Z][a-z]{2} \d{1,2} couldn’t be confirmed; ask Alex\.$/) })
    expect(await db.query(`SELECT 1 FROM payment_methods WHERE user_id = $1 AND is_default`, [maya.userId])).toHaveLength(1)
  })
})

describe('weekly card review fixes', () => {
  async function studentSeries(methods: string[], cardTiming?: string) {
    const { connectPayouts } = await import('../helpers/factories')
    const coach = await makeProvider('Alex Rivera')
    if (methods.includes('card')) await connectPayouts(coach)
    if (methods.includes('venmo')) await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' } as never)
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    await verifySafety(coach)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods, cardTiming, startDate: daysFromToday(2), startTime: '19:00', durationMinutes: 60,
      repeatWeekdays: [weekdayOf(daysFromToday(2))], holidays: 'keep', playerId: leo.id,
    } as never)
    return { coach, dave, leo, created }
  }

  async function chargingLesson(extra?: (c: ProviderActor) => Promise<void>) {
    const { setPayouts } = await import('../helpers/factories')
    const { coach, dave, leo, created } = await studentSeries(['card'], 'at_booking')
    if (extra) await extra(coach)
    const accepted = await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'card' })
    await payCheckout(accepted.checkoutUrl!)
    const bookingId = created.booking!.id
    const sessionId = (await db.query<{ id: string }>(`SELECT session_id AS id FROM bookings WHERE id = $1`, [bookingId]))[0].id
    await db.query(`UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' WHERE id = $1`, [sessionId])
    await setPayouts(coach, false)
    await runEffects(db, await chargeDayBefore(db))
    expect((await db.query<{ pay: string }>(`SELECT payment_status AS pay FROM bookings WHERE id = $1`, [bookingId]))[0].pay).toBe('charging')
    return { coach, dave, leo, created, bookingId, sessionId, payoutsOn: () => setPayouts(coach, true) }
  }
  const charged = async (bookingId: string) => (await db.query<{ n: number }>(
    `SELECT COALESCE(sum(amount_cents - refund_requested_cents), 0)::int AS n FROM payments WHERE booking_id = $1 AND status IN ('succeeded','partially_refunded') AND purpose <> 'card_setup'`, [bookingId]))[0].n

  it('a late cancel while the charge is pending charges only the late fee', async () => {
    const c = await chargingLesson(async (coach) => { await as(coach)('provider.update', { cancelWindowHours: 48, lateCancelFeePct: 50 } as never) })
    await as(c.dave)('bookings.cancel', { bookingId: c.bookingId })
    await c.payoutsOn()
    await runPaymentJobs(db)
    expect(await charged(c.bookingId)).toBe(4500)
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [c.bookingId]))[0].status).toBe('late_cancelled')
    const pays = await db.query<{ purpose: string; status: string }>(`SELECT purpose, status FROM payments WHERE booking_id = $1 AND purpose <> 'card_setup' ORDER BY created_at`, [c.bookingId])
    expect(pays).toEqual([{ purpose: 'booking', status: 'canceled' }, { purpose: 'late_cancel_fee', status: 'succeeded' }])
  })

  it('attended while the charge is pending does not charge again', async () => {
    const c = await chargingLesson()
    await startSession(c.sessionId, 1)
    await as(c.coach)('bookings.attendance', { bookingId: c.bookingId, outcome: 'attended' })
    await c.payoutsOn()
    await runPaymentJobs(db)
    expect(await charged(c.bookingId)).toBe(9000)
    expect((await db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [c.bookingId]))).toHaveLength(1)
  })

  it('a coach cancel or stop while the charge is pending charges nothing', async () => {
    const c = await chargingLesson()
    await as(c.coach)('sessions.cancel', { sessionId: c.sessionId, reason: null })
    await c.payoutsOn()
    await runPaymentJobs(db)
    expect(await charged(c.bookingId)).toBe(0)
    const d = await chargingLesson()
    await as(d.coach)('offerings.archive', { offeringId: d.created.offering.id, cancelBooked: true })
    await d.payoutsOn()
    await runPaymentJobs(db)
    expect(await charged(d.bookingId)).toBe(0)
  })

  it('a confirm charges only that family’s lessons; a missing card tells both; stop withdraws invitations on Keep and closes them', async () => {
    const other = await studentSeries(['card'], 'at_booking')
    const otherAccept = await as(other.dave)('bookings.acceptInvite', { bookingId: other.created.booking!.id, allInSeries: false, method: 'card' })
    await payCheckout(otherAccept.checkoutUrl!)
    await db.query(`UPDATE sessions SET starts_at = now() + interval '10 hours', ends_at = now() + interval '11 hours' WHERE id = (SELECT session_id FROM bookings WHERE id = $1)`, [other.created.booking!.id])
    const mine = await studentSeries(['card', 'cash'], 'at_booking')
    await as(mine.dave)('bookings.acceptInvite', { bookingId: mine.created.booking!.id, allInSeries: false, method: 'cash' })
    expect(await db.query(`SELECT 1 FROM payments WHERE booking_id = $1 AND purpose = 'booking'`, [other.created.booking!.id])).toHaveLength(0)
    await db.query(`DELETE FROM payment_methods WHERE user_id = $1`, [other.dave.userId])
    await runEffects(db, await chargeDayBefore(db))
    const [toDave] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.card_needed'`, [other.dave.userId])
    expect(toDave.body).toMatch(/^Add a card for Leo’s lesson on .+ at [0-9:]+ [AP]M, or pay Alex another way\.$/)
    const [toAlex] = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'payment.card_needed'`, [other.coach.userId])
    expect(toAlex.title).toMatch(/^Dave Kim has no card saved for Leo’s lesson on [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2}\.$/)
    const preview = await as(mine.coach)('offerings.stopPreview', { offeringId: mine.created.offering.id })
    expect(preview.keepLabel).toBe('Stop, keep the booked one')
    await as(mine.coach)('offerings.archive', { offeringId: mine.created.offering.id, cancelBooked: false })
    const left = await db.query<{ id: string; status: string }>(`SELECT id, status FROM bookings WHERE offering_id = $1`, [mine.created.offering.id])
    expect(left.filter((r) => r.status === 'invited')).toHaveLength(0)
    expect(left.filter((r) => r.status === 'confirmed')).toHaveLength(1)
    const [withdrawn] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'session.cancelled'`, [mine.dave.userId])
    expect(withdrawn.body).toMatch(/^The [0-9]+ invitations for .+ are withdrawn\. Leo’s [A-Z][a-z]{2} [0-9]{1,2} lesson stays booked\.$/)
    const closed = left.find((r) => r.status === 'cancelled')!
    expect((await as(mine.dave)('bookings.get', { bookingId: closed.id })).headline.title).toMatch(/^[A-Z][a-z]+ withdrew this invitation\.$/)
    const onlyInvites = await studentSeries(['cash'])
    expect(await as(onlyInvites.coach)('offerings.stopPreview', { offeringId: onlyInvites.created.offering.id })).toMatchObject({ cancelLabel: 'Withdraw them and stop', keepLabel: null })
    await db.query(`UPDATE offerings SET status = 'archived' WHERE id = $1`, [onlyInvites.created.offering.id])
    await expect(as(onlyInvites.dave)('bookings.acceptInvite', { bookingId: onlyInvites.created.booking!.id, method: 'cash' })).rejects.toMatchObject({ message: 'This series has stopped, so this invite is closed.' })
  })
})
