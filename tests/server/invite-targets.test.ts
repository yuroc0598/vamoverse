import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { eventDateRange } from '@/lib/events-format'
import { addDays, todayIn } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { inviteCode, joinedJunior, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

async function coachWorld(name = 'Alex Rivera') {
  const coach = await makeProvider(name)
  await verifySafety(coach)
  await db.query(`UPDATE providers SET rate_private_cents = 8000, private_minutes = 60 WHERE id = $1`, [coach.providerId])
  await db.query(`INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, 3, '09:00', '12:00')`, [coach.providerId])
  return coach
}

async function client(coach: ProviderActor, name = 'Maya') {
  const maya = await makeUser(name)
  await as(maya)('clients.join', { code: await inviteCode(coach) })
  return maya
}

async function camp(coach: ProviderActor, audience: 'adults' | 'juniors' | 'all', title: string, capacity = 10) {
  const start = addDays(todayIn('America/Los_Angeles'), 14)
  const end = addDays(start, 2)
  const detail = await as(coach)('events.create', {
    title, audience, methods: [], capacity,
    schedule: { startDate: start, endDate: end, startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 0 }], waiverBody: null,
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  const optionId = (await as(coach)('events.get', { eventId: detail.event.id })).options[0].id as string
  return { eventId: detail.event.id as string, optionId, start, end }
}

const targets = (coach: ProviderActor, playerId: string) => as(coach)('invites.targets', { playerId })
const mine = (actor: Actor) => actor.playerId!

describe('invites.targets: the person and the private choice', () => {
  it('returns the stable shape for an adult client with a private time the coach can offer', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    const result = await targets(coach, mine(maya))
    expect(Object.keys(result).sort()).toEqual(['events', 'groups', 'player', 'private'])
    expect(result.player).toEqual({ id: maya.playerId, displayName: 'Maya', isChild: false, guardianName: null })
    expect(result.private).toEqual({ available: true, reason: null, lengthMinutes: 60, priceText: '$80' })
    expect(Object.keys(result.private).sort()).toEqual(['available', 'lengthMinutes', 'priceText', 'reason'])
  })

  it('names a child with only the guardian’s display name and nothing else about the guardian', async () => {
    const coach = await coachWorld()
    const { dave, leo } = await joinedJunior(coach)
    const result = await targets(coach, leo.id)
    expect(result.player).toEqual({ id: leo.id, displayName: 'Leo Kim', isChild: true, guardianName: 'Dave Kim' })
    const text = JSON.stringify(result)
    for (const secret of [dave.userId, dave.email ?? 'no-email', dave.phone ?? 'no-phone']) expect(text).not.toContain(secret)
    expect(result.private.available).toBe(true)
  })

  it('says why a private time is not offered, without inventing a reason', async () => {
    const hittingOnly = await makeProvider('Sam Hitter', { coaching: false, hitting: true })
    await verifySafety(hittingOnly)
    const a = await client(hittingOnly, 'Ava')
    expect((await targets(hittingOnly, mine(a))).private).toEqual({ available: false, reason: 'not_offered', lengthMinutes: null, priceText: null })

    const noRate = await coachWorld('No Rate')
    await db.query(`UPDATE providers SET rate_private_cents = NULL WHERE id = $1`, [noRate.providerId])
    expect((await targets(noRate, mine(await client(noRate)))).private.reason).toBe('setup_incomplete')

    const noMinutes = await coachWorld('No Length')
    await db.query(`UPDATE providers SET private_minutes = NULL WHERE id = $1`, [noMinutes.providerId])
    expect((await targets(noMinutes, mine(await client(noMinutes)))).private.reason).toBe('setup_incomplete')

    const noHours = await coachWorld('No Hours')
    await db.query(`DELETE FROM provider_hours WHERE provider_id = $1`, [noHours.providerId])
    expect((await targets(noHours, mine(await client(noHours)))).private).toEqual({ available: false, reason: 'setup_incomplete', lengthMinutes: null, priceText: null })
  })

  it('shows a free private rate as the app’s free text', async () => {
    const coach = await coachWorld()
    await db.query(`UPDATE providers SET rate_private_cents = 0 WHERE id = $1`, [coach.providerId])
    const result = await targets(coach, mine(await client(coach)))
    expect(result.private.available).toBe(true)
    expect(result.private.priceText).toBe('Free')
  })

  it('offers no private time to someone who is a client but not connected', async () => {
    const coach = await coachWorld()
    const walkIn = await makeUser('Walk In')
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking') ON CONFLICT DO NOTHING`, [coach.providerId, walkIn.playerId])
    await db.query(`DELETE FROM connections`)
    const result = await targets(coach, mine(walkIn))
    expect(result.private).toEqual({ available: false, reason: 'unavailable', lengthMinutes: null, priceText: null })
  })
})

describe('invites.targets: groups', () => {
  it('lists only the coach’s own active groups with a free seat that this person fits and is not already in', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    const open = await makeSeries(coach, { kind: 'group', title: 'Open clinic', capacity: 4, audience: 'adults' })
    const full = await makeSeries(coach, { kind: 'group', title: 'Full clinic', capacity: 1, audience: 'adults', startTime: '19:00' })
    const other = await client(coach, 'Zoe')
    await as(coach)('bookings.addPlayer', { sessionId: full.sessionIds[0], playerId: mine(other) })
    const booked = await makeSeries(coach, { kind: 'group', title: 'Already in', capacity: 4, audience: 'adults', startTime: '20:00' })
    await as(coach)('bookings.addPlayer', { sessionId: booked.sessionIds[0], playerId: mine(maya) })
    await makeSeries(coach, { kind: 'group', title: 'Juniors only', capacity: 4, audience: 'juniors', startTime: '17:00' })
    const stranger = await coachWorld('Other Coach')
    await makeSeries(stranger, { kind: 'group', title: 'Elsewhere', capacity: 4, audience: 'adults' })
    const result = await targets(coach, mine(maya))
    // Invited holds no seat: the Full clinic (Zoe invited, capacity 1) still has a free seat.
    expect(result.groups.map((g) => g.title)).toEqual(['Open clinic', 'Full clinic'])
    const group = result.groups[0]
    expect(group).toMatchObject({ offeringId: open.offering.id, kind: 'group', nextSessionId: open.sessionIds[0], eligible: true })
    expect(Object.keys(group).sort()).toEqual(['eligible', 'kind', 'nextSessionId', 'nextStartsAt', 'offeringId', 'subtitle', 'title'])
    expect(new Date(group.nextStartsAt).toISOString()).toBe(group.nextStartsAt)
    expect(group.subtitle.length).toBeGreaterThan(0)
  })

  it('marks semi_private rows with kind so the client can slot the Semi-private row', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    const semi = await makeSeries(coach, { kind: 'semi_private', title: 'Semi-private drills', capacity: 4, audience: 'adults' })
    const groups = (await targets(coach, mine(maya))).groups
    const row = groups.find((g) => g.offeringId === semi.offering.id)
    expect(row).toMatchObject({ kind: 'semi_private', nextSessionId: semi.sessionIds[0], eligible: true })
  })

  it('shows a weekly group as its weekly text and a one-time group as its date range', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    await makeSeries(coach, { kind: 'group', title: 'Weekly drills', capacity: 4, audience: 'adults', repeatWeekdays: [2, 4], repeatEveryWeeks: 1, startTime: '18:00' })
    await makeSeries(coach, { kind: 'group', title: 'One-time clinic', capacity: 4, audience: 'adults', startTime: '19:00' })
    const groups = (await targets(coach, mine(maya))).groups
    const byTitle = Object.fromEntries(groups.map((g) => [g.title, g.subtitle]))
    expect(byTitle['Weekly drills']).toBe('Tue/Thu 6 PM')
    expect(byTitle['One-time clinic']).toMatch(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2} · 7:00 PM – 8:00 PM$/)
    expect(byTitle['Weekly drills']).not.toMatch(/·/)
  })

  it('leaves out a group the coach has archived', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    const gone = await makeSeries(coach, { kind: 'group', title: 'Archived clinic', capacity: 4, audience: 'adults' })
    await makeSeries(coach, { kind: 'group', title: 'Live clinic', capacity: 4, audience: 'adults', startTime: '19:00' })
    await db.query(`UPDATE offerings SET status = 'archived' WHERE id = $1`, [gone.offering.id])
    expect((await targets(coach, mine(maya))).groups.map((g) => g.title)).toEqual(['Live clinic'])
  })

  it('lists a junior group for a child and hides an adults-only group from them', async () => {
    const coach = await coachWorld()
    const { leo } = await joinedJunior(coach)
    await makeSeries(coach, { kind: 'group', title: 'Junior drills', capacity: 4, audience: 'juniors' })
    await makeSeries(coach, { kind: 'group', title: 'Adult drills', capacity: 4, audience: 'adults', startTime: '19:00' })
    expect((await targets(coach, leo.id)).groups.map((g) => g.title)).toEqual(['Junior drills'])
  })
})

