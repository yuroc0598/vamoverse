import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

const lessonsOf = async (who: Actor, playerId: string) =>
  Object.fromEntries((await as(who)('progress.get', { playerId })).axes.map((a) => [a.skill, a.lessons]))

async function coachWith(...players: { who: Actor; playerId: string }[]) {
  const coach = await makeProvider('Alex Rivera')
  const code = await inviteCode(coach)
  for (const p of players) await as(p.who)('clients.join', { code, playerId: p.playerId })
  return coach
}

async function camp(coach: ProviderActor, extra: Record<string, unknown> = {}) {
  const made = await as(coach)('events.create', {
    title: 'Winter Camp', audience: 'adults', methods: [], capacity: 10,
    schedule: { startDate: daysFromToday(10), endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 0 }], ...extra,
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  const view = await as(coach)('events.get', { eventId: made.event.id })
  return { eventId: made.event.id as string, view }
}

describe('a lesson’s focus', () => {
  it('the usual focus shows on every upcoming lesson until the coach changes one lesson', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [first, second] } = await makeSeries(coach, { title: 'Drills', capacity: 4, repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    const saved = await as(coach)('offerings.setFocus', { offeringId: offering.id, skills: ['serve', 'forehand', 'serve'] })
    expect(saved).toMatchObject({ offeringId: offering.id, skills: ['forehand', 'serve'] })
    expect(saved.updatedLessons).toBeGreaterThan(1)
    expect((await as(coach)('offerings.get', { offeringId: offering.id })).usualFocus).toEqual({ skills: ['forehand', 'serve'], text: 'Forehand, Serve', canEdit: true })
    expect((await as(coach)('sessions.get', { sessionId: second })).focus).toEqual({ skills: ['forehand', 'serve'], text: 'Forehand, Serve', canEdit: true })
    expect(await as(coach)('sessions.setFocus', { sessionId: first, skills: ['footwork'] })).toEqual({ skills: ['footwork'], text: 'Footwork' })
    expect((await as(coach)('sessions.get', { sessionId: first })).focus!.skills).toEqual(['footwork'])
    expect((await as(null)('sessions.view', { sessionId: first })).focus).toEqual({ skills: ['footwork'], text: 'Footwork' })
    expect((await as(null)('sessions.view', { sessionId: second })).focus!.skills).toEqual(['forehand', 'serve'])
  })

  it('changing the usual focus moves unchanged upcoming lessons; past lessons and changed ones keep theirs', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [past, edited, later] } = await makeSeries(coach, { title: 'Drills', capacity: 4, repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    await as(coach)('offerings.setFocus', { offeringId: offering.id, skills: ['serve'] })
    await startSession(past, 30)
    await as(coach)('sessions.setFocus', { sessionId: edited, skills: ['volley'] })
    const upcoming = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND starts_at > now()`, [offering.id]))[0].n
    const saved = await as(coach)('offerings.setFocus', { offeringId: offering.id, skills: ['backhand'] })
    expect(saved.updatedLessons).toBe(upcoming - 1)
    expect(saved.text).toBe(`Saved. ${upcoming - 1} upcoming lessons use it.`)
    expect((await as(coach)('sessions.get', { sessionId: past })).focus!.skills).toEqual(['serve'])
    expect((await as(coach)('sessions.get', { sessionId: edited })).focus!.skills).toEqual(['volley'])
    expect((await as(coach)('sessions.get', { sessionId: later })).focus!.skills).toEqual(['backhand'])
    await as(coach)('offerings.setFocus', { offeringId: offering.id, skills: [] })
    expect((await as(coach)('sessions.get', { sessionId: later })).focus).toEqual({ skills: [], text: null, canEdit: true })
  })

  it('a new lesson in the series starts with the usual focus', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [first] } = await makeSeries(coach, { title: 'Drills', capacity: 4, repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    await as(coach)('offerings.setFocus', { offeringId: offering.id, skills: ['strategy'] })
    await db.query(`INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents)
      SELECT 'ses_new', offering_id, provider_id, starts_at + interval '400 days', ends_at + interval '400 days', capacity, price_cents FROM sessions WHERE id = $1`, [first])
    expect((await as(coach)('sessions.get', { sessionId: 'ses_new' })).focus!.skills).toEqual(['strategy'])
  })

  it('only the lesson’s coach sets its focus, and the skill list is fixed', async () => {
    const coach = await makeProvider('Alex Rivera')
    const other = await makeProvider('Sam Okafor')
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    await expect(as(other)('sessions.setFocus', { sessionId, skills: ['serve'] })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(other)('offerings.setFocus', { offeringId: offering.id, skills: ['serve'] })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(coach)('sessions.setFocus', { sessionId, skills: ['dropshot'] } as never)).rejects.toMatchObject({ code: 'bad_request' })
  })

  it('paid hitting has no focus and is refused', async () => {
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await db.query(`UPDATE providers SET offers_hitting = true WHERE id = $1`, [hitter.providerId])
    const { offering, sessionIds: [sessionId] } = await makeSeries(hitter, { kind: 'hitting', title: 'Hit', capacity: 1 })
    await expect(as(hitter)('offerings.setFocus', { offeringId: offering.id, skills: ['serve'] })).rejects.toMatchObject({ details: { reason: 'hitting_no_focus' } })
    await expect(as(hitter)('sessions.setFocus', { sessionId, skills: ['serve'] })).rejects.toMatchObject({ details: { reason: 'hitting_no_focus' } })
    expect((await as(hitter)('sessions.get', { sessionId })).focus).toBeNull()
    expect((await as(hitter)('offerings.get', { offeringId: offering.id })).usualFocus).toBeNull()
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId })
    const detail = await as(maya)('bookings.get', { bookingId: booking.id })
    expect(detail).toMatchObject({ focus: null, tags: null })
    await expect(as(maya)('bookings.tagSkills', { bookingId: booking.id, skills: ['serve'] })).rejects.toMatchObject({ details: { reason: 'hitting_no_focus' } })
    await db.query(`INSERT INTO offering_focus (offering_id, skill) VALUES ($1, 'serve')`, [offering.id])
    await startSession(sessionId, 3)
    await db.query(`UPDATE bookings SET status = 'attended' WHERE id = $1`, [booking.id])
    expect((await lessonsOf(maya, maya.playerId)).serve).toBe(0)
  })
})

describe('what the family says they worked on', () => {
  it('the player’s side tags a lesson, including a future one; the coach can see but not change it', async () => {
    const dave = await makeUser('Dave Kim')
    const mia = await addKid(dave, 'Mia Kim')
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4 })
    await as(coach)('offerings.setFocus', { offeringId: offering.id, skills: ['serve'] })
    const { bookings: [booking] } = await as(dave)('bookings.create', { sessionId, playerIds: [mia.id] })
    expect(await as(dave)('bookings.tagSkills', { bookingId: booking.id, skills: ['mental', 'backhand'] })).toEqual({ skills: ['backhand', 'mental'], text: 'Backhand, Mental', canEdit: true })
    expect(await as(dave)('bookings.get', { bookingId: booking.id })).toMatchObject({
      focus: { skills: ['serve'], text: 'Serve' }, tags: { skills: ['backhand', 'mental'], canEdit: true },
    })
    expect((await as(coach)('bookings.get', { bookingId: booking.id })).tags).toEqual({ skills: ['backhand', 'mental'], text: 'Backhand, Mental', canEdit: false })
    await expect(as(coach)('bookings.tagSkills', { bookingId: booking.id, skills: ['serve'] })).rejects.toMatchObject({ details: { reason: 'player_only' } })
    const stranger = await makeUser('Stranger')
    await expect(as(stranger)('bookings.tagSkills', { bookingId: booking.id, skills: ['serve'] })).rejects.toMatchObject({ code: 'not_found' })
    await as(dave)('bookings.tagSkills', { bookingId: booking.id, skills: ['mental'] })
    expect((await as(dave)('bookings.get', { bookingId: booking.id })).tags!.skills).toEqual(['mental'])
  })

  it('a cancelled booking can’t be tagged', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId })
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [booking.id])
    await expect(as(maya)('bookings.tagSkills', { bookingId: booking.id, skills: ['serve'] })).rejects.toMatchObject({ details: { reason: 'booking_closed' } })
    expect((await as(maya)('bookings.get', { bookingId: booking.id })).tags!.canEdit).toBe(false)
  })
})

describe('how many lessons worked on a skill', () => {
  it('counts attended and ended lessons once per lesson, with the family’s tags only on their own booking', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [a, b, c, d] } = await makeSeries(coach, { title: 'Drills', capacity: 4, repeatWeekdays: [0, 1, 2, 3, 4, 5, 6] })
    await as(coach)('offerings.setFocus', { offeringId: offering.id, skills: ['serve', 'footwork'] })
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Lee')
    const booked: Record<string, string> = {}
    for (const s of [a, b, c, d]) booked[s] = (await as(maya)('bookings.create', { sessionId: s })).booking.id
    const samBooking = (await as(sam)('bookings.create', { sessionId: a })).booking.id
    await as(maya)('bookings.tagSkills', { bookingId: booked[a], skills: ['serve', 'volley'] })
    await as(sam)('bookings.tagSkills', { bookingId: samBooking, skills: ['mental'] })
    await as(maya)('bookings.tagSkills', { bookingId: booked[d], skills: ['backhand'] })
    await startSession(a, 3)
    await startSession(b, 6)
    await startSession(c, 9)
    await db.query(`UPDATE bookings SET status = 'attended' WHERE id = $1`, [booked[a]])
    await db.query(`UPDATE bookings SET status = 'no_show' WHERE id = $1`, [booked[c]])
    expect(await lessonsOf(maya, maya.playerId)).toMatchObject({ serve: 2, footwork: 2, volley: 1, backhand: 0, mental: 0 })
    expect(await lessonsOf(sam, sam.playerId)).toMatchObject({ serve: 1, footwork: 1, mental: 1, volley: 0 })
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE id = $1`, [b])
    const after = (await as(maya)('progress.get', { playerId: maya.playerId })).axes.find((x) => x.skill === 'serve')!
    expect(after).toMatchObject({ lessons: 1, lessonsText: 'Worked on once' })
    await startSession(d, 12)
    expect((await as(maya)('progress.get', { playerId: maya.playerId })).axes.find((x) => x.skill === 'backhand')).toMatchObject({ lessons: 1 })
    expect((await as(maya)('progress.get', { playerId: maya.playerId })).axes.find((x) => x.skill === 'serve')).toMatchObject({ lessons: 2, lessonsText: 'Worked on 2 times' })
  })

  it('counts past camp days in the plan for a confirmed sign-up, but not days marked absent or outside their option', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { eventId, view } = await camp(coach, {
      options: [{ label: 'Whole camp', priceCents: 0 }, { label: 'First day', priceCents: 0, dates: [daysFromToday(10)] }],
      dayPlan: [{ date: daysFromToday(10), skills: ['serve', 'volley'] }, { date: daysFromToday(11), skills: ['serve'] }],
    })
    const [day1, day2, day3] = view.days
    expect(view.days.map((d) => d.skills)).toEqual([['serve', 'volley'], ['serve'], []])
    await as(coach)('events.setDayPlan', { eventId, dayId: day3.id, skills: ['strategy'] })
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Lee')
    const lee = await makeUser('Lee Park')
    const whole = view.options.find((o) => o.label === 'Whole camp')!.id
    const first = view.options.find((o) => o.label === 'First day')!.id
    const reg = async (who: Actor, optionId: string) => (await as(who)('events.register', { eventId, optionId, playerId: who.playerId, photoConsent: true })).registration
    const mayaReg = await reg(maya, whole)
    const samReg = await reg(sam, first)
    const leeReg = await reg(lee, whole)
    expect(mayaReg.status).toBe('confirmed')
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '20 days', ends_at = ends_at - interval '20 days' WHERE id = ANY($1)`, [[day1.id, day2.id]])
    await db.query(`INSERT INTO event_attendance (registration_id, event_day_id, status) VALUES ($1, $2, 'absent'), ($1, $3, 'present')`, [mayaReg.id, day2.id, day1.id])
    await db.query(`UPDATE event_registrations SET status = 'withdrawn' WHERE id = $1`, [leeReg.id])
    expect(await lessonsOf(maya, maya.playerId)).toMatchObject({ serve: 1, volley: 1, strategy: 0 })
    expect(await lessonsOf(sam, sam.playerId)).toMatchObject({ serve: 1, volley: 1, strategy: 0 })
    expect(await lessonsOf(lee, lee.playerId)).toMatchObject({ serve: 0 })
    await db.query(`UPDATE event_days SET status = 'cancelled' WHERE id = $1`, [day1.id])
    expect(await lessonsOf(maya, maya.playerId)).toMatchObject({ serve: 0, volley: 0 })
    void samReg
  })
})

describe('a camp’s day plan', () => {
  it('events.update sets the listed days and leaves the others', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { eventId, view } = await camp(coach, { dayPlan: [{ date: daysFromToday(11), skills: ['mental'] }] })
    await as(coach)('events.update', { eventId, dayPlan: [{ date: daysFromToday(10), skills: ['return', 'serve'] }] })
    const days = (await as(coach)('events.get', { eventId })).days
    expect(days.map((d) => d.skills)).toEqual([['serve', 'return'], ['mental'], []])
    expect((await as(null)('events.view', { eventId })).days.map((d) => d.skills)).toEqual([['serve', 'return'], ['mental'], []])
    await expect(as(coach)('events.update', { eventId, dayPlan: [{ date: daysFromToday(40), skills: ['serve'] }] })).rejects.toMatchObject({ details: { reason: 'day_invalid' } })
    void view
  })

  it('only the creator sets it; a co-host and a stranger can’t, and a tournament has none', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { eventId, view } = await camp(coach)
    const sam = await makeProvider('Sam Okafor')
    await as(coach)('events.inviteHost', { eventId, email: sam.email })
    await as(sam)('events.respondHost', { eventId, accept: true })
    await expect(as(sam)('events.setDayPlan', { eventId, dayId: view.days[0].id, skills: ['serve'] })).rejects.toMatchObject({ details: { reason: 'creator_only' } })
    const stranger = await makeUser('Stranger')
    await expect(as(stranger)('events.setDayPlan', { eventId, dayId: view.days[0].id, skills: ['serve'] })).rejects.toMatchObject({ code: 'not_found' })
    const other = await camp(coach)
    await expect(as(coach)('events.setDayPlan', { eventId, dayId: other.view.days[0].id, skills: ['serve'] })).rejects.toMatchObject({ code: 'not_found' })
    expect(await as(coach)('events.setDayPlan', { eventId, dayId: view.days[0].id, skills: ['serve'] })).toEqual({ dayId: view.days[0].id, skills: ['serve'], text: 'Serve' })
    await expect(as(coach)('events.create', {
      kind: 'match', title: 'Open', audience: 'adults', methods: [], capacity: 16,
      schedule: { startDate: daysFromToday(10), endDate: daysFromToday(10), startTime: '09:00', endTime: '17:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Singles', priceCents: 0 }],
      dayPlan: [{ date: daysFromToday(10), skills: ['serve'] }],
    } as never)).rejects.toMatchObject({ details: { reason: 'match_no_plan' } })
  })
})

describe('skill levels', () => {
  it('a coach sets and changes a level; the latest from any coach shows with who set it, and history is kept', async () => {
    const maya = await makeUser('Maya Chen')
    const coach = await coachWith({ who: maya, playerId: maya.playerId })
    const other = await makeProvider('Sam Okafor')
    await as(maya)('clients.join', { code: await inviteCode(other), playerId: maya.playerId })
    const set = await as(coach)('progress.setLevel', { playerId: maya.playerId, skill: 'serve', tier: 3 })
    expect(set.canSetLevel).toBe(true)
    expect(set.tiers).toEqual([{ tier: 1, label: 'New' }, { tier: 2, label: 'Learning' }, { tier: 3, label: 'Solid' }, { tier: 4, label: 'Strong' }, { tier: 5, label: 'Excellent' }])
    expect(set.axes.map((a) => a.skill)).toEqual(['forehand', 'backhand', 'serve', 'return', 'volley', 'footwork', 'strategy', 'mental'])
    expect(set.axes.find((a) => a.skill === 'serve')).toMatchObject({ label: 'Serve', tier: 3, tierLabel: 'Solid', setBy: { name: 'Alex Rivera' } })
    expect(set.axes.find((a) => a.skill === 'serve')!.setByText).toMatch(/^Alex Rivera · [A-Z][a-z]{2} \d{1,2}$/)
    expect(set.axes.find((a) => a.skill === 'forehand')).toMatchObject({ tier: null, tierLabel: 'No level yet', setBy: null, setAt: null, setByText: null, lessons: 0, lessonsText: 'Not worked on yet' })
    await as(coach)('progress.setLevel', { playerId: maya.playerId, skill: 'serve', tier: 3 })
    await as(other)('progress.setLevel', { playerId: maya.playerId, skill: 'serve', tier: 4 })
    const seen = await as(maya)('progress.get', { playerId: maya.playerId })
    expect(seen.canSetLevel).toBe(false)
    expect(seen.axes.find((a) => a.skill === 'serve')).toMatchObject({ tier: 4, tierLabel: 'Strong', setBy: { name: 'Sam Okafor' } })
    expect(await db.query(`SELECT tier, set_by_name AS name FROM skill_levels WHERE player_id = $1 ORDER BY set_at`, [maya.playerId])).toEqual([{ tier: 3, name: 'Alex Rivera' }, { tier: 4, name: 'Sam Okafor' }])
    expect((await as(coach)('progress.get', { playerId: maya.playerId })).axes.find((a) => a.skill === 'serve')!.tier).toBe(4)
  })

  it('a level can be changed but not cleared, and only from 1 to 5', async () => {
    const maya = await makeUser('Maya Chen')
    const coach = await coachWith({ who: maya, playerId: maya.playerId })
    for (const tier of [0, 6, 2.5, null]) {
      await expect(as(coach)('progress.setLevel', { playerId: maya.playerId, skill: 'serve', tier } as never)).rejects.toMatchObject({ code: 'bad_request' })
    }
    await expect(as(coach)('progress.setLevel', { playerId: maya.playerId, skill: 'lob', tier: 2 } as never)).rejects.toMatchObject({ code: 'bad_request' })
  })

  it('only a coach with the player on their client list sets a level', async () => {
    const maya = await makeUser('Maya Chen')
    const coach = await coachWith({ who: maya, playerId: maya.playerId })
    const other = await makeProvider('Sam Okafor')
    await expect(as(other)('progress.setLevel', { playerId: maya.playerId, skill: 'serve', tier: 2 })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(other)('progress.get', { playerId: maya.playerId })).rejects.toMatchObject({ code: 'not_found' })
    await as(coach)('clients.remove', { playerId: maya.playerId })
    await expect(as(coach)('progress.setLevel', { playerId: maya.playerId, skill: 'serve', tier: 2 })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('once a parent removes a kid, the coach still sees their progress but nothing about it can change, and the parent no longer sees it', async () => {
    const dave = await makeUser('Dave Kim')
    const mia = await addKid(dave, 'Mia Kim')
    const coach = await coachWith({ who: dave, playerId: mia.id })
    await as(coach)('progress.setLevel', { playerId: mia.id, skill: 'serve', tier: 3 })
    await as(dave)('family.removeJunior', { playerId: mia.id })
    await expect(as(coach)('progress.setLevel', { playerId: mia.id, skill: 'serve', tier: 4 })).rejects.toMatchObject({ code: 'not_found' })
    const seen = await as(coach)('progress.get', { playerId: mia.id })
    expect(seen.axes.find((a) => a.skill === 'serve')).toMatchObject({ tier: 3, tierLabel: 'Solid' })
    expect(seen.canSetLevel).toBe(false)
    const page = await as(coach)('people.get', { playerId: mia.id })
    expect(page.removed).toBe(true)
    expect(page.progress).toEqual(seen)
    await expect(as(dave)('progress.get', { playerId: mia.id })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('a removed kid’s lessons can’t be tagged', async () => {
    const dave = await makeUser('Dave Kim')
    const mia = await addKid(dave, 'Mia Kim')
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Clinic', audience: 'juniors', capacity: 4 })
    const { bookings: [booking] } = await as(dave)('bookings.create', { sessionId, playerIds: [mia.id] })
    await as(dave)('bookings.tagSkills', { bookingId: booking.id, skills: ['serve'] })
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [mia.id])
    await expect(as(dave)('bookings.tagSkills', { bookingId: booking.id, skills: ['volley'] })).rejects.toMatchObject({ code: 'not_found' })
    expect((await db.query(`SELECT skill FROM booking_skill_tags WHERE booking_id = $1`, [booking.id])).map((r) => r.skill)).toEqual(['serve'])
  })

  it('the player, their guardian and their coaches can see progress; nobody else', async () => {
    const dave = await makeUser('Dave Kim')
    const mia = await addKid(dave, 'Mia Kim')
    const coach = await coachWith({ who: dave, playerId: mia.id })
    await as(coach)('progress.setLevel', { playerId: mia.id, skill: 'footwork', tier: 2 })
    expect((await as(dave)('progress.get', { playerId: mia.id })).axes.find((a) => a.skill === 'footwork')).toMatchObject({ tier: 2, tierLabel: 'Learning' })
    const stranger = await makeUser('Stranger')
    await expect(as(stranger)('progress.get', { playerId: mia.id })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(stranger)('progress.get', { playerId: 'ply_nope' })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('the person page carries the same progress for the coach', async () => {
    const maya = await makeUser('Maya Chen')
    const coach = await coachWith({ who: maya, playerId: maya.playerId })
    await as(coach)('progress.setLevel', { playerId: maya.playerId, skill: 'volley', tier: 5 })
    const page = await as(coach)('people.get', { playerId: maya.playerId })
    expect(page.progress).toEqual(await as(coach)('progress.get', { playerId: maya.playerId }))
    expect(page.progress!.axes.find((a) => a.skill === 'volley')).toMatchObject({ tier: 5, tierLabel: 'Excellent' })
  })

  it('a coach who removed the player no longer sees their progress on the person page', async () => {
    const maya = await makeUser('Maya Chen')
    const coach = await coachWith({ who: maya, playerId: maya.playerId })
    const next = await makeProvider('Sam Okafor')
    await as(maya)('clients.join', { code: await inviteCode(next), playerId: maya.playerId })
    await as(next)('progress.setLevel', { playerId: maya.playerId, skill: 'serve', tier: 4 })
    await as(coach)('clients.remove', { playerId: maya.playerId })
    const page = await as(coach)('people.get', { playerId: maya.playerId })
    expect(page.playerName).toBe('Maya Chen')
    expect(page.progress).toBeNull()
    expect((await as(next)('people.get', { playerId: maya.playerId })).progress!.axes.find((a) => a.skill === 'serve')!.tier).toBe(4)
  })
})
