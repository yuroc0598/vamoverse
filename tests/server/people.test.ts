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
  const detail = await as(coach)('events.create', {
    title, audience: 'all', methods: [], capacity: 10,
    schedule: { startDate: daysFromToday(14), endDate: daysFromToday(18), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  const view = await as(coach)('events.get', { eventId: detail.event.id })
  return { eventId: detail.event.id as string, optionId: view.options[0].id }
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

describe('person page', () => {
  it('shows rating, coming up, history, notes, Book a lesson and what Remove means', async () => {
    const { coach, maya } = await family()
    const { sessionIds: [pastId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, repeatWeekdays: null })
    const { booking } = await as(maya)('bookings.create', { sessionId: pastId })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '1 hour' WHERE id = $1`, [pastId])
    await db.query(`UPDATE bookings SET status = 'attended' WHERE id = $1`, [booking.id])
    const { sessionIds: [nextId] } = await makeSeries(coach, { title: 'Drills', capacity: 4, repeatWeekdays: null, startTime: '08:00' })
    await as(maya)('bookings.create', { sessionId: nextId })
    await as(coach)('clients.update', { playerId: maya.playerId, notes: 'Works on her backhand' })
    const page = await as(coach)('people.get', { playerId: maya.playerId })
    expect(page).toMatchObject({
      playerName: 'Maya Lopez', family: [{ playerId: maya.playerId, name: 'Maya Lopez' }], paid: { notPaidCents: 0, text: 'All paid' }, rating: 'Intermediate', notes: 'Works on her backhand', bookFor: { playerId: maya.playerId }, threadTarget: { playerId: maya.playerId },
      comingUp: { title: 'Coming up', rows: [{ title: 'Drills', sessionId: nextId, statusText: 'Booked' }] },
      history: { title: 'History', rows: [{ sessionId: pastId, title: 'Clinic', came: true, text: 'Came' }] },
      removeConfirm: 'Maya Lopez won’t show in your chats and groups. You can still message about lessons already booked. Maya Lopez comes back if they book again.',
    })
    expect(page).not.toHaveProperty('notPaid')
    expect(page.progress).toMatchObject({ title: 'Progress', canSetLevel: true })
    expect(page.progress!.axes.map((x) => x.label)).toEqual(['Forehand', 'Backhand', 'Serve', 'Return', 'Volley', 'Footwork', 'Strategy', 'Mental'])
    const stranger = await makeUser('Stranger')
    await expect(as(coach)('people.get', { playerId: stranger.playerId })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('shows the invite link and people who haven’t joined yet on the invite page', async () => {
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('clients.import', { contacts: [{ name: 'Sam Lee', phone: '(415) 555-0199' }] })
    const page = await as(coach)('invites.page', {})
    expect(page.inviteUrl).toBe(`http://localhost:3000/p/alex-rivera?invite=${await inviteCode(coach)}`)
    expect(page.pending.map((p) => p.name)).toEqual(['Sam Lee'])
  })
})

describe('groups the coach makes', () => {
  it('creates the group chat, renames, adds, removes and deletes', async () => {
    const { coach, dave, mia, leo, maya } = await family()
    const { groupId, threadId } = await as(coach)('groups.create', { name: 'Drill crew', playerIds: [maya.playerId] })
    expect((await as(maya)('messages.threads', {})).find((t) => t.id === threadId)).toMatchObject({ kind: 'group', mode: 'chat', title: 'Drill crew', past: false })
    await as(coach)('groups.rename', { groupId, name: 'Saturday drill crew' })
    await as(coach)('groups.add', { groupId, playerIds: [mia.id, leo.id] })
    await as(coach)('messages.send', { threadId, body: 'Courts 3 and 4' })
    expect((await as(dave)('messages.threads', {})).find((t) => t.id === threadId)).toMatchObject({ title: 'Saturday drill crew', unread: 1 })
    await as(maya)('messages.leave', { threadId })
    expect((await as(maya)('messages.threads', {})).find((t) => t.id === threadId)).toBeUndefined()
    await as(coach)('groups.add', { groupId, playerIds: [maya.playerId] })
    expect((await as(maya)('messages.threads', {})).find((t) => t.id === threadId)).toBeDefined()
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

describe('invite to a camp or lesson group', () => {
  it('sends one notification per family with the kids picked, and skips anyone already signed up', async () => {
    const { coach, dave, mia, leo, maya } = await family()
    const camp = await freeCamp(coach, 'Winter Junior Camp')
    expect(await as(coach)('invites.send', { playerIds: [mia.id, leo.id, maya.playerId], eventId: camp.eventId })).toEqual({ sent: 2, skipped: [] })
    const [note] = await db.query<{ title: string; link: string }>(`SELECT title, link FROM notifications WHERE user_id = $1 AND kind = 'invite.event'`, [dave.userId])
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
