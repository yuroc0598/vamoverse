import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const errJson = async (p: Promise<unknown>) => {
  try {
    await p
    return 'NO-ERROR'
  } catch (e) {
    const a = e as { status?: number; code?: string; message?: string; details?: unknown }
    return JSON.stringify({ status: a.status, code: a.code, message: a.message, details: a.details })
  }
}

describe('bookings.move refuses reported and plain-blocked pairs identically', () => {
  it('Amy (reported) and Dana (plain-blocked) get byte-identical refusals', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const mk = (title: string) => makeSeries(coach, {
      title, kind: 'group', capacity: 4, audience: 'all',
      methods: ['cash'], priceCents: 9000,
    })
    const a = ((await mk('Group A')).sessionIds as string[])[0]
    const b = ((await mk('Group B')).sessionIds as string[])[0]
    const amy = await makeUser('Amy Lin')
    const dana = await makeUser('Dana White')
    const amyBk = await as(amy)('bookings.create', { sessionId: a, method: 'cash' }) as unknown as { booking: { id: string } }
    const danaBk = await as(dana)('bookings.create', { sessionId: a, method: 'cash' }) as unknown as { booking: { id: string } }
    // Threads with real messages.
    await as(amy)('clients.join', { code: await inviteCode(coach) })
    await as(dana)('clients.join', { code: await inviteCode(coach) })
    const amyT = await as(amy)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
    const danaT = await as(dana)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
    await as(amy)('messages.send', { threadId: amyT.threadId, body: 'Hi coach' })
    await as(dana)('messages.send', { threadId: danaT.threadId, body: 'Hi coach' })
    // Alex REPORTS Amy (v3, with evidence).
    const ev = await db.query<{ id: string }>(
      `SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 LIMIT 1`, [amyT.threadId, amy.userId])
    await as(coach)('messages.report', { threadId: amyT.threadId, reason: 'spam', evidenceMessageIds: ev.map((r) => r.id) })
    // Alex PLAIN-BLOCKS Dana.
    await as(coach)('messages.block', { threadId: danaT.threadId })
    const amyErr = await errJson(as(amy)('bookings.move', { bookingId: amyBk.booking.id, sessionId: b }))
    const danaErr = await errJson(as(dana)('bookings.move', { bookingId: danaBk.booking.id, sessionId: b }))
    expect(amyErr).toBe(danaErr)
    expect(JSON.parse(amyErr)).toMatchObject({ status: 403, code: 'forbidden', message: 'You can’t book Alex Rivera.', details: { reason: 'blocked_pair' } })
  })

  it('provider-blocked Cara gets the identical refusal', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const a = (((await makeSeries(coach, { title: 'Group A', kind: 'group', capacity: 4, audience: 'all', methods: ['cash'], priceCents: 9000 })).sessionIds) as string[])[0]
    const b = (((await makeSeries(coach, { title: 'Group B', kind: 'group', capacity: 4, audience: 'all', methods: ['cash'], priceCents: 9000 })).sessionIds) as string[])[0]
    const cara = await makeUser('Cara Doe')
    const caraBk = await as(cara)('bookings.create', { sessionId: a, method: 'cash' }) as unknown as { booking: { id: string } }
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, cara.userId])
    const caraErr = await errJson(as(cara)('bookings.move', { bookingId: caraBk.booking.id, sessionId: b }))
    expect(JSON.parse(caraErr)).toMatchObject({ status: 403, code: 'forbidden', message: 'You can’t book Alex Rivera.', details: { reason: 'blocked_pair' } })
  })
})
