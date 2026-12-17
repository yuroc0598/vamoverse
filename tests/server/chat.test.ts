import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, tx } from '@/server/db'
import { postSystemMessage } from '@/server/modules/messaging/system'
import { parseDayTime } from '@/server/modules/messaging/book-draft'
import { unreadCount } from '@/server/modules/messaging/messages'
import { requireNotBlocked } from '@/server/modules/clients/blocks'
import { ALIAS_ADJECTIVES, ALIAS_NOUNS } from '@/server/modules/messaging/aliases'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeSeries, makeUser, notificationsFor, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(async () => { vi.stubEnv('VAMO_REPORT_V3', '0'); await resetDb() })
afterEach(() => { vi.unstubAllEnvs() })

const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

const ALIAS = new RegExp(`^(${ALIAS_ADJECTIVES.join('|')}) (${ALIAS_NOUNS.join('|')})$`)

async function juniorGroup(coach: ProviderActor, capacity = 8) {
  await verifySafety(coach)
  return makeSeries(coach, { title: 'Junior Group', audience: 'juniors', capacity, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], endDate: addDays(todayIn('America/Los_Angeles'), 20) })
}

async function freeCamp(coach: ProviderActor, title: string, capacity = 10) {
  const start = addDays(todayIn('America/Los_Angeles'), 14)
  const detail = await as(coach)('events.create', {
    title, audience: 'adults', methods: [], capacity,
    schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
  } as never)
  await as(coach)('events.publish', { eventId: detail.event.id })
  return { eventId: detail.event.id as string, optionId: (await as(coach)('events.get', { eventId: detail.event.id })).options[0].id }
}

describe('one chat per family', () => {
  it('is created at the first 1:1 booking with one line, and group bookings never create one', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Chen')
    const [mia, leo] = [await addKid(dave, 'Mia'), await addKid(dave, 'Leo')]
    const { sessionIds: [privateId] } = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, audience: 'juniors' })
    const { sessionIds: [groupId] } = await makeSeries(coach, { title: 'Junior Group', audience: 'juniors', capacity: 8, startTime: '09:00' })
    const group = await as(dave)('bookings.create', { sessionId: groupId, playerIds: [leo.id] })
    await tx((t) => postSystemMessage(t, { kind: 'booked', bookingIds: group.bookings.map((b) => b.id) }))
    expect((await as(dave)('messages.threads', {})).map((t) => t.kind)).toEqual(['offering'])
    const lesson = await as(dave)('bookings.create', { sessionId: privateId, playerIds: [mia.id] })
    await tx((t) => postSystemMessage(t, { kind: 'booked', bookingIds: lesson.bookings.map((b) => b.id) }))
    await tx((t) => postSystemMessage(t, { kind: 'booked', bookingIds: lesson.bookings.map((b) => b.id) }))
    const direct = (await as(dave)('messages.threads', {})).find((t) => t.kind === 'direct')!
    expect(direct).toMatchObject({ title: 'Alex Rivera', unread: 0 })
    const read = await as(dave)('messages.read', { threadId: direct.id })
    expect(read.messages).toHaveLength(1)
    expect(read.messages[0]).toMatchObject({ kind: 'system', system: { kind: 'booked' }, senderName: '' })
    expect(read.messages[0].body).toMatch(/^Mia booked a private lesson with Alex for [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2} at 6 PM$/)
    expect((await as(coach)('messages.start', { playerId: leo.id })).threadId).toBe(direct.id)
    const coachView = await as(coach)('messages.read', { threadId: direct.id })
    expect(coachView.thread).toMatchObject({ title: 'Dave Chen', people: [{ name: 'Leo' }, { name: 'Mia' }], bookThemIn: { players: [{ name: 'Leo' }, { name: 'Mia' }] } })
  })

  it('is created when someone joins through the coach’s invite link, with one line', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Chen')
    const [mia, leo] = [await addKid(dave, 'Mia'), await addKid(dave, 'Leo')]
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: mia.id })
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    const [thread] = await as(coach)('messages.threads', {})
    expect(thread).toMatchObject({ kind: 'direct', title: 'Dave Chen' })
    expect((await as(coach)('messages.read', { threadId: thread.id })).messages.map((m) => m.body)).toEqual(['Dave joined through Alex’s link'])
    expect(await as(coach)('messages.contacts', {})).toMatchObject({ students: [{ label: 'Dave Chen · Leo, Mia' }] })
  })

  it('opens the family chat from a camp sign-up', async () => {
    const coach = await makeProvider('Alex Rivera')
    const camp = await freeCamp(coach, 'Camp')
    const maya = await makeUser('Maya')
    const { registration } = await as(maya)('events.register', { eventId: camp.eventId, optionId: camp.optionId, playerId: maya.playerId, photoConsent: true, waiver: null })
    const { threadId } = await as(coach)('messages.start', { registrationId: registration.id })
    expect(threadId).toBe((await as(maya)('messages.start', { providerId: coach.providerId })).threadId)
  })
})

