import { readFileSync } from 'fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const day = (n: number) => addDays(todayIn('America/Los_Angeles'), n)
const ids = (r: { sessions: { title: string }[] }) => r.sessions.map((s) => s.title)

async function camp(coach: Awaited<ReturnType<typeof makeProvider>>, title = 'Winter Camp', audience: 'adults' | 'juniors' | 'all' = 'adults') {
  const detail = await as(coach)('events.create', {
    title, audience, methods: [], capacity: 10, schedule: { startDate: day(10), endDate: day(12), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 0 }], waiverBody: null,
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  return detail.event.id as string
}

describe('find.search sessions: the typed card contract', () => {
  it('an empty what returns real private, hitting, group and camp cards with exact typed facts, soonest first', async () => {
    const alex = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
    await verifySafety(alex)
    await makeSeries(alex, { kind: 'private', title: 'Private slot', capacity: 1, priceCents: 7000, methods: ['cash'], startDate: day(3), repeatWeekdays: null, startTime: '15:00' })
    await makeSeries(alex, { kind: 'hitting', title: 'Hit slot', capacity: 1, priceCents: 6000, methods: ['cash'], startDate: day(4), repeatWeekdays: null, startTime: '07:00' })
    await makeSeries(alex, { kind: 'group', title: 'Weekly group', capacity: 6, priceCents: 4000, methods: ['cash'], repeatWeekdays: [weekdayOf(day(5))], endDate: day(30), startTime: '18:00' })
    await makeSeries(alex, { kind: 'group', title: 'One-off clinic', capacity: 8, priceCents: 3000, methods: ['cash'], startDate: day(6), repeatWeekdays: null, startTime: '10:00' })
    const eventId = await camp(alex)
    const maya = await makeUser('Maya Chen')
    const result = await as(maya)('find.search', {})
    const card = (title: string) => result.sessions.find((s) => s.title === title)!
    const priv = card('Private slot')
    expect(priv).toMatchObject({
      kind: 'session', lessonKind: 'private', typeText: 'Private lesson · 1 player', providerSlug: 'alex-rivera', providerPhotoUrl: null, timezone: 'America/Los_Angeles',
      capacity: 1, spotsLeft: 1, availability: 'open', weekly: false, recurrence: null, dayCount: null, amountCents: 7000, amountIsFrom: false, priceText: '$70',
      target: { kind: 'session', id: priv.sessionId }, link: `/s/${priv.sessionId}`,
    })
    expect(new Date(priv.endsAt!).getTime() - new Date(priv.startsAt!).getTime()).toBe(3_600_000)
    expect(priv.rangeText).toMatch(/3.*4.*PM/)
    expect(card('Hit slot')).toMatchObject({ lessonKind: 'hitting', typeText: 'Paid hitting · 1 player', capacity: 1, amountCents: 6000 })
    expect(card('Weekly group')).toMatchObject({ lessonKind: 'group', typeText: 'Group lesson · weekly · up to 6 players', weekly: true, recurrence: expect.any(String), capacity: 6 })
    expect(card('One-off clinic')).toMatchObject({ lessonKind: 'group', typeText: 'Group lesson · up to 8 players', weekly: false, recurrence: null })
    expect(card('Winter Camp')).toMatchObject({
      kind: 'camp', lessonKind: null, typeText: 'Camp · 3 days', dayCount: 3, capacity: null, endsAt: null, amountCents: null, amountIsFrom: false, availability: 'open',
      target: { kind: 'event', id: eventId }, link: `/e/${eventId}`, providerSlug: 'alex-rivera',
    })
    const starts = result.sessions.map((s) => (s.startsAt ? new Date(s.startsAt).getTime() : Infinity))
    expect(starts).toEqual([...starts].sort((a, b) => a - b))
    expect(result.sessions.length).toBeLessThanOrEqual(50)
  })

  it('an explicit what still narrows, and a two-player group reads as 2 players', async () => {
    const alex = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
    await makeSeries(alex, { kind: 'semi_private', title: 'Pair', capacity: 2, priceCents: 5000, methods: ['cash'], startDate: day(3), repeatWeekdays: null })
    await makeSeries(alex, { kind: 'hitting', title: 'Hit slot', capacity: 1, startDate: day(4), repeatWeekdays: null, startTime: '07:00' })
    const maya = await makeUser('Maya Chen')
    const only = await as(maya)('find.search', { what: ['semi_private'] })
    expect(only.sessions).toMatchObject([{ title: 'Pair', lessonKind: 'semi_private', typeText: 'Group lesson · 2 players' }])
    expect(ids(await as(maya)('find.search', { what: ['hitting'] }))).toEqual(['Hit slot'])
  })

  it('applies audience in SQL independent of a selected child: adults = adults or all, kids = juniors or all', async () => {
    const alex = await makeProvider('Alex Rivera')
    await verifySafety(alex)
    await makeSeries(alex, { title: 'Adults only', audience: 'adults', capacity: 8, startDate: day(3), repeatWeekdays: null, startTime: '08:00' })
    await makeSeries(alex, { title: 'Juniors only', audience: 'juniors', capacity: 8, startDate: day(3), repeatWeekdays: null, startTime: '10:00' })
    await makeSeries(alex, { title: 'Everyone', audience: 'all', capacity: 8, startDate: day(3), repeatWeekdays: null, startTime: '12:00' })
    const maya = await makeUser('Maya Chen')
    expect(ids(await as(maya)('find.search', { audience: 'adults', matchLevel: false, forPlayerId: null }))).toEqual(['Adults only', 'Everyone'])
    expect(ids(await as(maya)('find.search', { audience: 'kids', matchLevel: false, forPlayerId: null }))).toEqual(['Juniors only', 'Everyone'])
    expect(ids(await as(maya)('find.search', { matchLevel: false, forPlayerId: null })).sort()).toEqual(['Adults only', 'Everyone', 'Juniors only'])
  })

  it('separates a managed child, no selected player and the legacy self fit; a stranger’s child is refused', async () => {
    const alex = await makeProvider('Alex Rivera')
    await verifySafety(alex)
    await makeSeries(alex, { title: 'Green Ball', audience: 'juniors', capacity: 8, levelTiers: ['green_ball'], startDate: day(3), repeatWeekdays: null, startTime: '08:00' })
    await makeSeries(alex, { title: 'Adult Clinic', audience: 'adults', capacity: 8, startDate: day(3), repeatWeekdays: null, startTime: '10:00' })
    const dave = await makeUser('Dave Kim')
    const mia = await as(dave)('family.addJunior', { displayName: 'Mia', birthDate: '2015-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    expect(ids(await as(dave)('find.search', { forPlayerId: mia.id }))).toEqual(['Green Ball'])
    const none = await as(dave)('find.search', { forPlayerId: null, matchLevel: false })
    expect(none.level).toBeNull()
    expect(ids(none)).toEqual(['Green Ball', 'Adult Clinic'])
    expect(ids(await as(dave)('find.search', {}))).toEqual(['Adult Clinic'])
    const stranger = await makeUser('Sam Stranger')
    await expect(as(stranger)('find.search', { forPlayerId: mia.id })).rejects.toBeTruthy()
  })

  it('carries one compact occurrenceText per timed card, from the slot zone, and leaves rangeText as it was', async () => {
    const alex = await makeProvider('Alex Rivera')
    await verifySafety(alex)
    const slot = async (title: string, startTime: string, durationMinutes: number, extra: Record<string, unknown> = {}) =>
      makeSeries(alex, { kind: 'private', title, capacity: 1, startDate: day(3), repeatWeekdays: null, startTime, durationMinutes, ...extra })
    await slot('Early', '07:00', 60)
    await slot('Half past', '09:00', 90)
    await slot('Across noon', '11:00', 60)
    await slot('Evening', '17:00', 60)
    await slot('Past midnight', '23:30', 60)
    await makeSeries(alex, { kind: 'group', title: 'Weekly clinic', capacity: 6, startDate: day(4), repeatWeekdays: [weekdayOf(day(4))], endDate: day(12), startTime: '18:30', durationMinutes: 90 })
    const eventId = await camp(alex, 'Winter Camp', 'all')
    const maya = await makeUser('Maya Chen')
    const result = await as(maya)('find.search', { matchLevel: false, forPlayerId: null })
    const by = (title: string) => result.sessions.filter((c) => c.title === title)
    const label = (n: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${day(n)}T12:00:00Z`)).replace(/,/g, ',')
    expect(by('Early')[0].occurrenceText).toBe(`${label(3)} · 7–8 AM`)
    expect(by('Half past')[0].occurrenceText).toBe(`${label(3)} · 9–10:30 AM`)
    expect(by('Across noon')[0].occurrenceText).toBe(`${label(3)} · 11 AM–12 PM`)
    expect(by('Evening')[0].occurrenceText).toBe(`${label(3)} · 5–6 PM`)
    expect(by('Past midnight')[0].occurrenceText).toBe(`${label(3)} · 11:30 PM – ${label(4)} · 12:30 AM`)
    expect(by('Weekly clinic').length).toBeGreaterThan(0)
    for (const c of by('Weekly clinic')) expect(c.occurrenceText).toMatch(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+ · 6:30–8 PM$/)
    expect(new Set(by('Weekly clinic').map((c) => c.occurrenceText)).size).toBe(by('Weekly clinic').length)
    const wc = result.sessions.find((c) => c.target.id === eventId)!
    expect(wc.occurrenceText).toBeNull()
    expect(wc.endsAt).toBeNull()
    expect(by('Early')[0].rangeText).toMatch(/7:00 AM – 8:00 AM$/)
    for (const c of result.sessions.filter((x) => x.kind === 'session')) expect(c.occurrenceText).toBeTruthy()
  })

  it('uses the slot’s own timezone, not the viewer’s or the server’s', async () => {
    const ny = await makeProvider('Nina New York')
    await db.query(`UPDATE providers SET timezone = 'America/New_York' WHERE id = $1`, [ny.providerId])
    await makeSeries(ny, { kind: 'private', title: 'East slot', capacity: 1, startDate: day(3), repeatWeekdays: null, startTime: '07:00', durationMinutes: 60 })
    const maya = await makeUser('Maya Chen')
    const card = (await as(maya)('find.search', {})).sessions.find((c) => c.title === 'East slot')!
    expect(card.timezone).toBe('America/New_York')
    expect(card.occurrenceText).toMatch(/ · 7–8 AM$/)
    expect(new Date(card.startsAt!).toISOString().slice(11, 16)).toMatch(/^(11|12):00$/)
  })

  it('separates open from waitlist and omits what is closed, cancelled or past', async () => {
    const alex = await makeProvider('Alex Rivera')
    await makeSeries(alex, { title: 'Full slot', capacity: 1, startDate: day(3), repeatWeekdays: null, startTime: '08:00' })
    const cancelled = await makeSeries(alex, { title: 'Cancelled slot', capacity: 4, startDate: day(3), repeatWeekdays: null, startTime: '10:00' })
    await makeSeries(alex, { title: 'Open slot', capacity: 4, startDate: day(3), repeatWeekdays: null, startTime: '12:00' })
    const maya = await makeUser('Maya Chen')
    const viewer = await makeUser('Viewer')
    const full = (await as(viewer)('find.search', {})).sessions.find((s) => s.title === 'Full slot')!
    await as(maya)('bookings.create', { sessionId: full.sessionId! })
    await as(alex)('sessions.cancel', { sessionId: cancelled.sessionIds[0] })
    const after = await as(viewer)('find.search', {})
    expect(after.sessions.map((s) => [s.title, s.availability, s.spotsLeft])).toEqual([['Full slot', 'waitlist', 0], ['Open slot', 'open', 4]])
    expect(after.sessions[0].spotsText).toBe('Full · waitlist')
  })

  it('hides deleted providers and blocks (either direction, and provider block) before the card list is built', async () => {
    const [a, b, c, d] = await Promise.all(['Alex A', 'Blair B', 'Casey C', 'Drew D'].map((n) => makeProvider(n)))
    for (const [p, title] of [[a, 'A slot'], [b, 'B slot'], [c, 'C slot'], [d, 'D slot']] as const) {
      await makeSeries(p, { title, capacity: 4, startDate: day(3), repeatWeekdays: null, startTime: '08:00' })
    }
    const eventId = await camp(c, 'C camp')
    expect(eventId).toBeTruthy()
    const maya = await makeUser('Maya Chen')
    expect(ids(await as(maya)('find.search', {})).sort()).toEqual(['A slot', 'B slot', 'C camp', 'C slot', 'D slot'])
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [a.providerId, maya.userId])
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [maya.userId, b.userId])
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [c.userId, maya.userId])
    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [d.userId])
    const seen = await as(maya)('find.search', {})
    expect(ids(seen)).toEqual([])
    const anon = await as(null)('find.search', {})
    expect(ids(anon).sort()).toEqual(['A slot', 'B slot', 'C camp', 'C slot'])
  })

  it('applies what, price, day, time and audience in SQL before the 400-row fetch, so a late match is not starved by earlier cards', async () => {
    const alex = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
    await verifySafety(alex)
    const target = weekdayOf(day(13))
    const floodDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== target)
    for (let i = 0; i < 50; i++) {
      await makeSeries(alex, { kind: 'group', title: `Flood ${i}`, audience: 'adults', capacity: 4, priceCents: 9000, methods: ['cash'], repeatWeekdays: floodDays, endDate: day(12), startTime: '06:00' })
    }
    await makeSeries(alex, { kind: 'private', title: 'Late private', audience: 'juniors', capacity: 1, priceCents: 1000, methods: ['cash'], startDate: day(13), repeatWeekdays: null, startTime: '19:00' })
    const dave = await makeUser('Dave Kim')
    const found = async (input: Record<string, unknown>) => ids(await as(dave)('find.search', { matchLevel: false, forPlayerId: null, ...input }))
    const all = await as(dave)('find.search', { matchLevel: false, forPlayerId: null })
    expect(all.sessions).toHaveLength(50)
    expect(ids(all)).not.toContain('Late private')
    expect(await found({ what: ['private'] })).toEqual(['Late private'])
    expect(await found({ maxPriceCents: 1000 })).toEqual(['Late private'])
    expect(await found({ times: ['evening'] })).toEqual(['Late private'])
    expect(await found({ days: [target] })).toEqual(['Late private'])
    expect(await found({ audience: 'kids' })).toEqual(['Late private'])
    expect(await found({ audience: 'adults', maxPriceCents: 1000 })).toEqual([])
  })

  it('shows a full camp as waitlist only while sign-up is open, and omits it once sign-up is closed', async () => {
    const alex = await makeProvider('Alex Rivera')
    const detail = await as(alex)('events.create', {
      title: 'Tiny Camp', audience: 'adults', methods: [], capacity: 1, schedule: { startDate: day(10), endDate: day(12), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(alex)('events.publish', { eventId: detail.event.id })
    const view = await as(alex)('events.get', { eventId: detail.event.id })
    const maya = await makeUser('Maya Chen')
    const viewer = await makeUser('Viewer')
    expect((await as(viewer)('find.search', {})).sessions).toMatchObject([{ title: 'Tiny Camp', availability: 'open', spotsLeft: 1 }])
    await as(maya)('events.register', { eventId: detail.event.id, optionId: view.options[0].id, playerId: maya.playerId, photoConsent: true })
    expect((await as(viewer)('find.search', {})).sessions).toMatchObject([{ title: 'Tiny Camp', availability: 'waitlist', spotsLeft: 0 }])
    await db.query(`UPDATE events SET signup_deadline = now() - interval '1 day' WHERE id = $1`, [detail.event.id])
    expect(ids(await as(viewer)('find.search', {}))).toEqual([])
  })

  it('never manufactures a bookable card from a provider’s rates or weekly hours: only a real published occurrence becomes a session card', async () => {
    const alex = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
    await db.query(`UPDATE providers SET listed = true WHERE id = $1`, [alex.providerId])
    await as(alex)('provider.update', { ratePrivateCents: 9000, rateHittingCents: 6000, privateMinutes: 60, hittingMinutes: 60 })
    const court = await as(alex)('courts.save', { name: 'Home court' })
    await as(alex)('hours.set', { hours: [{ weekday: 2, startTime: '09:00', endTime: '12:00', courtId: court.id }, { weekday: 4, startTime: '09:00', endTime: '12:00', courtId: court.id }] })
    const maya = await makeUser('Maya Chen')
    const before = await as(maya)('find.search', {})
    expect(before.sessions).toEqual([])
    expect(await as(maya)('find.search', { what: ['private', 'hitting'] })).toMatchObject({ sessions: [] })
    await makeSeries(alex, { kind: 'private', title: 'Real private', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: day(3), repeatWeekdays: null })
    const after = await as(maya)('find.search', {})
    expect(after.sessions.map((s) => [s.title, s.lessonKind, s.amountCents, s.target.kind])).toEqual([['Real private', 'private', 9000, 'session']])
    const real = (await db.query<{ id: string }>(`SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title = 'Real private'`))[0].id
    expect(after.sessions[0].sessionId).toBe(real)
  })

  it('marks the signed-in find.search and players.search responses private, no-store in the command route', () => {
    const route = readFileSync('src/app/api/commands/[name]/route.ts', 'utf8')
    const set = /const PRIVATE_WHEN_SIGNED_IN = new Set\(\[([^\]]*)\]\)/.exec(route)![1]
    expect(set).toContain("'find.search'")
    expect(set).toContain("'players.search'")
  })
})
