import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { block } from '@/server/modules/clients/blocks'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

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

describe('the one system line in a family’s chat', () => {
  it('the first private lesson creates the 1:1 with one line; later bookings and coach changes post typed updates', async () => {
    const r = await coachAndStudent()
    const kim = await makeUser('Kim Lee')
    await db.query(`UPDATE players SET tier = 'intermediate' WHERE id = $1`, [kim.playerId])
    await db.query(`DELETE FROM messages; DELETE FROM conversation_members; DELETE FROM conversations`)
    await as(kim)('bookings.create', { sessionId: r.clinic.sessionIds[0], method: 'cash' })
    expect(await db.query(`SELECT 1 FROM conversations WHERE kind = 'direct'`)).toEqual([])
    const { sessionIds: [privateId] } = await makeSeries(r.coach, { kind: 'private', title: 'Private lesson', capacity: 1, methods: ['cash'], priceCents: 9000, startDate: daysFromToday(6), startTime: '10:00', repeatWeekdays: null })
    await as(kim)('bookings.create', { sessionId: privateId, method: 'cash' })
    const lines = () => db.query<{ body: string }>(`SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.kind = 'direct' ORDER BY m.created_at`)
    expect(await lines()).toEqual([{ body: expect.stringMatching(/^Kim booked a private lesson with Alex for /) }])
    await as(r.coach)('sessions.move', { sessionId: privateId, startTime: '11:00' })
    await as(r.coach)('sessions.cancel', { sessionId: r.clinic.sessionIds[0], reason: 'Rain' })
    const { sessionIds: [second] } = await makeSeries(r.coach, { kind: 'private', title: 'Private lesson 2', capacity: 1, methods: ['cash'], priceCents: 9000, startDate: daysFromToday(7), startTime: '10:00', repeatWeekdays: null })
    await as(kim)('bookings.create', { sessionId: second, method: 'cash' })
    const kinds = (await db.query<{ kind: string | null; skind: string | null }>(
      `SELECT update_kind AS kind, system_kind AS skind FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.kind = 'direct' ORDER BY m.created_at`)).map((r) => r.kind ?? r.skind)
    expect(kinds).toEqual(['booked', 'booking_moved', 'booking_moved', 'booking_cancelled', 'booking_cancelled', 'booking_confirmed', 'booking_confirmed'])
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

describe('chat badge', () => {
  it('counts a family’s message on the coach’s Chat badge until the coach answers, with no To do card for it', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const kim = await makeUser('Kim Lee')
    await as(kim)('clients.join', { code: await inviteCode(coach) })
    const { threadId } = await as(kim)('messages.start', { providerId: coach.providerId })
    await as(kim)('messages.send', { threadId, body: 'Do you have room for my son on Saturdays?' })
    expect((await as(coach)('todo.list', {})).cards.map((c) => c.path)).not.toContain(`/messages/${threadId}`)
    expect((await as(coach)('account.me', {}))!.tabs.find((t) => t.key === 'chat')!.badge).toBe(1)
    await as(coach)('messages.send', { threadId, body: 'Yes, 9am works.' })
    expect((await as(coach)('account.me', {}))!.tabs.find((t) => t.key === 'chat')!.badge).toBeNull()
  })
})
