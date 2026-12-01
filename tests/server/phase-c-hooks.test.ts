import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { block } from '@/server/modules/clients/blocks'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const cards = (card?: string) => db.query<{ card: string; body: string; conversationId: string }>(
  `SELECT card, body, conversation_id AS "conversationId" FROM messages WHERE kind = 'booking' ${card ? 'AND card = $1' : ''} ORDER BY created_at, id`, card ? [card] : [])

async function coachAndStudent() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const sam = await makeUser('Sam Park')
  await db.query(`UPDATE players SET tier = 'intermediate' WHERE id = $1`, [sam.playerId])
  await as(sam)('clients.join', { code: await inviteCode(coach) })
  const clinic = await makeSeries(coach, { title: 'Clinic', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: daysFromToday(5), startTime: '17:00', repeatWeekdays: null })
  return { coach, sam, clinic }
}

describe('a blocked person can’t book with the coach', () => {
  it('is refused for a public clinic, a camp, an invite, a reschedule, and when the coach tries to add or invite them', async () => {
    const r = await coachAndStudent()
    const other = await makeSeries(r.coach, { title: 'Other', capacity: 6, methods: ['cash'], priceCents: 3000, startDate: daysFromToday(6), startTime: '17:00', repeatWeekdays: null })
    const { booking } = await as(r.sam)('bookings.create', { sessionId: r.clinic.sessionIds[0], method: 'cash' })
    const invite = await as(r.coach)('offerings.create', { kind: 'private', title: 'Private', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(8), startTime: '08:00', durationMinutes: 60, holidays: 'keep', forPlayerId: r.sam.playerId } as never)
    const made = await as(r.coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(21), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 20000 }],
    } as never)
    await as(r.coach)('events.publish', { eventId: made.event.id })
    const optionId = (await as(r.coach)('events.get', { eventId: made.event.id })).options[0].id
    await block(db, r.coach.providerId, r.sam.userId)
    const refused = { code: 'forbidden' }
    await expect(as(r.sam)('bookings.create', { sessionId: other.sessionIds[0], method: 'cash' })).rejects.toMatchObject(refused)
    await expect(as(r.sam)('events.register', { eventId: made.event.id, photoConsent: true, method: 'cash', entries: [{ playerId: r.sam.playerId, optionId }] })).rejects.toMatchObject(refused)
    await expect(as(r.sam)('bookings.acceptInvite', { bookingId: invite.booking!.id })).rejects.toMatchObject(refused)
    await expect(as(r.sam)('bookings.move', { bookingId: booking.id, sessionId: other.sessionIds[0] })).rejects.toMatchObject(refused)
    await expect(as(r.coach)('bookings.addPlayer', { sessionId: other.sessionIds[0], playerId: r.sam.playerId })).rejects.toMatchObject(refused)
    await expect(as(r.coach)('offerings.create', { kind: 'private', title: 'Private 2', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(9), startTime: '08:00', durationMinutes: 60, holidays: 'keep', forPlayerId: r.sam.playerId } as never)).rejects.toMatchObject(refused)
  })
})

describe('booking cards in the coach’s chat', () => {
  it('a weekly invite posts one card, not one per week', async () => {
    const r = await coachAndStudent()
    const made = await as(r.coach)('offerings.create', { kind: 'private', title: 'Private', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: daysFromToday(2), startTime: '08:00', durationMinutes: 60, repeatWeekdays: [new Date(`${daysFromToday(2)}T12:00:00Z`).getUTCDay()], holidays: 'keep', forPlayerId: r.sam.playerId } as never)
    expect(made.sessionsCreated).toBeGreaterThan(1)
    expect((await cards('invited')).length).toBe(1)
  })

  it('a coach adding, moving and cancelling each post a card in the student’s chat', async () => {
    const r = await coachAndStudent()
    await as(r.coach)('bookings.addPlayer', { sessionId: r.clinic.sessionIds[0], playerId: r.sam.playerId })
    await as(r.coach)('sessions.move', { sessionId: r.clinic.sessionIds[0], startTime: '18:00' })
    await as(r.coach)('sessions.cancel', { sessionId: r.clinic.sessionIds[0], reason: 'Rain' })
    const all = await cards()
    expect(all.map((c) => c.card)).toEqual(['invited', 'moved', 'cancelled'])
    expect(new Set(all.map((c) => c.conversationId)).size).toBe(1)
    const thread = (await as(r.sam)('messages.threads', {})).find((t) => t.id === all[0].conversationId)
    expect(thread).toBeDefined()
  })

  it('a coach removing someone posts a cancelled card', async () => {
    const r = await coachAndStudent()
    const { booking } = await as(r.sam)('bookings.create', { sessionId: r.clinic.sessionIds[0], method: 'cash' })
    await as(r.coach)('bookings.cancel', { bookingId: booking.id })
    expect((await cards('cancelled')).length).toBe(1)
  })
})

describe('chat emails', () => {
  it('a second chat message within 10 minutes still pushes but doesn’t email again', async () => {
    const r = await coachAndStudent()
    const { threadId } = await as(r.sam)('messages.start', { providerId: r.coach.providerId })
    await as(r.sam)('messages.send', { threadId, body: 'Running 5 minutes late' })
    await as(r.sam)('messages.send', { threadId, body: 'Parking now' })
    expect(await db.query(`SELECT email_status AS email FROM notifications WHERE user_id = $1 AND kind LIKE 'message.%' ORDER BY created_at, id`, [r.coach.userId]))
      .toEqual([{ email: 'pending' }, { email: 'skipped' }])
  })
})

describe('chat badge and questions', () => {
  it('a question from someone who isn’t a student shows in To do with Reply until the coach answers', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const kim = await makeUser('Kim Lee')
    const { threadId } = await as(kim)('messages.start', { providerId: coach.providerId })
    await as(kim)('messages.send', { threadId, body: 'Do you have room for my son on Saturdays?' })
    const card = (await as(coach)('todo.list', {})).cards.find((c) => c.kind === 'question')!
    expect(card).toMatchObject({ badge: true, text: 'Kim Lee asked a question', actions: [{ label: 'Reply', path: `/messages/${threadId}` }] })
    expect((await as(coach)('account.me', {}))!.tabs.find((t) => t.key === 'chat')!.badge).toBe(1)
    await as(coach)('messages.send', { threadId, body: 'Yes, 9am works.' })
    expect((await as(coach)('todo.list', {})).cards.find((c) => c.kind === 'question')).toBeUndefined()
    expect((await as(coach)('account.me', {}))!.tabs.find((t) => t.key === 'chat')!.badge).toBeNull()
  })
})
