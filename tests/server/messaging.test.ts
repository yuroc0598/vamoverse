import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, notificationsFor, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('messaging', () => {
  it('runs a series group thread for the coach and everyone booked', async () => {
    const coach = await makeProvider()
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const [maya, sam, outsider] = await Promise.all([makeUser('Maya'), makeUser('Sam'), makeUser('Out')])
    await as(maya)('bookings.create', { sessionId })
    await as(sam)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    await as(coach)('messages.send', { threadId, body: 'Court 4 tonight — bring water' })
    expect(await notificationsFor(maya.userId)).toContain('message.new')
    expect((await as(sam)('messages.threads', {}))[0]).toMatchObject({ title: 'Clinic', unread: 1, lastMessage: 'Court 4 tonight — bring water' })
    await as(sam)('messages.send', { threadId, body: 'See you there' })
    const read = await as(maya)('messages.read', { threadId })
    expect(read.messages.map((m) => m.body)).toEqual(['Court 4 tonight — bring water', 'See you there'])
    expect(read.messages.map((m) => m.senderName)).toEqual(['Coach Alex', expect.not.stringMatching(/Sam/)])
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
    const bodies = (await as(maya)('messages.read', { threadId })).messages.map((m) => m.body)
    expect(bodies).toHaveLength(2)
    expect(bodies[0]).toMatch(/^Coach cancelled ((Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)|(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d{1,2})’s Clinic\.$/)
    expect(bodies[1]).toBe('Sorry about today. Same time next week?')
    expect((await as(left)('messages.read', { threadId }).catch(() => ({ messages: [] }))).messages.filter((m) => m.update)).toEqual([])
    expect(await notificationsFor(sam.userId)).toContain('message.new')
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
    expect((await as(dave)('messages.read', { threadId })).thread.title).toBe('Coach Alex')
    expect((await as(coach)('messages.read', { threadId })).thread.title).toBe('Dave')
    expect((await as(dave)('messages.start', { providerId: coach.providerId })).threadId).toBe(threadId)
  })

  it('refuses a 1:1 without a connection, and only coaches open chats with their students', async () => {
    const coach = await makeProvider()
    const stranger = await makeUser('Stranger')
    await expect(as(stranger)('messages.start', { providerId: coach.providerId })).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'not_connected' } })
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
    const coachReason = { code: 'forbidden', message: 'Maya isn’t on your client list anymore.' }
    await expect(as(coach)('messages.send', { threadId, body: 'Hi Maya' })).rejects.toMatchObject(coachReason)
    await expect(as(coach)('messages.start', { playerId: maya.playerId })).rejects.toMatchObject(coachReason)
    expect((await as(maya)('messages.read', { threadId })).thread.cantSend).toBe(studentReason.message)
    await expect(as(maya)('clients.join', { code: await inviteCode(coach) })).rejects.toMatchObject({ code: 'forbidden' })
    await as(maya)('bookings.create', { sessionId: second })
    await as(maya)('messages.send', { threadId, body: 'Booked again' })
    await as(coach)('messages.send', { threadId, body: 'Great' })
    const bodies = (await as(coach)('messages.read', { threadId })).messages.map((m) => m.body)
    expect(bodies.slice(0, 2)).toEqual(['See you Tuesday', 'Still on for Tuesday?'])
    expect(bodies.slice(-2)).toEqual(['Booked again', 'Great'])
    // The re-book posts a booking_confirmed update (date varies with the fixture clock).
    expect(bodies).toContainEqual(expect.stringContaining('Maya booked Clinic for '))
  })
})