describe('1:1s need a connection', () => {
  it('refuses a 1:1 with a coach you aren’t connected with, and opens one once you book', async () => {
    const coach = await makeProvider('Alex Rivera')
    const emma = await makeUser('Emma')
    await expect(as(emma)('messages.start', { providerId: coach.providerId })).rejects.toMatchObject({ code: 'forbidden', message: 'Connect with Alex Rivera first.', details: { reason: 'not_connected' } })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    await as(emma)('bookings.create', { sessionId })
    const { threadId } = await as(emma)('messages.start', { providerId: coach.providerId })
    const directs = async (who: Actor) => (await as(who)('messages.threads', {})).filter((t) => t.kind === 'direct')
    expect(await directs(emma)).toEqual([])
    expect(await directs(coach)).toEqual([])
    await as(emma)('messages.send', { threadId, body: 'Hi, see alexrivera.com?' })
    expect((await directs(emma)).map((t) => t.id)).toEqual([threadId])
    expect((await directs(coach))[0]).toMatchObject({ id: threadId, title: 'Emma' })
    expect((await directs(coach))[0]).not.toHaveProperty('question')
  })

  it('lets the coach report without blocking, and block separately; a blocked person can’t message, join or book, and Unblock undoes it', async () => {
    const coach = await makeProvider('Alex Rivera')
    const spam = await makeUser('Spam')
    await as(spam)('clients.join', { code: await inviteCode(coach) })
    const { threadId } = await as(spam)('messages.start', { providerId: coach.providerId })
    await as(spam)('messages.send', { threadId, body: 'buy now' })
    expect(await as(coach)('messages.report', { threadId, reason: 'Selling things' })).toEqual({ reported: true, blocked: false })
    expect(await db.query(`SELECT reason FROM message_reports`)).toEqual([{ reason: 'Selling things' }])
    expect(await db.query(`SELECT 1 FROM provider_blocks`)).toEqual([])
    expect(await db.query(`SELECT 1 FROM user_blocks`)).toEqual([])
    await as(spam)('messages.send', { threadId, body: 'still here' })
    expect(await as(coach)('messages.block', { threadId })).toEqual({ blocked: true })
    const neutral = { code: 'forbidden', message: 'This isn’t available right now.' }
    await expect(as(spam)('messages.send', { threadId, body: 'hello?' })).rejects.toMatchObject({ code: 'forbidden', message: 'You can’t message Alex Rivera.' })
    await expect(as(spam)('messages.start', { providerId: coach.providerId })).rejects.toMatchObject({ code: 'forbidden', message: 'This isn’t available right now.', details: { reason: 'blocked_pair' } })
    await expect(as(spam)('clients.join', { code: await inviteCode(coach) })).rejects.toMatchObject(neutral)
    await expect(requireNotBlocked(db, coach.providerId, spam.userId)).rejects.toMatchObject(neutral)
    expect((await as(coach)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, cantSend: 'You blocked Spam. You can’t message, book or invite each other.', canBlock: true, iBlocked: true })
    await as(coach)('messages.unblock', { threadId })
    await as(spam)('messages.send', { threadId, body: 'sorry' })
  })
})