describe('invites.targets: camps and tournaments', () => {
  it('lists the coach’s own open camps this person fits, with the app’s date range text', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    const adults = await camp(coach, 'adults', 'Adult Camp')
    await camp(coach, 'juniors', 'Junior Camp')
    const events = (await targets(coach, mine(maya))).events
    expect(events).toEqual([{ eventId: adults.eventId, title: 'Adult Camp', dateText: eventDateRange(adults.start, adults.end), eligible: true }])
  })

  it('lists a junior camp for a child, and leaves out one they are already signed up for or that is full', async () => {
    const coach = await coachWorld()
    const { dave, leo } = await joinedJunior(coach)
    const open = await camp(coach, 'juniors', 'Open Junior Camp')
    const signed = await camp(coach, 'juniors', 'Signed Junior Camp')
    await as(dave)('events.register', { eventId: signed.eventId, optionId: signed.optionId, playerId: leo.id, photoConsent: true, waiver: null } as never)
    const events = (await targets(coach, leo.id)).events
    expect(events.map((e) => e.title)).toEqual(['Open Junior Camp'])
    expect(events[0].eventId).toBe(open.eventId)
  })

  it('leaves out a camp that is full', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    const zoe = await client(coach, 'Zoe')
    const full = await camp(coach, 'adults', 'Full Camp', 1)
    await as(zoe)('events.register', { eventId: full.eventId, optionId: full.optionId, playerId: mine(zoe), photoConsent: true, waiver: null } as never)
    await camp(coach, 'adults', 'Open Camp')
    expect((await targets(coach, mine(maya))).events.map((e) => e.title)).toEqual(['Open Camp'])
  })

  it('leaves out a camp whose sign-up has closed', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    const closed = await camp(coach, 'adults', 'Closed Camp')
    await camp(coach, 'adults', 'Open Camp')
    await db.query(`UPDATE events SET signup_deadline = now() - interval '1 hour' WHERE id = $1`, [closed.eventId])
    expect((await targets(coach, mine(maya))).events.map((e) => e.title)).toEqual(['Open Camp'])
  })

  it('never lists another coach’s camp', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    const stranger = await coachWorld('Other Coach')
    await camp(stranger, 'all', 'Elsewhere Camp')
    expect((await targets(coach, mine(maya))).events).toEqual([])
  })
})

