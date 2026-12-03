import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { identityLeaks } from '../helpers/mentions'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

async function camp(coach: ProviderActor, audience: 'adults' | 'juniors' | 'all', title: string) {
  const start = addDays(todayIn('America/Los_Angeles'), 14)
  const detail = await as(coach)('events.create', {
    title, audience, methods: [], capacity: 10,
    schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  return { eventId: detail.event.id as string, optionId: (await as(coach)('events.get', { eventId: detail.event.id })).options[0].id as string }
}

const register = (who: Actor, c: { eventId: string; optionId: string }, playerId: string) =>
  as(who)('events.register', { eventId: c.eventId, optionId: c.optionId, playerId, photoConsent: true, waiver: null } as never)

const warning = async (who: Actor, threadId: string) => (await as(who)('messages.members', { threadId })).showNameParentWarning

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  return coach
}

describe('messages.members showNameParentWarning: membership that comes from a child source', () => {
  it('event: true for a parent whose place comes from their child, false for self-only, true when both, and no inference from a child elsewhere', async () => {
    const coach = await world()
    const mixed = await camp(coach, 'all', 'Open Camp')
    const elsewhere = await camp(coach, 'juniors', 'Other Camp')
    const [parent, selfOnly, selfWithKidElsewhere, both] = await Promise.all([makeUser('Dana Cruz'), makeUser('Sam Okafor'), makeUser('Ren Park'), makeUser('Tess Lin')])
    const kid = await addKid(parent, 'Leo Cruz')
    const kidElsewhere = await addKid(selfWithKidElsewhere, 'Mia Park')
    const bothKid = await addKid(both, 'Jo Lin')
    await register(parent, mixed, kid.id)
    await register(selfOnly, mixed, selfOnly.playerId!)
    await register(selfWithKidElsewhere, mixed, selfWithKidElsewhere.playerId!)
    await register(selfWithKidElsewhere, elsewhere, kidElsewhere.id)
    await register(both, mixed, both.playerId!)
    await register(both, mixed, bothKid.id)
    const { threadId } = await as(coach)('messages.start', { eventId: mixed.eventId })
    expect(await warning(parent, threadId)).toBe(true)
    expect(await warning(selfOnly, threadId)).toBe(false)
    expect(await warning(selfWithKidElsewhere, threadId)).toBe(false)
    expect(await warning(both, threadId)).toBe(true)
    expect(await warning(coach, threadId)).toBe(false)
    const response = await as(parent)('messages.members', { threadId })
    expect(Object.keys(response).sort()).toEqual(['canLeave', 'leaveReason', 'members', 'muted', 'showName', 'showNameParentWarning'])
    const aliases = response.members.filter((m) => m.shownAs === 'alias').map((m) => m.label)
    expect(identityLeaks(JSON.parse(JSON.stringify(response)), { names: ['Leo Cruz', 'Leo', 'Mia Park', 'Mia', 'Jo Lin'], ids: [] }, aliases)).toEqual([])
    expect(JSON.stringify(response)).not.toMatch(/guardian|birth/i)
  })

  it('event: a juniors-only event warns the parent and an adults event warns nobody', async () => {
    const coach = await world()
    const junior = await camp(coach, 'juniors', 'Junior Camp')
    const adults = await camp(coach, 'adults', 'Adult Camp')
    const parent = await makeUser('Dana Cruz')
    const kid = await addKid(parent, 'Leo Cruz')
    await register(parent, junior, kid.id)
    await register(parent, adults, parent.playerId!)
    expect(await warning(parent, (await as(coach)('messages.start', { eventId: junior.eventId })).threadId)).toBe(true)
    expect(await warning(parent, (await as(coach)('messages.start', { eventId: adults.eventId })).threadId)).toBe(false)
  })

  it('lesson or clinic series: true for a child booking, false for a self booking, true for both', async () => {
    const coach = await world()
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 8, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], endDate: addDays(todayIn('America/Los_Angeles'), 20) })
    const [parent, selfOnly, both] = await Promise.all([makeUser('Dana Cruz'), makeUser('Sam Okafor'), makeUser('Tess Lin')])
    const kid = await addKid(parent, 'Leo Cruz')
    const bothKid = await addKid(both, 'Jo Lin')
    const sessionId = series.sessionIds[0]
    await as(parent)('bookings.create', { sessionId, playerIds: [kid.id] })
    await as(selfOnly)('bookings.create', { sessionId })
    await as(both)('bookings.create', { sessionId, playerIds: [both.playerId!, bothKid.id] })
    const { threadId } = await as(coach)('messages.start', { offeringId: series.offering.id })
    expect(await warning(parent, threadId)).toBe(true)
    expect(await warning(selfOnly, threadId)).toBe(false)
    expect(await warning(both, threadId)).toBe(true)
    expect(await warning(coach, threadId)).toBe(false)
  })

  it('student group: true when the coach added the parent’s child, false when the coach added the adult', async () => {
    const coach = await world()
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 8, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], endDate: addDays(todayIn('America/Los_Angeles'), 20) })
    const [parent, selfOnly] = await Promise.all([makeUser('Dana Cruz'), makeUser('Sam Okafor')])
    const kid = await addKid(parent, 'Leo Cruz')
    await as(parent)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid.id] })
    await as(selfOnly)('bookings.create', { sessionId: series.sessionIds[0] })
    const { threadId } = await as(coach)('groups.create', { name: 'Drill crew', playerIds: [kid.id, selfOnly.playerId!] })
    expect(await warning(parent, threadId)).toBe(true)
    expect(await warning(selfOnly, threadId)).toBe(false)
    expect(await warning(coach, threadId)).toBe(false)
  })

  it('a host who is also the guardian of a registered child still gets false: the opt-in control does not apply to hosts', async () => {
    const coach = await world()
    const junior = await camp(coach, 'juniors', 'Junior Camp')
    const parent = await makeUser('Dana Cruz')
    const kid = await addKid(parent, 'Leo Cruz')
    await register(parent, junior, kid.id)
    const { threadId } = await as(coach)('messages.start', { eventId: junior.eventId })
    await db.query(`UPDATE players SET guardian_user_id = $2 WHERE id = $1`, [kid.id, coach.userId])
    await db.query(`UPDATE event_registrations SET booked_by_user_id = $2 WHERE player_id = $1`, [kid.id, coach.userId])
    expect(await warning(coach, threadId)).toBe(false)
  })

  it('1:1 chats are false for both sides', async () => {
    const coach = await world()
    const parent = await makeUser('Dana Cruz')
    const kid = await addKid(parent, 'Leo Cruz')
    const series = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all' })
    await as(parent)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid.id] })
    const direct = (await as(parent)('messages.start', { providerId: coach.providerId })).threadId
    expect(await warning(parent, direct)).toBe(false)
    expect(await warning(coach, direct)).toBe(false)
  })
})

