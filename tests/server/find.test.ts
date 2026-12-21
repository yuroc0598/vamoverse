import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { forceBooking, inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const day = (n: number) => addDays(todayIn('America/Los_Angeles'), n)

describe('find', () => {
  it('shows only what fits your level, and everything marked “will need to OK it” with Level off', async () => {
    const alex = await makeProvider('Alex Rivera')
    await makeSeries(alex, { title: 'Intermediate Clinic', capacity: 6, levelTiers: ['intermediate'], repeatWeekdays: null })
    await makeSeries(alex, { title: 'Advanced Group', capacity: 6, levelTiers: ['advanced'], repeatWeekdays: null, startTime: '08:00' })
    const maya = await makeUser('Maya')
    const fits = await as(maya)('find.search', {})
    expect(fits.level).toEqual({ forName: 'Maya', text: 'Intermediate' })
    expect(fits.sessions.map((s) => s.title)).toEqual(['Intermediate Clinic'])
    expect(fits.sessions[0]).toMatchObject({ kind: 'session', providerName: 'Alex Rivera', spotsText: '6 spots left', priceText: 'Free', needsOk: null, kidsOnly: false })
    const all = await as(maya)('find.search', { matchLevel: false })
    expect(all.sessions.map((s) => [s.title, s.needsOk])).toEqual([['Advanced Group', 'Alex will need to OK it'], ['Intermediate Clinic', null]])
    expect(all.people[0]).toMatchObject({ name: 'Alex Rivera', roleLabel: 'Coach', nextOpenText: expect.stringMatching(/^Next open: [A-Z][a-z]{2} \d{1,2}:\d{2} [AP]M$/) })
  })

  it('hides a mixed doubles session once your side of it is full', async () => {
    const alex = await makeProvider('Alex Rivera')
    await makeSeries(alex, { title: 'Mixed Doubles', discipline: 'mixed_doubles', capacity: 4, repeatWeekdays: null })
    const [w1, w2, w3, m1] = await Promise.all(['W1', 'W2', 'W3', 'M1'].map((n) => makeUser(n)))
    for (const [p, gender] of [[w1, 'female'], [w2, 'female'], [w3, 'female'], [m1, 'male']] as const) await as(p)('players.update', { playerId: p.playerId, gender })
    const sessionId = (await as(w1)('find.search', {})).sessions[0].sessionId!
    await as(w1)('bookings.create', { sessionId })
    await as(w2)('bookings.create', { sessionId })
    expect((await as(w3)('find.search', {})).sessions).toEqual([])
    expect((await as(m1)('find.search', {})).sessions.map((s) => [s.title, s.spotsText])).toEqual([['Mixed Doubles', '2 spots left']])
  })

  it('marks Booked for viewer/family confirmed participation only, never other bookings', async () => {
    const alex = await makeProvider('Alex Rivera')
    await makeSeries(alex, { title: 'Saturday Clinic', capacity: 6, repeatWeekdays: null })
    const maya = await makeUser('Maya')
    const dave = await makeUser('Dave')
    const mia = await as(dave)('family.addJunior', { displayName: 'Mia Leaf', birthDate: '2015-03-03', guardianConsent: true, level: { tier: 'beginner' } })
    const sid = (await as(maya)('find.search', {})).sessions[0].sessionId!
    expect((await as(maya)('find.search', {})).sessions[0]).toMatchObject({ booked: false })
    await forceBooking(sid, maya)
    expect((await as(maya)('find.search', {})).sessions[0]).toMatchObject({ booked: true })
    expect((await as(dave)('find.search', {})).sessions[0]).toMatchObject({ booked: false })
    expect((await as(null)('find.search', {})).sessions[0]).toMatchObject({ booked: false })
    await db.query(`UPDATE bookings SET status = 'invited' WHERE session_id = $1 AND player_id = $2`, [sid, maya.playerId])
    expect((await as(maya)('find.search', {})).sessions[0]).toMatchObject({ booked: false })
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE session_id = $1 AND player_id = $2`, [sid, maya.playerId])
    await forceBooking(sid, { playerId: mia.id, displayName: 'Mia Leaf', userId: dave.userId } as never)
    expect((await as(dave)('find.search', {})).sessions[0]).toMatchObject({ booked: true })
  })

  it('uses the kid’s rating when searching for a kid, and hides adult sessions', async () => {
    const alex = await makeProvider('Alex Rivera')
    await verifySafety(alex)
    await makeSeries(alex, { title: 'Green Ball', audience: 'juniors', capacity: 8, levelTiers: ['green_ball'], repeatWeekdays: null })
    await makeSeries(alex, { title: 'Adult Clinic', capacity: 8, repeatWeekdays: null, startTime: '08:00' })
    const dave = await makeUser('Dave')
    const mia = await as(dave)('family.addJunior', { displayName: 'Mia', birthDate: '2015-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    const result = await as(dave)('find.search', { forPlayerId: mia.id })
    expect(result.level).toEqual({ forName: 'Mia', text: 'Green ball' })
    expect(result.sessions.map((s) => [s.title, s.kidsOnly])).toEqual([['Green Ball', true]])
  })

  it('filters people by what, shows a hitting partner as such, never shows yourself, and narrows by day', async () => {
    const alex = await makeProvider('Alex Rivera')
    const sam = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    const target = day(3)
    await makeSeries(sam, { kind: 'hitting', title: 'Hitting', capacity: 1, startDate: target, repeatWeekdays: null })
    const hitting = await as(alex)('find.search', { what: ['hitting'] })
    expect(hitting.people.map((p) => [p.name, p.roleLabel])).toEqual([['Sam Okafor', 'Paid hitting']])
    expect((await as(alex)('find.search', {})).people.map((p) => p.name)).toEqual(['Sam Okafor'])
    const otherDay = (weekdayOf(target) + 1) % 7
    expect((await as(alex)('find.search', { what: ['hitting'], days: [otherDay] })).people).toEqual([])
    expect((await as(alex)('find.search', { what: ['hitting'], days: [weekdayOf(target)] })).people).toHaveLength(1)
  })

  it('shows your coaches at the top and camps as their own cards', async () => {
    const alex = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya')
    await as(maya)('clients.join', { code: await inviteCode(alex) })
    const detail = await as(alex)('events.create', {
      title: 'Winter Camp', audience: 'adults', methods: [], capacity: 10,
      schedule: { startDate: day(14), endDate: day(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(alex)('events.publish', { eventId: detail.event.id })
    const result = await as(maya)('find.search', { what: ['camp'] })
    expect(result.yourCoaches).toMatchObject([{ name: 'Alex Rivera', slug: 'alex-rivera' }])
    expect(result.sessions).toMatchObject([{ kind: 'camp', eventId: detail.event.id, title: 'Winter Camp', priceText: 'Free', link: `/e/${detail.event.id}` }])
  })
})

describe('coach page', () => {
  it('shows open times with Book or Book hitting, weekly groups, prices and Ask a question', async () => {
    const alex = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
    await makeSeries(alex, { title: 'Tue Group', capacity: 6, repeatWeekdays: [weekdayOf(day(2))], endDate: day(30), priceCents: 4000, methods: ['cash'] })
    await makeSeries(alex, { kind: 'hitting', title: 'Hitting', capacity: 1, startDate: day(3), repeatWeekdays: null, startTime: '09:00' })
    const maya = await makeUser('Maya')
    const page = await as(maya)('find.page', { slug: 'alex-rivera' })
    expect(page.roleLabel).toBe('Coach · Paid hitting')
    expect(page.ask).toEqual({ providerId: alex.providerId })
    const slots = page.openTimes.flatMap((d) => d.slots)
    expect(slots.find((s) => s.title === 'Paid hitting')).toMatchObject({ bookLabel: 'Book', spotsLeft: 1 })
    expect(slots.find((s) => s.title === 'Tue Group')).toMatchObject({ bookLabel: 'Book', priceText: '$40' })
    expect(page.groups).toMatchObject([{ title: 'Tue Group', subtitle: expect.stringMatching(/^[A-Z][a-z]{2} 6 PM$/), priceText: '$40' }])
    expect((await as(alex)('find.page', { slug: 'alex-rivera' })).ask).toBeNull()
  })
})

describe('find: paid hitting and price', () => {
  it('says Paid hitting and filters by a maximum price', async () => {
    const alex = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
    await makeSeries(alex, { kind: 'hitting', title: 'Hitting', capacity: 1, startDate: day(3), repeatWeekdays: null, priceCents: 5000, methods: ['cash'] })
    await makeSeries(alex, { title: 'Pricey Group', capacity: 6, repeatWeekdays: null, priceCents: 9000, methods: ['cash'], startTime: '08:00' })
    const maya = await makeUser('Maya')
    const cheap = await as(maya)('find.search', { what: ['group', 'hitting'], maxPriceCents: 6000, matchLevel: false })
    expect(cheap.sessions.map((s) => s.title)).toEqual(['Hitting'])
    expect(cheap.people.map((p) => p.roleLabel)).toEqual(['Coach · Paid hitting'])
    expect((await as(maya)('find.search', { what: ['group'], maxPriceCents: 6000 })).people).toEqual([])
    const page = await as(maya)('find.page', { slug: 'alex-rivera' })
    expect(page.openTimes.flatMap((d) => d.slots).find((s) => s.title === 'Paid hitting')).toMatchObject({ bookLabel: 'Book' })
  })
})

describe('find: camp eligibility', () => {
  it('hides a camp whose ages don’t fit the kid', async () => {
    const alex = await makeProvider('Alex Rivera')
    await verifySafety(alex)
    const detail = await as(alex)('events.create', {
      title: 'Little Stars Camp', audience: 'juniors', ageMin: 8, ageMax: 12, methods: [], capacity: 10,
      schedule: { startDate: day(14), endDate: day(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(alex)('events.publish', { eventId: detail.event.id })
    const dave = await makeUser('Dave')
    const teen = await as(dave)('family.addJunior', { displayName: 'Sam', birthDate: `${new Date().getFullYear() - 14}-01-15`, guardianConsent: true, level: { tier: 'intermediate' } } as never)
    const kid = await as(dave)('family.addJunior', { displayName: 'Ivy', birthDate: `${new Date().getFullYear() - 10}-01-15`, guardianConsent: true, level: { tier: 'green_ball' } } as never)
    expect((await as(dave)('find.search', { what: ['camp'], forPlayerId: teen.id })).sessions).toEqual([])
    expect((await as(dave)('find.search', { what: ['camp'], forPlayerId: kid.id })).sessions.map((s) => s.title)).toEqual(['Little Stars Camp'])
  })
})
