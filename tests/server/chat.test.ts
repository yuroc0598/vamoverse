import { beforeEach, describe, expect, it } from 'vitest'
import { db, tx } from '@/server/db'
import { postBookingCard } from '@/server/modules/messaging/cards'
import { parseDayTime } from '@/server/modules/messaging/book-draft'
import { openQuestions } from '@/server/modules/messaging/questions'
import { unreadCount } from '@/server/modules/messaging/messages'
import { requireNotBlocked } from '@/server/modules/clients/blocks'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, notificationsFor, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

describe('one chat per kid', () => {
  it('gives a parent a separate chat with the coach about each kid, plus their own', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { audience: 'juniors', capacity: 4 })
    const dave = await makeUser('Dave Chen')
    const [mia, leo] = [await addKid(dave, 'Mia'), await addKid(dave, 'Leo')]
    await as(dave)('bookings.create', { sessionId, playerIds: [mia.id, leo.id] })
    const aboutMia = (await as(coach)('messages.start', { playerId: mia.id })).threadId
    const aboutLeo = (await as(coach)('messages.start', { playerId: leo.id })).threadId
    expect(aboutMia).not.toBe(aboutLeo)
    await as(coach)('messages.send', { threadId: aboutMia, body: 'Mia’s serve is coming along' })
    expect((await as(dave)('messages.threads', {})).map((t) => t.title)).toContain('Alex Rivera · about Mia')
    expect((await as(dave)('messages.start', { providerId: coach.providerId, aboutPlayerId: leo.id })).threadId).toBe(aboutLeo)
    const contacts = await as(dave)('messages.contacts', {})
    expect(contacts.coaches.map((c) => c.label)).toEqual(['Alex Rivera · about Leo', 'Alex Rivera · about Mia'])
    expect((await as(coach)('messages.contacts', {})).students.map((c) => c.label)).toEqual(['Leo · parent Dave Chen', 'Mia · parent Dave Chen'])
  })
})