describe('messages.members showNameParentWarning: follows the existing membership rules for ended, cancelled and removed sources', () => {
  it('a parent who is no longer a member is denied exactly as before (individual cancellation, removed from a student group)', async () => {
    const coach = await world()
    const junior = await camp(coach, 'juniors', 'Junior Camp')
    const [parent, stranger] = await Promise.all([makeUser('Dana Cruz'), makeUser('Olive Out')])
    const kid = await addKid(parent, 'Leo Cruz')
    const { registration } = await register(parent, junior, kid.id)
    const { threadId } = await as(coach)('messages.start', { eventId: junior.eventId })
    expect(await warning(parent, threadId)).toBe(true)
    await expect(as(stranger)('messages.members', { threadId })).rejects.toMatchObject({ code: 'not_found' })
    await as(parent)('events.cancelRegistration', { registrationId: registration.id } as never)
    await expect(as(parent)('messages.members', { threadId })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('whole-event cancellation and an ended event follow the existing source rules', async () => {
    const coach = await world()
    const cancelled = await camp(coach, 'juniors', 'Cancelled Camp')
    const ended = await camp(coach, 'juniors', 'Ended Camp')
    const parent = await makeUser('Dana Cruz')
    const kid = await addKid(parent, 'Leo Cruz')
    await register(parent, cancelled, kid.id)
    await register(parent, ended, kid.id)
    const cancelledThread = (await as(coach)('messages.start', { eventId: cancelled.eventId })).threadId
    const endedThread = (await as(coach)('messages.start', { eventId: ended.eventId })).threadId
    await as(coach)('events.cancel', { eventId: cancelled.eventId, reason: 'Rain' })
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '40 days', ends_at = ends_at - interval '40 days' WHERE event_id = $1`, [ended.eventId])
    const outcome = async (threadId: string) => as(parent)('messages.members', { threadId }).then((r) => r.showNameParentWarning, (e: { code?: string }) => e.code)
    expect([await outcome(cancelledThread), await outcome(endedThread)]).toEqual([true, true])
  })
})

describe('messages.members showNameParentWarning: lesson series and student group sources that end or are removed', () => {
  it('a session cancelled by the coach keeps an active client in the series chat with the warning; an archived client is denied as before', async () => {
    const coach = await world()
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 8, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], endDate: addDays(todayIn('America/Los_Angeles'), 20) })
    const parent = await makeUser('Dana Cruz')
    const kid = await addKid(parent, 'Leo Cruz')
    await as(parent)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid.id] })
    const { threadId } = await as(coach)('messages.start', { offeringId: series.offering.id })
    expect(await warning(parent, threadId)).toBe(true)
    await as(coach)('sessions.cancel', { sessionId: series.sessionIds[0], reason: 'Rain' } as never)
    expect(await warning(parent, threadId)).toBe(true)
    await db.query(`UPDATE clients SET status = 'archived' WHERE player_id = $1`, [kid.id])
    await expect(as(parent)('messages.members', { threadId })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('a child removed from the student group by the coach is denied as before', async () => {
    const coach = await world()
    const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 8, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], endDate: addDays(todayIn('America/Los_Angeles'), 20) })
    const parent = await makeUser('Dana Cruz')
    const kid = await addKid(parent, 'Leo Cruz')
    await as(parent)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid.id] })
    const { groupId, threadId } = await as(coach)('groups.create', { name: 'Drill crew', playerIds: [kid.id] })
    expect(await warning(parent, threadId)).toBe(true)
    await as(coach)('groups.remove', { groupId, playerIds: [kid.id] })
    await expect(as(parent)('messages.members', { threadId })).rejects.toMatchObject({ code: 'not_found' })
  })
})