describe('swipe actions on the chat list', () => {
  async function setup() {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, repeatWeekdays: null })
    const { offering: past, sessionIds: [pastSession] } = await makeSeries(coach, { title: 'Old Clinic', capacity: 4, repeatWeekdays: null, startTime: '08:00' })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId })
    const old = await as(maya)('bookings.create', { sessionId: pastSession })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1`, [pastSession])
    await db.query(`UPDATE bookings SET status = 'attended' WHERE id = $1`, [old.booking.id])
    const { threadId: direct } = await as(maya)('messages.start', { providerId: coach.providerId })
    await as(maya)('messages.send', { threadId: direct, body: 'Hi' })
    const group = (await as(coach)('messages.start', { offeringId: offering.id })).threadId
    const pastGroup = (await as(coach)('messages.start', { offeringId: past.id })).threadId
    return { coach, maya, direct, group, pastGroup }
  }
  const row = async (who: Actor, id: string) => (await as(who)('messages.threads', {})).find((t) => t.id === id)

  it('tells each row its swipe-left action: Delete everywhere; muting lives in thread settings, not the swipe', async () => {
    const { coach, maya, direct, group, pastGroup } = await setup()
    expect([(await row(maya, direct))?.swipeLeft, (await row(maya, group))?.swipeLeft, (await row(maya, pastGroup))?.swipeLeft]).toEqual(['delete', 'delete', 'delete'])
    await as(maya)('messages.mute', { threadId: group, muted: true })
    expect((await row(maya, group))?.swipeLeft).toBe('delete')
    expect((await row(coach, direct))?.swipeLeft).toBe('delete')
  })

  it('marks a chat unread for you only, keeps it unread across reloads and in the badge, and clears it on open or Read', async () => {
    const { coach, maya, direct } = await setup()
    await as(coach)('messages.read', { threadId: direct })
    await as(coach)('messages.markUnread', { threadId: direct, unread: true })
    expect((await row(coach, direct))?.unread).toBe(1)
    expect((await row(coach, direct))?.unread).toBe(1)
    expect(await unreadCount(db, coach.userId)).toBe(1)
    expect((await row(maya, direct))?.unread).toBe(0)
    await as(coach)('messages.read', { threadId: direct })
    expect((await row(coach, direct))?.unread).toBe(0)
    expect(await unreadCount(db, coach.userId)).toBe(0)
    await as(coach)('messages.markUnread', { threadId: direct, unread: true })
    await as(coach)('messages.markUnread', { threadId: direct, unread: false })
    expect((await row(coach, direct))?.unread).toBe(0)
    await as(maya)('messages.send', { threadId: direct, body: 'Still on?' })
    await as(coach)('messages.markUnread', { threadId: direct, unread: false })
    expect(await unreadCount(db, coach.userId)).toBe(0)
  })

  it('hides a 1:1 for you only until a new message arrives, a system line included', async () => {
    const { coach, maya, direct } = await setup()
    await as(coach)('messages.hide', { threadId: direct })
    expect(await row(coach, direct)).toBeUndefined()
    expect(await row(maya, direct)).toBeDefined()
    await as(maya)('messages.send', { threadId: direct, body: 'Hello again' })
    expect(await row(coach, direct)).toMatchObject({ unread: 1, lastMessage: 'Hello again' })
    await as(maya)('messages.hide', { threadId: direct })
    expect(await row(maya, direct)).toBeUndefined()
    await db.query(`INSERT INTO messages (id, conversation_id, kind, system_kind, body) VALUES ('msg_sys', $1, 'system', 'booked', 'Maya booked')`, [direct])
    expect(await row(maya, direct)).toBeDefined()
  })

  it('hides an active group for you only, keeps your mute, and brings it back only for you on a new message', async () => {
    const { coach, maya, group, pastGroup } = await setup()
    await as(maya)('messages.mute', { threadId: group, muted: true })
    await as(maya)('messages.hide', { threadId: group })
    expect(await row(maya, group)).toBeUndefined()
    expect(await row(coach, group)).toBeDefined()
    expect((await db.query(`SELECT muted_at FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`, [group, maya.userId]))[0].muted_at).not.toBeNull()
    await as(maya)('messages.hide', { threadId: pastGroup })
    expect(await row(maya, pastGroup)).toBeUndefined()
    await as(coach)('messages.send', { threadId: group, body: 'Back again' })
    expect(await row(maya, group)).toMatchObject({ muted: true, lastMessage: 'Back again' })
    expect(await row(maya, pastGroup)).toBeUndefined()
  })

  it('keeps a hidden group hidden when it gains lessons again; only a new message brings it back', async () => {
    const { coach, maya, group, pastGroup } = await setup()
    await as(maya)('messages.hide', { threadId: group })
    await as(maya)('messages.hide', { threadId: pastGroup })
    expect(await row(maya, pastGroup)).toBeUndefined()
    await db.query(`UPDATE sessions SET starts_at = now() + interval '2 days', ends_at = now() + interval '2 days' + interval '1 hour'
      WHERE offering_id = (SELECT offering_id FROM conversations WHERE id = $1)`, [pastGroup])
    expect(await row(maya, pastGroup)).toBeUndefined()
    expect(await row(maya, group)).toBeUndefined()
    await as(coach)('messages.send', { threadId: pastGroup, body: 'New dates' })
    expect(await row(maya, pastGroup)).toMatchObject({ past: false, swipeLeft: 'delete' })
    expect(await row(maya, group)).toBeUndefined()
  })
})

describe('blocking', () => {
  const statusOf = async (table: 'bookings' | 'event_registrations', id: string) =>
    (await db.query<{ status: string }>(`SELECT status FROM ${table} WHERE id = $1`, [id]))[0].status

  it('cancels the family’s waitlist spots, card holds and camp waitlist with the coach, and an opening spot goes to the next family', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    const { sessionIds: [full] } = await makeSeries(coach, { title: 'Clinic', capacity: 1, repeatWeekdays: null })
    const { sessionIds: [card] } = await makeSeries(coach, { title: 'Card Clinic', capacity: 4, methods: ['card'], priceCents: 4000, repeatWeekdays: null, startTime: '08:00' })
    const camp = await freeCamp(coach, 'Camp', 1)
    const [maya, dana, sam] = [await makeUser('Maya'), await makeUser('Dana'), await makeUser('Sam')]
    const mine = await as(maya)('bookings.create', { sessionId: full })
    const waiting = await as(dana)('bookings.create', { sessionId: full })
    const samWaiting = await as(sam)('bookings.create', { sessionId: full })
    const held = await as(dana)('bookings.create', { sessionId: card })
    await as(maya)('events.register', { eventId: camp.eventId, optionId: camp.optionId, playerId: maya.playerId, photoConsent: true, waiver: null })
    const { registration } = await as(dana)('events.register', { eventId: camp.eventId, optionId: camp.optionId, playerId: dana.playerId, photoConsent: true, waiver: null })
    expect([waiting.booking.status, held.booking.status, await statusOf('event_registrations', registration.id)]).toEqual(['waitlisted', 'held', 'waitlisted'])
    const { threadId } = await as(dana)('messages.start', { providerId: coach.providerId })
    await as(dana)('messages.send', { threadId, body: 'Hi' })
    await as(coach)('messages.block', { threadId })
    expect([await statusOf('bookings', waiting.booking.id), await statusOf('bookings', held.booking.id), await statusOf('event_registrations', registration.id)])
      .toEqual(['cancelled', 'cancelled', 'cancelled'])
    expect(await db.query(`SELECT status FROM payments WHERE booking_id = $1 AND status IN ('pending', 'requires_action')`, [held.booking.id])).toEqual([])
    await as(maya)('bookings.cancel', { bookingId: mine.booking.id })
    expect(await statusOf('bookings', samWaiting.booking.id)).toBe('confirmed')
    expect(await statusOf('bookings', waiting.booking.id)).toBe('cancelled')
  })

  it('never gives a blocked family a spot that opens, in a lesson or a camp', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [full] } = await makeSeries(coach, { title: 'Clinic', capacity: 1, repeatWeekdays: null })
    const camp = await freeCamp(coach, 'Camp', 1)
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    const mine = await as(maya)('bookings.create', { sessionId: full })
    const waiting = await as(dana)('bookings.create', { sessionId: full })
    const { registration: mayaReg } = await as(maya)('events.register', { eventId: camp.eventId, optionId: camp.optionId, playerId: maya.playerId, photoConsent: true, waiver: null })
    const { registration } = await as(dana)('events.register', { eventId: camp.eventId, optionId: camp.optionId, playerId: dana.playerId, photoConsent: true, waiver: null })
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, dana.userId])
    await as(maya)('bookings.cancel', { bookingId: mine.booking.id })
    await as(maya)('events.cancelRegistration', { registrationId: mayaReg.id })
    expect([await statusOf('bookings', waiting.booking.id), await statusOf('event_registrations', registration.id)]).toEqual(['waitlisted', 'waitlisted'])
  })

  it('user-user block writes user_blocks, locks the thread for both sides, and unblock restores', async () => {
    const [abe, beth] = [await makeUser('Abe', { onboard: true }), await makeUser('Beth', { onboard: true })]
    const { requestId } = await as(abe)('connections.request', { userId: beth.userId })
    await as(beth)('connections.accept', { requestId })
    const { threadId } = await as(abe)('messages.start', { userId: beth.userId })
    await as(abe)('messages.send', { threadId, body: 'hi' })
    await as(abe)('messages.block', { threadId })
    expect(await db.query(`SELECT blocker_user_id AS b, blocked_user_id AS d FROM user_blocks`))
      .toEqual([{ b: abe.userId, d: beth.userId }])
    await expect(as(beth)('messages.send', { threadId, body: 'yo' })).rejects.toMatchObject({ code: 'forbidden' })
    expect((await as(abe)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, cantSend: 'You blocked Beth. You can’t message, book or invite each other.' })
    expect((await as(beth)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, cantSend: 'You can’t message Abe.' })
    await as(abe)('messages.unblock', { threadId })
    expect(await db.query(`SELECT 1 FROM user_blocks`)).toEqual([])
    await as(beth)('messages.send', { threadId, body: 'back' })
  })
})

describe('groups', () => {
  it('appear for everyone booked without the coach opening them, and move to Past when the lessons end', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Adult Clinic', capacity: 4, repeatWeekdays: null })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId })
    const [thread] = await as(maya)('messages.threads', {})
    expect(thread).toMatchObject({ kind: 'offering', title: 'Adult Clinic', mode: 'chat', past: false, subtitle: expect.stringMatching(/^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2}$/) })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '40 days', ends_at = now() - interval '40 days' + interval '1 hour' WHERE id = $1`, [sessionId])
    await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = $1`, [sessionId])
    expect((await as(maya)('messages.threads', {}))[0]).toMatchObject({ id: thread.id, past: true })
    expect((await as(coach)('messages.threads', {}))[0]).toMatchObject({ id: thread.id, past: true })
  })

  it('makes junior groups announcements: parents reply privately, and it changes only when the coach switches it', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [sessionId] } = await juniorGroup(coach, 14)
    const dave = await makeUser('Dave')
    await as(dave)('bookings.create', { sessionId, playerIds: [(await addKid(dave, 'Leo')).id] })
    const { threadId } = await as(coach)('messages.start', { sessionId: sessionId })
    expect((await as(dave)('messages.read', { threadId })).thread).toMatchObject({
      subtitle: expect.stringMatching(/^6 PM · 1 kid$/), mode: 'announcement', cantSend: 'Only Alex Rivera can post here. Your reply goes to them privately.', replyPrivately: { providerId: coach.providerId },
    })
    for (let i = 0; i < 10; i++) {
      const parent = await makeUser(`Parent ${i}`)
      await as(parent)('bookings.create', { sessionId, playerIds: [(await addKid(parent, `Kid ${i}`)).id] })
    }
    expect((await as(dave)('messages.read', { threadId })).thread.mode).toBe('announcement')
    await as(coach)('messages.setMode', { threadId, mode: 'chat' })
    await as(dave)('messages.send', { threadId, body: 'Can anyone drive Tuesday?' })
    expect(await as(dave)('messages.members', { threadId })).toMatchObject({ canLeave: false, leaveReason: 'You can leave once you’re not booked in it.' })
    await expect(as(dave)('messages.leave', { threadId })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('shows other families as made-up names, never real names or kids, unless they turn on Show your name', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [sessionId] } = await juniorGroup(coach)
    const [dave, ana] = [await makeUser('Dave Chen'), await makeUser('Ana Ruiz')]
    await as(dave)('bookings.create', { sessionId, playerIds: [(await addKid(dave, 'Mia Chen')).id] })
    await as(ana)('bookings.create', { sessionId, playerIds: [(await addKid(ana, 'Zoe Ruiz')).id] })
    const { threadId } = await as(coach)('messages.start', { sessionId: sessionId })
    await as(coach)('messages.setMode', { threadId, mode: 'chat' })
    await as(dave)('messages.send', { threadId, body: 'Hi everyone' })
    await as(coach)('messages.send', { threadId, body: 'Welcome' })
    const anaView = await as(ana)('messages.read', { threadId })
    const daveAlias = anaView.messages[0].senderName
    expect(daveAlias).toMatch(ALIAS)
    expect(anaView.messages[0].senderPhotoUrl).toBeNull()
    expect(anaView.messages[1].senderName).toBe('Alex Rivera')
    expect((await as(ana)('messages.read', { threadId })).messages[0].senderName).toBe(daveAlias)
    expect((await as(coach)('messages.read', { threadId })).messages[0].senderName).toBe('Dave Chen')
    const members = await as(ana)('messages.members', { threadId })
    expect(members.members[0]).toMatchObject({ label: 'Alex Rivera', coach: true })
    expect(members.members.slice(1).map((m) => [m.label, m.me])).toEqual(expect.arrayContaining([[expect.stringMatching(ALIAS), false], ['Ana Ruiz', true]]))
    expect(members.members).toHaveLength(3)
    expect(JSON.stringify(members)).not.toMatch(/Mia|Zoe|Dave/)
    const coachMembers = await as(coach)('messages.members', { threadId })
    expect(coachMembers.members.find((m) => m.label === 'Dave Chen')).toMatchObject({ players: [{ name: 'Mia Chen' }] })
    const [note] = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'message.new' ORDER BY created_at LIMIT 1`, [ana.userId])
    expect(note.title.startsWith(`${daveAlias} in Junior Group · `)).toBe(true)
    await as(dave)('messages.setShowName', { threadId, show: true })
    expect((await as(ana)('messages.read', { threadId })).messages[0].senderName).toBe('Dave Chen')
    expect((await as(dave)('messages.members', { threadId })).showName).toBe(true)
  })

  it('drops a removed student from the group chat unless they still have a lesson booked in it, and keeps blocked people out', async () => {
    const coach = await makeProvider()
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const [maya, sam, dana] = [await makeUser('Maya'), await makeUser('Sam'), await makeUser('Dana')]
    await as(maya)('bookings.create', { sessionId })
    const { booking } = await as(sam)('bookings.create', { sessionId })
    await as(dana)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    await as(coach)('messages.block', { threadId: (await as(coach)('messages.start', { playerId: dana.playerId })).threadId })
    await expect(as(dana)('messages.send', { threadId, body: 'hi all' })).rejects.toMatchObject({ code: 'not_found' })
    await as(coach)('clients.update', { playerId: sam.playerId, status: 'archived' })
    await as(sam)('messages.send', { threadId, body: 'Still coming' })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1`, [sessionId])
    await db.query(`UPDATE bookings SET status = 'attended' WHERE id = $1`, [booking.id])
    await expect(as(sam)('messages.read', { threadId })).rejects.toMatchObject({ code: 'not_found' })
    await as(maya)('messages.read', { threadId })
  })

  it('keeps families in a cancelled camp’s chat so the coach can reach them', async () => {
    const coach = await makeProvider('Alex Rivera')
    const camp = await freeCamp(coach, 'Camp')
    const maya = await makeUser('Maya')
    await as(maya)('events.register', { eventId: camp.eventId, optionId: camp.optionId, playerId: maya.playerId, photoConsent: true, waiver: null })
    const { threadId } = await as(coach)('messages.start', { eventId: camp.eventId })
    await as(coach)('clients.update', { playerId: maya.playerId, status: 'archived' })
    await as(coach)('events.cancel', { eventId: camp.eventId, reason: 'Rain all week' })
    await as(coach)('messages.send', { threadId, body: 'Refunds are on the way' })
    expect((await as(maya)('messages.read', { threadId })).messages.map((m) => m.body)).toEqual(['Refunds are on the way'])
    expect((await as(maya)('messages.threads', {})).find((t) => t.id === threadId)!.past).toBe(true)
  })
})

describe('mute, unread and pushes', () => {
  it('pushes every message unless muted; muted chats don’t count toward the badge; texts only announcements', async () => {
    const coach = await makeProvider()
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { playerId: maya.playerId })
    await as(coach)('messages.send', { threadId, body: 'One' })
    await as(coach)('messages.send', { threadId, body: 'Two' })
    expect((await notificationsFor(maya.userId)).filter((k) => k === 'message.new')).toHaveLength(2)
    expect(await unreadCount(db, maya.userId)).toBe(2)
    await as(maya)('messages.mute', { threadId, muted: true })
    expect(await unreadCount(db, maya.userId)).toBe(0)
    await as(coach)('messages.send', { threadId, body: 'Three' })
    expect((await notificationsFor(maya.userId)).filter((k) => k === 'message.new')).toHaveLength(2)
    const group = (await as(coach)('messages.start', { offeringId: offering.id })).threadId
    await as(coach)('messages.send', { threadId: group, body: 'Chat post' })
    expect(await notificationsFor(maya.userId)).not.toContain('message.broadcast')
    await as(coach)('messages.setMode', { threadId: group, mode: 'announcement' })
    await as(coach)('messages.send', { threadId: group, body: 'Announcement' })
    expect(await notificationsFor(maya.userId)).toContain('message.broadcast')
  })
})

describe('search in Chat', () => {
  it('lets the coach find a family that is only in a group, and never shows other families to a parent', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await juniorGroup(coach)
    const [dave, ana] = [await makeUser('Dave Chen'), await makeUser('Ana Ruiz')]
    await as(dave)('bookings.create', { sessionId, playerIds: [(await addKid(dave, 'Mia')).id] })
    const zoe = await addKid(ana, 'Zoe')
    await as(ana)('bookings.create', { sessionId, playerIds: [zoe.id] })
    expect((await as(coach)('messages.search', { q: 'zoe' })).people).toEqual([{ name: 'Ana Ruiz · Zoe', username: ana.username, playerId: zoe.id, target: { playerId: zoe.id }, area: null, ntrp: null, utr: null, roleLabel: 'Student' }])
    expect((await as(coach)('messages.search', { q: 'junior' })).threads.map((t) => t.title)).toEqual([expect.stringMatching(/^Junior Group · /)])
    expect((await as(dave)('messages.search', { q: 'ana' })).people).toEqual([])
    expect((await as(dave)('messages.search', { q: 'alex' })).people).toEqual([{ name: 'Alex Rivera', username: coach.username, playerId: null, target: { providerId: coach.providerId }, area: null, ntrp: null, utr: null, roleLabel: 'Coach' }])
  })
})

describe('Book them in', () => {
  it('reads a day and time from a chat message', () => {
    const today = '2026-12-01'
    const sat = addDays(today, (6 - weekdayOf(today) + 7) % 7 || 7)
    expect(parseDayTime('can we do Sat 9?', today)).toEqual({ date: sat, startTime: '09:00' })
    expect(parseDayTime('Thursday at 5:30 works', today)).toEqual({ date: '2026-12-03', startTime: '17:30' })
    expect(parseDayTime('tomorrow 4pm?', today)).toEqual({ date: '2026-12-02', startTime: '16:00' })
    expect(parseDayTime('Dec 6 at 10am', today)).toEqual({ date: '2026-12-06', startTime: '10:00' })
    expect(parseDayTime('free on Friday', today)).toEqual({ date: '2026-12-04', startTime: null })
    expect(parseDayTime('I have 3 kids', today)).toBeNull()
    expect(parseDayTime('tonight 7?', today)).toEqual({ date: today, startTime: '19:00' })
    expect(parseDayTime('Sat after school, 3 or 4', today)!.startTime).toBe('15:00')
    expect(parseDayTime('My 2 kids are free Sat evening', today)!.startTime).toBeNull()
    expect(parseDayTime('Mon works, she finishes school at 3', today)!.startTime).toBe('15:00')
  })

  it('pre-fills the family’s players and the time from the chat', async () => {
    const coach = await makeProvider()
    const emma = await makeUser('Emma')
    await as(emma)('clients.join', { code: await inviteCode(coach) })
    const { threadId } = await as(emma)('messages.start', { providerId: coach.providerId })
    await as(emma)('messages.send', { threadId, body: 'can we do tomorrow at 9?' })
    expect(await as(coach)('messages.bookDraft', { threadId })).toEqual({
      players: [{ playerId: emma.playerId, name: 'Emma' }], date: addDays(todayIn('America/Los_Angeles'), 1), startTime: '09:00',
    })
  })
})

describe('review fixes, round 2', () => {
  it('keeps the one 1:1 after the family leaves the coach, and brings both people back into it', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const { threadId } = await as(maya)('messages.start', { providerId: coach.providerId })
    await as(maya)('clients.leave', { providerId: coach.providerId })
    await db.query(`UPDATE conversation_members SET left_at = now() WHERE conversation_id = $1`, [threadId])
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    expect((await as(maya)('messages.start', { providerId: coach.providerId })).threadId).toBe(threadId)
    await as(maya)('messages.send', { threadId, body: 'Back again' })
    expect((await as(coach)('messages.read', { threadId })).messages.map((m) => m.body)).toContain('Back again')
  })

  it('gives a returning group member their old name back', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [first, second] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: [weekdayOf(addDays(todayIn('America/Los_Angeles'), 2))], endDate: addDays(todayIn('America/Los_Angeles'), 20) })
    const [maya, sam] = [await makeUser('Maya'), await makeUser('Sam')]
    await as(maya)('bookings.create', { sessionId: first })
    const { booking } = await as(sam)('bookings.create', { sessionId: first })
    const { threadId } = await as(coach)('messages.start', { sessionId: first })
    await as(sam)('messages.send', { threadId, body: 'Hi' })
    const before = (await as(maya)('messages.read', { threadId })).messages[0].senderName
    await as(coach)('clients.update', { playerId: sam.playerId, status: 'archived' })
    await as(sam)('bookings.cancel', { bookingId: booking.id })
    await expect(as(sam)('messages.read', { threadId })).rejects.toMatchObject({ code: 'not_found' })
    expect((await as(maya)('messages.read', { threadId })).messages[0].senderName).toBe(before)
    await as(sam)('bookings.create', { sessionId: first })
    await as(sam)('messages.read', { threadId })
    expect((await as(maya)('messages.read', { threadId })).messages[0].senderName).toBe(before)
  })

  it('puts only confirmed families in a camp’s group, not held or waitlisted ones', async () => {
    const coach = await makeProvider('Alex Rivera')
    const camp = await freeCamp(coach, 'Camp')
    const [maya, sam] = [await makeUser('Maya'), await makeUser('Sam')]
    const { registration } = await as(maya)('events.register', { eventId: camp.eventId, optionId: camp.optionId, playerId: maya.playerId, photoConsent: true, waiver: null })
    const { registration: held } = await as(sam)('events.register', { eventId: camp.eventId, optionId: camp.optionId, playerId: sam.playerId, photoConsent: true, waiver: null })
    await db.query(`UPDATE event_registrations SET status = 'waitlisted' WHERE id = $1`, [held.id])
    const { threadId } = await as(coach)('messages.start', { eventId: camp.eventId })
    expect(registration.status).toBe('confirmed')
    await as(maya)('messages.read', { threadId })
    await expect(as(sam)('messages.read', { threadId })).rejects.toMatchObject({ code: 'not_found' })
    expect((await as(maya)('messages.read', { threadId })).thread.mode).toBe('chat')
  })

  it('gives every member of a big group a different noun, numbering only past the list', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`INSERT INTO student_groups (id, provider_id, name) VALUES ('grp_big', $1, 'Big')`, [coach.providerId])
    const [conv] = await db.query<{ id: string }>(`INSERT INTO conversations (id, provider_id, kind, group_id, title, mode) VALUES ('cnv_big', $1, 'group', 'grp_big', 'Big', 'chat') RETURNING id`, [coach.providerId])
    await db.query(`INSERT INTO users (id, email, display_name) SELECT 'usr_big' || i, 'big' || i || '@example.com', 'Big ' || i FROM generate_series(1, 300) i`)
    await db.query(`INSERT INTO conversation_members (conversation_id, user_id) SELECT $1, 'usr_big' || i FROM generate_series(1, 300) i`, [conv.id])
    const { assignAliases } = await import('@/server/modules/messaging/aliases')
    await assignAliases(conv.id)
    const rows = await db.query<{ alias: string; noun: string }>(`SELECT alias, alias_noun AS noun FROM conversation_members WHERE conversation_id = $1`, [conv.id])
    expect(rows).toHaveLength(300)
    expect(new Set(rows.map((r) => r.noun)).size).toBe(300)
    expect(rows.filter((r) => /\d$/.test(r.noun))).toHaveLength(300 - ALIAS_NOUNS.length)
  })

  it('gives a semi-private lesson its group at the first booking, with no 1:1, and later families join the same group', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'semi_private', title: 'Semi', audience: 'juniors', capacity: 4, repeatWeekdays: null })
    const [dave, ana] = [await makeUser('Dave Chen'), await makeUser('Ana Ruiz')]
    const first = await as(dave)('bookings.create', { sessionId, playerIds: [(await addKid(dave, 'Mia')).id, (await addKid(dave, 'Leo')).id] })
    await tx((t) => postSystemMessage(t, { kind: 'booked', bookingIds: first.bookings.map((b) => b.id) }))
    const daveThreads = await as(dave)('messages.threads', {})
    expect(daveThreads.map((t) => [t.kind, t.title, t.mode])).toEqual([['offering', 'Semi', 'announcement']])
    await as(ana)('bookings.create', { sessionId, playerIds: [(await addKid(ana, 'Zoe')).id] })
    const group = (await as(ana)('messages.threads', {})).find((t) => t.kind === 'offering')!
    expect(group.id).toBe(daveThreads[0].id)
    const labels = (await as(dave)('messages.members', { threadId: group.id })).members.map((m) => m.label)
    expect(labels).toContain('Dave Chen')
    expect(labels).not.toContain('Ana Ruiz')
  })

  it('brings a family back into its groups after an unblock, but a voluntary Leave sticks', async () => {
    const coach = await makeProvider()
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    await as(maya)('bookings.create', { sessionId })
    await as(dana)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    const direct = (await as(coach)('messages.start', { playerId: dana.playerId })).threadId
    await as(coach)('messages.block', { threadId: direct })
    await expect(as(dana)('messages.read', { threadId })).rejects.toMatchObject({ code: 'not_found' })
    await as(coach)('messages.unblock', { threadId: direct })
    await as(dana)('messages.read', { threadId })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1`, [sessionId])
    await db.query(`UPDATE bookings SET status = 'attended' WHERE session_id = $1`, [sessionId])
    await as(maya)('messages.leave', { threadId })
    expect((await as(maya)('messages.threads', {})).find((t) => t.id === threadId)).toBeUndefined()
  })
})