describe('questions from people who aren’t students yet', () => {
  it('allows 3 messages and no links until the coach replies, then moves out of Questions once they book', async () => {
    const coach = await makeProvider('Alex Rivera')
    const emma = await makeUser('Emma')
    const { threadId } = await as(emma)('messages.start', { providerId: coach.providerId })
    for (const body of ['Hi', 'Do you run adult groups?', 'Saturday mornings?']) await as(emma)('messages.send', { threadId, body })
    await expect(as(emma)('messages.send', { threadId, body: 'Hello?' })).rejects.toMatchObject({ code: 'forbidden', message: 'You can send more once Alex Rivera replies.' })
    expect((await as(emma)('messages.read', { threadId })).thread.cantSend).toBe('You can send more once Alex Rivera replies.')
    expect(await openQuestions(db, coach.providerId)).toMatchObject([{ threadId, name: 'Emma', lastMessage: 'Saturday mornings?' }])
    expect((await as(coach)('messages.threads', {}))[0]).toMatchObject({ id: threadId, question: true, title: 'Emma' })
    await as(coach)('messages.send', { threadId, body: 'Yes! Sat 9am' })
    expect(await openQuestions(db, coach.providerId)).toEqual([])
    await as(emma)('messages.send', { threadId, body: 'Great, see alexrivera.com?' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    await as(emma)('bookings.create', { sessionId })
    expect((await as(coach)('messages.threads', {}))[0]).toMatchObject({ id: threadId, question: false })
  })

  it('rejects a link before the coach replies', async () => {
    const coach = await makeProvider('Alex Rivera')
    const emma = await makeUser('Emma')
    const { threadId } = await as(emma)('messages.start', { providerId: coach.providerId })
    await expect(as(emma)('messages.send', { threadId, body: 'see https://spam.example' })).rejects.toMatchObject({ message: 'You can send links once Alex Rivera replies.' })
  })

  it('lets the coach block and report; a blocked person can’t message, join or book, and Unblock undoes it', async () => {
    const coach = await makeProvider('Alex Rivera')
    const spam = await makeUser('Spam')
    const { threadId } = await as(spam)('messages.start', { providerId: coach.providerId })
    await as(spam)('messages.send', { threadId, body: 'buy now' })
    expect(await as(coach)('messages.report', { threadId, reason: 'Selling things' })).toEqual({ reported: true, blocked: true })
    expect(await db.query(`SELECT reason FROM message_reports`)).toEqual([{ reason: 'Selling things' }])
    const blocked = { code: 'forbidden', message: 'Alex Rivera isn’t taking bookings or messages from you.' }
    await expect(as(spam)('messages.send', { threadId, body: 'hello?' })).rejects.toMatchObject(blocked)
    await expect(as(spam)('messages.start', { providerId: coach.providerId })).rejects.toMatchObject(blocked)
    await expect(as(spam)('clients.join', { code: await inviteCode(coach) })).rejects.toMatchObject(blocked)
    await expect(requireNotBlocked(db, coach.providerId, spam.userId)).rejects.toMatchObject(blocked)
    expect(await openQuestions(db, coach.providerId)).toEqual([])
    expect((await as(coach)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, cantSend: 'You blocked Spam.', canBlock: true })
    await as(coach)('messages.unblock', { threadId })
    await as(spam)('messages.send', { threadId, body: 'sorry' })
  })
})

describe('group chats', () => {
  it('makes a junior lesson group an announcement: parents reply privately, and it changes only when the coach switches it', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { audience: 'juniors', capacity: 12 })
    const dave = await makeUser('Dave')
    const leo = await addKid(dave, 'Leo')
    await as(dave)('bookings.create', { sessionId, playerIds: [leo.id] })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    const read = await as(dave)('messages.read', { threadId })
    expect(read.thread).toMatchObject({ mode: 'announcement', cantSend: 'Only Alex Rivera can post here. Your reply goes to them privately.', replyPrivately: { providerId: coach.providerId, aboutPlayerId: leo.id } })
    await expect(as(dave)('messages.send', { threadId, body: 'Hi all' })).rejects.toMatchObject({ code: 'forbidden' })
    for (let i = 0; i < 10; i++) {
      const parent = await makeUser(`Parent ${i}`)
      await as(parent)('bookings.create', { sessionId, playerIds: [(await addKid(parent, `Kid ${i}`)).id] })
    }
    expect((await as(dave)('messages.read', { threadId })).thread.mode).toBe('announcement')
    await as(coach)('messages.setMode', { threadId, mode: 'chat' })
    await as(dave)('messages.send', { threadId, body: 'Can anyone drive Leo Tuesday?' })
    const members = await as(dave)('messages.members', { threadId })
    expect(members.members[0]).toMatchObject({ name: 'Alex Rivera', coach: true, aboutText: 'Coach' })
    expect(members.members.find((m) => m.name === 'Dave')).toMatchObject({ aboutText: 'Leo’s parent' })
    expect(members).toMatchObject({ canLeave: false, leaveReason: 'You can leave once you’re not booked in it.' })
    await expect(as(dave)('messages.leave', { threadId })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('makes an adult lesson group a group chat', async () => {
    const coach = await makeProvider()
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    expect((await as(maya)('messages.threads', {}))[0]).toMatchObject({ id: threadId, mode: 'chat' })
    await as(maya)('messages.send', { threadId, body: 'Anyone need a ride?' })
  })

  it('drops a removed student from the group chat unless they still have a lesson booked in it', async () => {
    const coach = await makeProvider()
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const [maya, sam] = await Promise.all([makeUser('Maya'), makeUser('Sam')])
    await as(maya)('bookings.create', { sessionId })
    const { booking } = await as(sam)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    await as(coach)('clients.update', { playerId: sam.playerId, status: 'archived' })
    await as(sam)('messages.send', { threadId, body: 'Still coming' })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1`, [sessionId])
    await db.query(`UPDATE bookings SET status = 'attended' WHERE id = $1`, [booking.id])
    await expect(as(sam)('messages.read', { threadId })).rejects.toMatchObject({ code: 'not_found' })
    await as(maya)('messages.read', { threadId })
  })
})

describe('mute, unread and pushes', () => {
  it('pushes every message unless muted, and muted chats don’t count toward the badge', async () => {
    const coach = await makeProvider()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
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
    expect((await as(maya)('messages.threads', {}))[0]).toMatchObject({ muted: true, unread: 3 })
  })
})

describe('booking cards', () => {
  it('shows the coach’s invite as a card in the kid’s chat with Accept and Can’t go for the parent', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave')
    const mia = await addKid(dave, 'Mia')
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: mia.id })
    const { sessionIds } = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, audience: 'juniors', visibility: 'invite' })
    const added = await as(coach)('bookings.addPlayer', { sessionId: sessionIds[0], playerId: mia.id, allFuture: true })
    const bookingIds = added.results.flatMap((r) => (r.bookingId ? [r.bookingId] : []))
    await tx((t) => postBookingCard(t, { bookingIds, card: 'invited' }))
    const { threadId } = await as(dave)('messages.start', { providerId: coach.providerId, aboutPlayerId: mia.id })
    const parentView = await as(dave)('messages.read', { threadId })
    expect(parentView.messages).toHaveLength(1)
    expect(parentView.messages[0]).toMatchObject({ kind: 'booking', senderName: 'Alex Rivera', card: { kind: 'invited', bookingId: bookingIds[0], actions: ['accept', 'decline', 'view'] } })
    expect(parentView.messages[0].body).toMatch(/^Alex Rivera invited Mia to Private lesson · /)
    expect((await as(coach)('messages.read', { threadId })).messages[0].card!.actions).toEqual(['view'])
    expect((await as(coach)('messages.read', { threadId })).thread.bookThemIn).toEqual({ playerId: mia.id })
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
  })

  it('pre-fills the student and the time from the chat', async () => {
    const coach = await makeProvider()
    const emma = await makeUser('Emma')
    await as(emma)('clients.join', { code: await inviteCode(coach) })
    const { threadId } = await as(emma)('messages.start', { providerId: coach.providerId })
    await as(emma)('messages.send', { threadId, body: 'can we do tomorrow at 9?' })
    const today = todayIn('America/Los_Angeles')
    expect(await as(coach)('messages.bookDraft', { threadId })).toEqual({ playerId: emma.playerId, date: addDays(today, 1), startTime: '09:00' })
  })
})

describe('message several people', () => {
  it('sends once per family, in the kid’s chat when one kid is picked and to the parent when both are', async () => {
    const coach = await makeProvider('Alex Rivera')
    const code = await inviteCode(coach)
    const [dave, ana] = [await makeUser('Dave'), await makeUser('Ana')]
    const [mia, leo, zoe] = [await addKid(dave, 'Mia'), await addKid(dave, 'Leo'), await addKid(ana, 'Zoe')]
    for (const [who, kid] of [[dave, mia], [dave, leo], [ana, zoe]] as const) await as(who)('clients.join', { code, playerId: kid.id })
    expect(await as(coach)('messages.sendMany', { playerIds: [mia.id, leo.id, zoe.id], body: 'No class Monday' })).toEqual({ sent: 2, skipped: [] })
    expect((await as(dave)('messages.threads', {})).map((t) => t.title)).toEqual(['Alex Rivera'])
    expect((await as(ana)('messages.threads', {})).map((t) => t.title)).toEqual(['Alex Rivera · about Zoe'])
  })
})

describe('review fixes', () => {
  it('keeps a blocked person out of group chats too', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    await as(maya)('bookings.create', { sessionId })
    await as(dana)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    const direct = (await as(coach)('messages.start', { playerId: dana.playerId })).threadId
    await as(coach)('messages.block', { threadId: direct })
    await expect(as(dana)('messages.send', { threadId, body: 'hi all' })).rejects.toMatchObject({ code: 'not_found' })
    await as(coach)('messages.send', { threadId, body: 'Courts 3 and 4' })
    expect(await notificationsFor(dana.userId)).not.toContain('message.new')
    expect(await notificationsFor(maya.userId)).toContain('message.new')
  })

  it('counts a stranger’s 3 messages across all their chats with the coach, and refuses any link-like text', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave')
    const [mia, leo] = [await addKid(dave, 'Mia'), await addKid(dave, 'Leo')]
    const plain = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    const aboutMia = (await as(dave)('messages.start', { providerId: coach.providerId, aboutPlayerId: mia.id })).threadId
    const aboutLeo = (await as(dave)('messages.start', { providerId: coach.providerId, aboutPlayerId: leo.id })).threadId
    for (const body of ['evil.xyz', 'shop.site/x', 'see example . com']) {
      await expect(as(dave)('messages.send', { threadId: plain, body })).rejects.toMatchObject({ message: 'You can send links once Alex Rivera replies.' })
    }
    await as(dave)('messages.send', { threadId: plain, body: 'Hi. My kids are 10 and 12.' })
    await as(dave)('messages.send', { threadId: aboutMia, body: 'Mia plays twice a week' })
    await as(dave)('messages.send', { threadId: aboutLeo, body: 'Leo is new' })
    await expect(as(dave)('messages.send', { threadId: aboutLeo, body: 'Saturday?' })).rejects.toMatchObject({ message: 'You can send more once Alex Rivera replies.' })
    await as(coach)('messages.send', { threadId: aboutMia, body: 'Happy to help' })
    await as(dave)('messages.send', { threadId: aboutLeo, body: 'Saturday?' })
  })

  it('texts only coach posts in announcements; chat messages are pushes', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    await as(coach)('messages.send', { threadId, body: 'In chat mode' })
    expect(await notificationsFor(maya.userId)).toContain('message.new')
    expect(await notificationsFor(maya.userId)).not.toContain('message.broadcast')
    await as(coach)('messages.setMode', { threadId, mode: 'announcement' })
    await as(coach)('messages.send', { threadId, body: 'Announcement' })
    expect(await notificationsFor(maya.userId)).toContain('message.broadcast')
  })

  it('shows parents only the coach and a count in announcements, and first names in chats; coaches see everyone', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { audience: 'juniors', capacity: 6 })
    const [dave, ana] = [await makeUser('Dave Chen'), await makeUser('Ana Ruiz')]
    await as(dave)('bookings.create', { sessionId, playerIds: [(await addKid(dave, 'Mia Chen')).id] })
    await as(ana)('bookings.create', { sessionId, playerIds: [(await addKid(ana, 'Zoe Ruiz')).id] })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    const announcement = await as(dave)('messages.members', { threadId })
    expect(announcement.members.map((m) => m.name)).toEqual(['Alex Rivera'])
    expect(announcement.countText).toBe('2 families')
    expect((await as(coach)('messages.members', { threadId })).members.map((m) => m.name)).toEqual(['Alex Rivera', 'Ana Ruiz', 'Dave Chen'])
    await as(coach)('messages.setMode', { threadId, mode: 'chat' })
    const chat = await as(dave)('messages.members', { threadId })
    expect(chat.members.find((m) => m.name === 'Ana')).toMatchObject({ aboutText: 'Zoe’s parent' })
    expect(chat.countText).toBeNull()
  })

  it('keeps families in a cancelled camp’s chat so the coach can reach them', async () => {
    const coach = await makeProvider('Alex Rivera')
    const start = addDays(todayIn('America/Los_Angeles'), 14)
    const detail = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: [], capacity: 10,
      schedule: { startDate: start, endDate: addDays(start, 2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole week', priceCents: 0 }], waiverBody: null,
    } as never)
    await as(coach)('events.publish', { eventId: detail.event.id })
    const optionId = (await as(coach)('events.get', { eventId: detail.event.id })).options[0].id
    const maya = await makeUser('Maya')
    await as(maya)('events.register', { eventId: detail.event.id, optionId, playerId: maya.playerId, photoConsent: true, waiver: null })
    const { threadId } = await as(coach)('messages.start', { eventId: detail.event.id })
    await as(coach)('clients.update', { playerId: maya.playerId, status: 'archived' })
    await as(coach)('events.cancel', { eventId: detail.event.id, reason: 'Rain all week' })
    await as(coach)('messages.send', { threadId, body: 'Refunds are on the way' })
    expect((await as(maya)('messages.read', { threadId })).messages.map((m) => m.body)).toEqual(['Refunds are on the way'])
  })

  it('reads “tonight 7” as 7 pm', () => {
    expect(parseDayTime('tonight 7?', '2026-12-01')).toEqual({ date: '2026-12-01', startTime: '19:00' })
    expect(parseDayTime('Sat after school, 3 or 4', '2026-12-01')!.startTime).toBe('15:00')
    expect(parseDayTime('My 2 kids are free Sat evening', '2026-12-01')!.startTime).toBeNull()
    expect(parseDayTime('Mon works, she finishes school at 3', '2026-12-01')!.startTime).toBe('15:00')
  })
})
