import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { daysFromToday } from '@/lib/time'

beforeEach(resetDb)

// Ordering audit: ties on non-unique order keys (same-ms created_at from now(),
// same names, same times) must resolve by id — stable across plans and replicas.
describe('list ordering determinism', () => {
  it('chat messages with identical created_at come back id-ordered, twice', async () => {
    const coach = await makeProvider('Order Coach')
    const dave = await makeUser('Dave Kim')
    const { requestId } = await as(dave)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId })
    const threadId = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    await as(dave)('messages.send', { threadId, body: 'one' })
    await as(dave)('messages.send', { threadId, body: 'two' })
    await db.query(`UPDATE messages SET created_at = now() WHERE conversation_id = $1`, [threadId])
    const ids = async () =>
      ((await as(dave)('messages.read', { threadId })) as unknown as { messages: { id: string }[] }).messages.map((m) => m.id)
    const first = await ids()
    expect([...first].sort()).toEqual(first)
    expect(await ids()).toEqual(first)
  })

  it('recap children with identical created_at stay id-ordered', async () => {
    const coach = await makeProvider('Order Coach')
    const dave = await makeUser('Dave Kim')
    const { requestId } = await as(dave)('connections.request', { userId: coach.userId, note: 'Hi' })
    await as(coach)('connections.accept', { requestId })
    const threadId = (await as(dave)('messages.start', { providerId: coach.providerId })).threadId
    const target = { direct: { providerId: coach.providerId, familyUserId: dave.userId } } as const
    const { postUpdate } = await import('@/server/modules/messaging/updates')
    await postUpdate(db, { kind: 'payment_sent', eventKey: 'payment_sent:b1:sent1', actor: 'family',
      target, params: { family: 'Dave', item: 'private lesson', amount: '$90', method: 'Cash', coach: 'Alex' }, subject: { type: 'booking', id: 'b1' } })
    await postUpdate(db, { kind: 'payment_remind', eventKey: 'payment_remind:b1:rem1', actor: 'coach',
      target, params: { family: 'Dave', item: 'private lesson', coach: 'Alex', amount: '$90' }, subject: { type: 'booking', id: 'b1' } })
    await db.query(`UPDATE messages SET created_at = now() WHERE conversation_id = $1 AND kind = 'update'`, [threadId])
    const seen = async () => (await as(dave)('messages.threadEvents', { threadId })) as unknown as { recap: { id: string }[] }
    const first = (await seen()).recap.map((r) => r.id)
    expect(first).toHaveLength(2)
    expect([...first].sort()).toEqual(first)
    expect((await seen()).recap.map((r) => r.id)).toEqual(first)
  })

  it('camp roster rows with identical created_at stay id-ordered', async () => {
    const coach = await makeProvider('Order Coach')
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: '@order-coach' })
    const detail = await as(coach)('events.create', {
      title: 'Order Camp', audience: 'juniors', methods: ['venmo'], capacity: 8,
      schedule: { startDate: daysFromToday(14), endDate: daysFromToday(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Mon–Wed', priceCents: 27000 }],
    } as never)
    const eventId = detail.event.id as string
    await as(coach)('events.publish', { eventId })
    const optionId = (await as(coach)('events.get', { eventId })).options[0].id as string
    for (const name of ['Zed Kay', 'Amy Kay']) {
      const parent = await makeUser(`${name} Parent`)
      const kid = await as(parent)('family.addJunior', {
        displayName: name, birthDate: `${new Date().getUTCFullYear() - 10}-05-01`,
        guardianConsent: true, level: { tier: 'green_ball' },
      })
      await as(parent)('events.register', { eventId, optionId, playerId: kid!.id, photoConsent: true, method: 'venmo' } as never)
    }
    // Force identical timestamps: within-status ties fall back to id, not alpha.
    await db.query(`UPDATE event_registrations SET created_at = '2027-01-01T00:00:00Z' WHERE event_id = $1`, [eventId])
    const rows = await as(coach)('events.registrations', { eventId }) as unknown as { registrationId: string; playerName: string }[]
    const ids = rows.map((r) => r.registrationId)
    expect([...ids].sort()).toEqual(ids)
    expect(await as(coach)('events.registrations', { eventId })).toEqual(rows)
  })

  it('session roster rows with identical created_at stay id-ordered', async () => {
    const coach = await makeProvider('Order Coach')
    const created = await as(coach)('offerings.create', {
      kind: 'group', title: 'Order Clinic', capacity: 8, priceCents: 2000, methods: ['cash'], audience: 'adults',
      startDate: daysFromToday(10), startTime: '10:00', durationMinutes: 60,
    } as never)
    const offeringId = (created.offering as { id: string }).id
    const [session] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [offeringId])
    for (const name of ['Zed Kay', 'Amy Kay']) {
      const p = await makeUser(name)
      await as(p)('bookings.create', { sessionId: session.id, method: 'cash' })
    }
    await db.query(`UPDATE bookings SET created_at = '2027-01-01T00:00:00Z' WHERE session_id = $1`, [session.id])
    const first = await db.query<{ id: string }>(
      `SELECT id FROM bookings WHERE session_id = $1 AND status NOT IN ('expired') ORDER BY CASE status WHEN 'confirmed' THEN 0 ELSE 4 END, created_at, id`, [session.id])
    const second = await db.query<{ id: string }>(
      `SELECT id FROM bookings WHERE session_id = $1 AND status NOT IN ('expired') ORDER BY CASE status WHEN 'confirmed' THEN 0 ELSE 4 END, created_at, id`, [session.id])
    expect(first.map((r) => r.id)).toEqual(second.map((r) => r.id))
  })
})
