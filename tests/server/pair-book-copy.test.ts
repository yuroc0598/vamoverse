import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Build 72 (9): booking-path refusals name the other party (cantBook),
// byte-identical across plain/user/provider/report blocks.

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

describe('pair-book refusals', () => {
  it('bookings.create names the coach identically for report and plain blocks', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const mk = (title: string) => makeSeries(coach, { title, kind: 'group', capacity: 4, audience: 'all' })
    const b = (((await mk('Group B')).sessionIds) as string[])[0]
    const amy = await makeUser('Amy Lin')
    const dana = await makeUser('Dana White')
    await as(amy)('clients.join', { code: await inviteCode(coach) })
    await as(dana)('clients.join', { code: await inviteCode(coach) })
    const amyT = await as(amy)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
    const danaT = await as(dana)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
    await as(amy)('messages.send', { threadId: amyT.threadId, body: 'Hi coach' })
    await as(dana)('messages.send', { threadId: danaT.threadId, body: 'Hi coach' })
    const ev = await db.query<{ id: string }>(
      `SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 LIMIT 1`, [amyT.threadId, amy.userId])
    await as(coach)('messages.report', { threadId: amyT.threadId, reason: 'spam', evidenceMessageIds: ev.map((r) => r.id) })
    await as(coach)('messages.block', { threadId: danaT.threadId })
    const amyErr = await errJson(as(amy)('bookings.create', { sessionId: b, method: 'cash' }))
    const danaErr = await errJson(as(dana)('bookings.create', { sessionId: b, method: 'cash' }))
    expect(amyErr).toBe(danaErr)
    expect(JSON.parse(amyErr)).toMatchObject({
      status: 403, code: 'forbidden',
      message: 'You can’t book Alex Rivera.', details: { reason: 'blocked_pair' },
    })
  })

  it('packages.buy names the coach for a reported pair', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const pack = await as(coach)('packages.save', {
      name: '5 hitting sessions', credits: 5, priceCents: 27500, durationMinutes: 90, kinds: ['hitting'],
    }) as unknown as { id: string }
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const t = await as(maya)('messages.start', { providerId: coach.providerId }) as unknown as { threadId: string }
    await as(maya)('messages.send', { threadId: t.threadId, body: 'Hi coach' })
    const ev = await db.query<{ id: string }>(
      `SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 LIMIT 1`, [t.threadId, maya.userId])
    await as(coach)('messages.report', { threadId: t.threadId, reason: 'spam', evidenceMessageIds: ev.map((r) => r.id) })
    const err = await errJson(as(maya)('packages.buy', { packageId: pack.id, method: 'venmo' }))
    expect(JSON.parse(err)).toMatchObject({
      status: 403, code: 'forbidden',
      message: 'You can’t book Alex Rivera.', details: { reason: 'blocked_pair' },
    })
  })
})
