import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, notificationsFor, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('messaging', () => {
  it('runs a series group thread for the coach and everyone booked, and texts coach broadcasts', async () => {
    const coach = await makeProvider()
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const [maya, sam, outsider] = await Promise.all([makeUser('Maya'), makeUser('Sam'), makeUser('Out')])
    await as(maya)('bookings.create', { sessionId })
    await as(sam)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    await as(coach)('messages.send', { threadId, body: 'Court 4 tonight — bring water' })
    expect(await notificationsFor(maya.userId)).toContain('message.broadcast')
    expect((await as(sam)('messages.threads', {}))[0]).toMatchObject({ title: 'Clinic', unread: 1, lastMessage: 'Court 4 tonight — bring water' })
    await as(sam)('messages.send', { threadId, body: 'See you there' })
    const read = await as(maya)('messages.read', { threadId })
    expect(read.messages.map((m) => [m.senderName, m.body])).toEqual([['Coach Alex', 'Court 4 tonight — bring water'], ['Sam', 'See you there']])
    expect((await as(maya)('messages.threads', {}))[0].unread).toBe(0)
    await expect(as(outsider)('messages.read', { threadId })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('keeps the group chat after the coach cancels, so the coach can still reach everyone', async () => {
    const coach = await makeProvider()
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const [maya, sam, left] = await Promise.all([makeUser('Maya'), makeUser('Sam'), makeUser('Lee')])
    await as(maya)('bookings.create', { sessionId })
    await as(sam)('bookings.create', { sessionId })
    const { booking } = await as(left)('bookings.create', { sessionId })
    await as(left)('bookings.cancel', { bookingId: booking.id })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    await as(coach)('sessions.cancel', { sessionId, reason: 'Rain' })
    await as(coach)('messages.send', { threadId, body: 'Sorry about today. Same time next week?' })
    expect((await as(maya)('messages.read', { threadId })).messages.map((m) => m.body)).toEqual(['Sorry about today. Same time next week?'])
    expect(await notificationsFor(sam.userId)).toContain('message.broadcast')
  })

  it('connects a coach and a junior’s parent directly — never the junior', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { audience: 'juniors' })
    const dave = await makeUser('Dave')
    const leo = await as(dave)('family.addJunior', { displayName: 'Leo', birthDate: '2015-02-02', guardianConsent: true, level: { tier: 'green_ball' } })
    await as(dave)('bookings.create', { sessionId, playerIds: [leo.id] })
    const { threadId } = await as(coach)('messages.start', { playerId: leo.id })
    expect((await db.query<{ user_id: string }>(`SELECT user_id FROM conversation_members WHERE conversation_id = $1 ORDER BY user_id`, [threadId])).map((r) => r.user_id).sort())
      .toEqual([coach.userId, dave.userId].sort())
    await as(coach)('messages.send', { threadId, body: 'Leo did great today' })
    expect((await as(dave)('messages.read', { threadId })).thread.title).toBe('Coach Alex · about Leo')
    expect((await as(coach)('messages.read', { threadId })).thread.title).toBe('Dave · about Leo')
    expect((await as(dave)('messages.start', { providerId: coach.providerId, aboutPlayerId: leo.id })).threadId).toBe(threadId)
    expect((await as(dave)('messages.start', { providerId: coach.providerId })).threadId).not.toBe(threadId)
  })

  it('lets anyone ask a coach a question, but only coaches open chats with their students', async () => {
    const coach = await makeProvider()
    const stranger = await makeUser('Stranger')
    const { threadId } = await as(stranger)('messages.start', { providerId: coach.providerId })
    expect((await as(stranger)('messages.threads', {}))[0]).toMatchObject({ id: threadId, question: true })
    await expect(as(stranger)('messages.start', { playerId: stranger.playerId })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(coach)('messages.start', { playerId: stranger.playerId })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('stops a removed student and their coach messaging each other until the student books again', async () => {
    const coach = await makeProvider()
    const { sessionIds: [first] } = await makeSeries(coach, { capacity: 4 })
    const { sessionIds: [second] } = await makeSeries(coach, { capacity: 4, startTime: '08:00' })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId: first })
    const { threadId } = await as(maya)('messages.start', { providerId: coach.providerId })
    await as(maya)('messages.send', { threadId, body: 'See you Tuesday' })
    await as(coach)('clients.update', { playerId: maya.playerId, status: 'archived' })
    await as(maya)('messages.send', { threadId, body: 'Still on for Tuesday?' })
    await as(maya)('bookings.cancel', { bookingId: booking.id })
    const studentReason = { code: 'forbidden', message: 'You can message Coach Alex again once you book with them.' }
    await expect(as(maya)('messages.send', { threadId, body: 'Hello?' })).rejects.toMatchObject(studentReason)
    await expect(as(maya)('messages.start', { providerId: coach.providerId })).rejects.toMatchObject(studentReason)
    const coachReason = { code: 'forbidden', message: 'Maya isn’t in your students anymore.' }
    await expect(as(coach)('messages.send', { threadId, body: 'Hi Maya' })).rejects.toMatchObject(coachReason)
    await expect(as(coach)('messages.start', { playerId: maya.playerId })).rejects.toMatchObject(coachReason)
    expect((await as(maya)('messages.read', { threadId })).thread.cantSend).toBe(studentReason.message)
    await expect(as(maya)('clients.join', { code: await inviteCode(coach) })).rejects.toMatchObject({ code: 'forbidden' })
    await as(maya)('bookings.create', { sessionId: second })
    await as(maya)('messages.send', { threadId, body: 'Booked again' })
    await as(coach)('messages.send', { threadId, body: 'Great' })
    expect((await as(coach)('messages.read', { threadId })).messages.map((m) => m.body)).toEqual(['See you Tuesday', 'Still on for Tuesday?', 'Booked again', 'Great'])
  })
})
