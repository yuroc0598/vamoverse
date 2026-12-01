import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const addKid = (parent: Actor, name: string, birthDate = '2014-03-03') =>
  as(parent)('family.addJunior', { displayName: name, birthDate, guardianConsent: true, level: { tier: 'green_ball' } })

async function freeCamp(coach: ProviderActor, title: string) {
  const start = daysFromToday(14)
  const detail = await as(coach)('events.create', {
    title, audience: 'all', methods: [], capacity: 10,
    schedule: { startDate: start, endDate: daysFromToday(18), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  const view = await as(coach)('events.get', { eventId: detail.event.id })
  return { eventId: detail.event.id, optionId: view.options[0].id }
}

async function family() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const code = await inviteCode(coach)
  const dave = await makeUser('Dave Chen')
  const [mia, leo] = [await addKid(dave, 'Mia'), await addKid(dave, 'Leo', '2017-05-05')]
  const maya = await makeUser('Maya Lopez')
  for (const [who, playerId] of [[dave, mia.id], [dave, leo.id], [maya, maya.playerId]] as const) await as(who)('clients.join', { code, playerId })
  return { coach, code, dave, mia, leo, maya }
}

describe('students list', () => {
  it('shows chips with counts and puts families together', async () => {
    const { coach, mia, maya } = await family()
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Tue/Thu Advanced', capacity: 6 })
    await as(maya)('bookings.create', { sessionId })
    const camp = await freeCamp(coach, 'Summer Camp 2026')
    const { groupId } = await as(coach)('groups.create', { name: 'Saturday drill crew', playerIds: [mia.id, maya.playerId] })
    const list = await as(coach)('students.list', {})
    expect(list.inviteUrl).toBe(`http://localhost:3000/p/alex-rivera?invite=${await inviteCode(coach)}`)
    expect(list.chips.map((c) => [c.label, c.count])).toEqual([
      ['All', 3], ['Not paid', 0], ['Tue/Thu Advanced', 1], ['Summer Camp 2026', 0], ['Saturday drill crew', 2], ['Juniors', 2], ['Adults', 1], ['Not back in 30+ days', 0],
    ])
    expect(list.bar).toBeNull()
    expect(list.families.map((f) => [f.title, f.parentName, f.students.map((s) => s.name)])).toEqual([
      ['Chen family', 'Dave Chen', ['Leo', 'Mia']], ['Maya Lopez', null, ['Maya Lopez']],
    ])
    expect(list.families[0].students[1]).toMatchObject({ junior: true, age: expect.any(Number), rating: 'Green ball' })
    const lessonChip = await as(coach)('students.list', { chip: `offering:${offering.id}` })
    expect(lessonChip.bar).toMatchObject({ message: { offeringId: offering.id }, invite: true, rename: false, delete: false })
    expect(lessonChip.families[0].students[0].nextText).toMatch(/^Next /)
    const groupChip = await as(coach)('students.list', { chip: `group:${groupId}` })
    expect(groupChip.bar).toMatchObject({ message: { groupId }, rename: true, delete: true, deleteConfirm: 'Saturday drill crew and its chat will be deleted. Nobody is removed from your students.' })
    expect((await as(coach)('students.list', { chip: 'juniors' })).bar!.message).toEqual({ playerIds: expect.arrayContaining([mia.id]) })
    expect((await as(coach)('students.list', { chip: `event:${camp.eventId}` })).families).toEqual([])
    await expect(as(coach)('students.list', { chip: 'nope' })).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('groups the coach makes', () => {
  it('renames, adds, removes and deletes, and the group chat follows', async () => {
    const { coach, dave, mia, leo, maya } = await family()
    const { groupId } = await as(coach)('groups.create', { name: 'Drill crew', playerIds: [maya.playerId] })
    const { threadId } = await as(coach)('messages.start', { groupId })
    expect((await as(maya)('messages.threads', {}))[0]).toMatchObject({ id: threadId, kind: 'group', mode: 'chat', title: 'Drill crew' })
    await as(coach)('groups.rename', { groupId, name: 'Saturday drill crew' })
    await as(coach)('groups.add', { groupId, playerIds: [mia.id, leo.id] })
    await as(coach)('messages.send', { threadId, body: 'Courts 3 and 4' })
    expect((await as(dave)('messages.threads', {}))[0]).toMatchObject({ id: threadId, title: 'Saturday drill crew', unread: 1 })
    expect((await as(dave)('messages.members', { threadId })).members.find((m) => m.name === 'Dave')).toMatchObject({ aboutText: 'Leo and Mia’s parent' })
    await as(maya)('messages.leave', { threadId })
    expect(await as(maya)('messages.threads', {})).toEqual([])
    await as(coach)('groups.add', { groupId, playerIds: [maya.playerId] })
    expect((await as(maya)('messages.threads', {}))[0].id).toBe(threadId)
    await as(coach)('groups.remove', { groupId, playerIds: [mia.id, leo.id] })
    await expect(as(dave)('messages.read', { threadId })).rejects.toMatchObject({ code: 'not_found' })
    await as(coach)('groups.delete', { groupId })
    expect(await db.query(`SELECT 1 FROM conversations WHERE id = $1`, [threadId])).toEqual([])
    await expect(as(coach)('groups.rename', { groupId, name: 'x' })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('only takes the coach’s own active students', async () => {
    const { coach } = await family()
    const stranger = await makeUser('Stranger')
    await expect(as(coach)('groups.create', { name: 'X', playerIds: [stranger.playerId] })).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('invite to a camp', () => {
  it('sends one notification per family with the kids picked, and skips anyone already signed up', async () => {
    const { coach, dave, mia, leo, maya } = await family()
    const camp = await freeCamp(coach, 'Winter Junior Camp')
    const result = await as(coach)('invites.send', { playerIds: [mia.id, leo.id, maya.playerId], eventId: camp.eventId })
    expect(result).toEqual({ sent: 2, skipped: [] })
    const [note] = await db.query<{ title: string; link: string; kind: string }>(`SELECT title, link, kind FROM notifications WHERE user_id = $1 AND kind = 'invite.event'`, [dave.userId])
    expect(note.title).toBe('Alex Rivera invited Leo and Mia to Winter Junior Camp')
    expect(note.link).toBe(`/e/${camp.eventId}?players=${leo.id},${mia.id}`)
    expect(await as(coach)('invites.send', { playerIds: [mia.id], eventId: camp.eventId })).toEqual({ sent: 0, skipped: [{ name: 'Mia', reason: 'Already invited today' }] })
    await as(maya)('events.register', { eventId: camp.eventId, optionId: camp.optionId, playerId: maya.playerId, photoConsent: true, waiver: null })
    expect((await as(coach)('invites.send', { playerIds: [maya.playerId], eventId: camp.eventId })).skipped).toEqual([{ name: 'Maya Lopez', reason: 'Already signed up' }])
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Group', audience: 'juniors', capacity: 8 })
    expect(await as(coach)('invites.send', { playerIds: [mia.id, leo.id], offeringId: offering.id })).toEqual({ sent: 1, skipped: [] })
    const [lesson] = await db.query<{ link: string }>(`SELECT link FROM notifications WHERE user_id = $1 AND kind = 'invite.offering'`, [dave.userId])
    expect(lesson.link).toBe(`/s/${sessionId}?players=${leo.id},${mia.id}`)
  })
})

describe('student page', () => {
  it('shows rating, history, groups, Book a lesson and what Remove means', async () => {
    const { coach, maya } = await family()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, repeatWeekdays: null })
    const { booking } = await as(maya)('bookings.create', { sessionId })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '1 hour' WHERE id = $1`, [sessionId])
    await db.query(`UPDATE bookings SET status = 'attended' WHERE id = $1`, [booking.id])
    await as(coach)('groups.create', { name: 'Drill crew', playerIds: [maya.playerId] })
    const page = await as(coach)('clients.get', { playerId: maya.playerId })
    expect(page).toMatchObject({
      rating: 'Intermediate', bookFor: { playerId: maya.playerId },
      groups: { title: 'Groups', rows: expect.arrayContaining([expect.objectContaining({ label: 'Drill crew' }), expect.objectContaining({ label: 'Clinic' })]) },
      history: { title: 'History', rows: [{ sessionId, title: 'Clinic', came: true, text: 'Came' }] },
      removeConfirm: 'Maya Lopez won’t show in your students. You can still message about lessons already booked. Maya Lopez comes back if they book again.',
    })
    await as(coach)('clients.remove', { playerId: maya.playerId })
    expect((await as(coach)('students.list', {})).families.map((f) => f.title)).toEqual(['Chen family'])
  })
})