describe('invites.targets: privacy and scope', () => {
  it('answers a blocked person, either way, with the same neutral empty answer and no error', async () => {
    const coach = await coachWorld()
    await makeSeries(coach, { kind: 'group', title: 'Open clinic', capacity: 4, audience: 'adults' })
    await camp(coach, 'adults', 'Adult Camp')
    const byCoach = await client(coach, 'Blocked By Coach')
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, byCoach.userId])
    const byPerson = await client(coach, 'Blocked The Coach')
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [byPerson.userId, coach.userId])
    for (const person of [byCoach, byPerson]) {
      const result = await targets(coach, mine(person))
      expect(result.private).toEqual({ available: false, reason: 'unavailable', lengthMinutes: null, priceText: null })
      expect(result.groups).toEqual([])
      expect(result.events).toEqual([])
    }
  })

  it('refuses a person who is not an active client of this coach, as the app does elsewhere', async () => {
    const coach = await coachWorld()
    const stranger = await makeUser('Not A Client')
    await expect(targets(coach, mine(stranger))).rejects.toMatchObject({ code: 'not_found' })
    const mayaClient = await client(coach)
    await db.query(`UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2`, [coach.providerId, mine(mayaClient)])
    await expect(targets(coach, mine(mayaClient))).rejects.toMatchObject({ code: 'not_found' })
    const other = await coachWorld('Other Coach')
    const theirs = await client(other, 'Theirs')
    await expect(targets(coach, mine(theirs))).rejects.toMatchObject({ code: 'not_found' })
    await expect(targets(coach, 'ply_does_not_exist')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('refuses a player the family has removed', async () => {
    const coach = await coachWorld()
    const { leo } = await joinedJunior(coach)
    expect((await targets(coach, leo.id)).player.id).toBe(leo.id)
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [leo.id])
    await expect(targets(coach, leo.id)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('is for providers only', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    await expect(as(maya)('invites.targets', { playerId: mine(maya) })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('writes nothing: no booking, registration, client, notification or offering changes', async () => {
    const coach = await coachWorld()
    const maya = await client(coach)
    await makeSeries(coach, { kind: 'group', title: 'Open clinic', capacity: 4, audience: 'adults' })
    await camp(coach, 'adults', 'Adult Camp')
    const count = async () => (await db.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM bookings) + (SELECT count(*) FROM event_registrations) + (SELECT count(*) FROM clients) + (SELECT count(*) FROM notifications)
         + (SELECT count(*) FROM offerings) + (SELECT count(*) FROM sessions) AS n`))[0].n
    const before = await count()
    await targets(coach, mine(maya))
    await targets(coach, mine(maya))
    expect(await count()).toBe(before)
  })
})
