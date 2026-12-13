import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety, verifyMobile, inviteCode } from '../helpers/factories'
import { as } from '../helpers/run'

// Report v3 (flag ON = default): reason + 1..20 evidence messages from the
// thread (>=1 sent by the reported user), a 'pending' report row + evidence
// rows, and a PAIRWISE user_blocks row. Unblock lifts only the block.

beforeEach(async () => {
  delete process.env.VAMO_REPORT_V3 // default ON
  await resetDb()
})
afterEach(() => { vi.unstubAllEnvs() })

const y = new Date().getUTCFullYear()

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const dave = await makeUser('Dave Kim')
  const kid = (await as(dave)('family.addJunior', {
    displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' as const },
  })).id as string
  const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all' })
  await as(dave)('bookings.create', { sessionId, playerIds: [kid] })
  const threadId = ((await as(coach)('messages.start', { playerId: kid })) as unknown as { threadId: string }).threadId
  await as(coach)('messages.send', { threadId, body: 'See you Thursday' })
  await as(dave)('messages.send', { threadId, body: 'Got it' })
  return { coach, dave, kid, threadId, sessionId }
}

const msgIds = async (threadId: string) =>
  (await db.query<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = $1 ORDER BY created_at, id`, [threadId]))
    .map((r) => r.id)

const coachMsg = async (threadId: string, coachId: string) =>
  (await db.query<{ id: string }>(`SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1`, [threadId, coachId]))[0]!.id

describe('messages.report v3 validation', () => {
  it('requires a reason from the locked set', async () => {
    const w = await world()
    const ev = [await coachMsg(w.threadId, w.coach.userId)]
    await expect(as(w.dave)('messages.report', { threadId: w.threadId, evidenceMessageIds: ev })).rejects
      .toMatchObject({ details: { reason: 'reason_required' } })
    await expect(as(w.dave)('messages.report', { threadId: w.threadId, reason: 'Pushy', evidenceMessageIds: ev })).rejects
      .toMatchObject({ details: { reason: 'reason_required' } })
  })

  it('empty evidence takes the legacy path (200); over 20 is still refused', async () => {
    const w = await world()
    await expect(as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam' }))
      .resolves.toMatchObject({ reported: true, blocked: true })
    await expect(as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: [] }))
      .resolves.toMatchObject({ reported: true, blocked: true })
    await expect(as(w.dave)('messages.report', {
      threadId: w.threadId, reason: 'spam', evidenceMessageIds: Array.from({ length: 21 }, (_, i) => `msg_nope${i}`),
    })).rejects.toMatchObject({ details: { reason: 'evidence_too_many' } })
  })

  it('refuses foreign evidence ids', async () => {
    const w = await world()
    await expect(as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: ['msg_doesnotexist'] })).rejects
      .toMatchObject({ details: { reason: 'evidence_foreign' } })
  })

  it('requires at least one evidence message from the reported user', async () => {
    const w = await world()
    const mine = (await db.query<{ id: string }>(
      `SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1`,
      [w.threadId, w.dave.userId]))[0]!.id
    await expect(as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: [mine] })).rejects
      .toMatchObject({ details: { reason: 'evidence_reported_missing' } })
  })

  it('dedupes repeated evidence ids', async () => {
    const w = await world()
    const ev = await coachMsg(w.threadId, w.coach.userId)
    const res = await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'harassment', evidenceMessageIds: [ev, ev] })
    expect(res).toMatchObject({ reported: true, blocked: true })
    expect(await db.query(`SELECT message_id FROM message_report_evidence`)).toHaveLength(1)
  })
})

describe('messages.report v3 writes + pairwise block', () => {
  it('writes pending report + evidence + one user_blocks row; send fails both directions', async () => {
    const w = await world()
    const ev = [await coachMsg(w.threadId, w.coach.userId)]
    expect(await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: ev }))
      .toEqual({ reported: true, alreadyReported: false, blocked: true })
    expect(await db.query(`SELECT status, reason FROM message_reports`)).toEqual([{ status: 'pending', reason: 'spam' }])
    expect(await db.query(`SELECT message_id FROM message_report_evidence`)).toEqual([{ message_id: ev[0] }])
    expect(await db.query(`SELECT blocker_user_id, blocked_user_id FROM user_blocks`)).toEqual([
      { blocker_user_id: w.dave.userId, blocked_user_id: w.coach.userId },
    ])
    await expect(as(w.dave)('messages.send', { threadId: w.threadId, body: 'x' })).rejects.toMatchObject({ status: 403 })
    await expect(as(w.coach)('messages.send', { threadId: w.threadId, body: 'x' })).rejects.toMatchObject({ status: 403 })
  })

  it('blocks booking both directions with neutral blocked_pair', async () => {
    const w = await world()
    const ev = [await coachMsg(w.threadId, w.coach.userId)]
    await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: ev })
    await expect(as(w.dave)('bookings.create', { sessionId: w.sessionId, playerIds: [w.kid] })).rejects
      .toMatchObject({ details: { reason: 'blocked_pair' } })
    await expect(as(w.dave)('clients.join', { code: await inviteCode(w.coach) })).rejects
      .toMatchObject({ details: { reason: 'blocked_pair' } })
  })

  it('refuses a phone invite matching the blocked user', async () => {
    const w = await world()
    const phone = '+14155550132'
    await verifyMobile(w.dave, phone)
    const { sessionIds: [oneTime] } = await makeSeries(w.coach, { capacity: 4, startTime: '10:00', audience: 'all' })
    const ev = [await coachMsg(w.threadId, w.coach.userId)]
    await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: ev })
    await expect(as(w.coach)('bookings.invitePhone', { sessionId: oneTime, phone, name: 'Dave Kim' })).rejects
      .toMatchObject({ details: { reason: 'blocked_pair' } })
  })

  it('refuses package purchase across a reported pair with no purchase row', async () => {
    const w = await world()
    const pkg = await as(w.coach)('packages.save', { name: 'Ten pack', credits: 10, priceCents: 80000, durationMinutes: 60, kinds: ['private'] }) as unknown as { id: string }
    const ev = [await coachMsg(w.threadId, w.coach.userId)]
    await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: ev })
    await expect(as(w.dave)('packages.buy', { packageId: pkg.id, method: 'venmo' })).rejects
      .toMatchObject({ details: { reason: 'blocked_pair' } })
    expect(await db.query(`SELECT 1 FROM package_purchases`)).toEqual([])
  })

  it.each(['Pushy', 'Spam', 'spam', 'harassment', 'other'])('accepts the legacy 6.5 shape (reason only, %s): 200, flagged row, no evidence, pair blocked', async (reason65) => {
    const w = await world()
    expect(await as(w.dave)('messages.report', { threadId: w.threadId, reason: reason65 }))
      .toEqual({ reported: true, alreadyReported: false, blocked: true })
    expect(await db.query(`SELECT reason, status, client_shape FROM message_reports`)).toEqual([
      { reason: reason65, status: 'pending', client_shape: 'legacy' },
    ])
    expect(await db.query(`SELECT 1 FROM message_report_evidence`)).toEqual([])
    expect(await db.query(`SELECT blocker_user_id, blocked_user_id FROM user_blocks`)).toEqual([
      { blocker_user_id: w.dave.userId, blocked_user_id: w.coach.userId },
    ])
    await expect(as(w.dave)('bookings.create', { sessionId: w.sessionId, playerIds: [w.kid] })).rejects
      .toMatchObject({ details: { reason: 'blocked_pair' } })
  })

  it('unblock lifts only the block; the report stays pending', async () => {
    const w = await world()
    const ev = [await coachMsg(w.threadId, w.coach.userId)]
    await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: ev })
    expect(await as(w.dave)('messages.unblock', { threadId: w.threadId })).toEqual({ blocked: false })
    expect(await db.query(`SELECT 1 FROM user_blocks`)).toEqual([])
    expect(await db.query(`SELECT status FROM message_reports`)).toEqual([{ status: 'pending' }])
    await as(w.dave)('messages.send', { threadId: w.threadId, body: 'back' })
  })

  it('re-report is idempotent and merges evidence', async () => {
    const w = await world()
    const ids = await msgIds(w.threadId)
    const coachIds = (await db.query<{ id: string }>(
      `SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id`, [w.threadId, w.coach.userId]))
      .map((r) => r.id)
    const first = await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: [coachIds[0]] })
    expect(first).toMatchObject({ alreadyReported: false })
    const second = await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: coachIds })
    expect(second).toMatchObject({ alreadyReported: true, blocked: true })
    expect(await db.query(`SELECT id FROM message_reports`)).toHaveLength(1)
    expect(await db.query(`SELECT message_id FROM message_report_evidence`)).toHaveLength(coachIds.length)
    void ids
  })

  it('minors path: guardian reports with the coach’s message as evidence', async () => {
    const w = await world()
    const ev = [await coachMsg(w.threadId, w.coach.userId)]
    const res = await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'harassment', evidenceMessageIds: ev })
    expect(res).toMatchObject({ reported: true, blocked: true })
    expect(await db.query(`SELECT reported_user_id, status FROM message_reports`)).toEqual([
      { reported_user_id: w.coach.userId, status: 'pending' },
    ])
  })
})

describe('messages.report v3 reported-side secrecy', () => {
  it('plain self-block carries no pairBlocked and the extended youBlocked banner', async () => {
    const w = await world()
    await as(w.dave)('messages.block', { threadId: w.threadId })
    const view = (await as(w.dave)('messages.read', { threadId: w.threadId })).thread as unknown as Record<string, unknown>
    expect('pairBlocked' in view).toBe(false)
    expect(view).toMatchObject({ iBlocked: true, cantSend: 'You blocked Alex Rivera. You can’t message, book or invite each other.' })
    // Reported side is neutral: no pairBlocked, You-can't-message copy only.
    const other = (await as(w.coach)('messages.read', { threadId: w.threadId })).thread as unknown as Record<string, unknown>
    expect('pairBlocked' in other).toBe(false)
    expect(other).toMatchObject({ iBlocked: false })
    expect(String((other as { cantSend: string }).cantSend)).toMatch(/^You can’t message .+\.$/)
  })

  it('reported side payload reveals nothing (no pairBlocked, no report fields)', async () => {
    const w = await world()
    const ev = [await coachMsg(w.threadId, w.coach.userId)]
    await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: ev })
    const view = (await as(w.coach)('messages.read', { threadId: w.threadId })).thread as unknown as Record<string, unknown>
    expect('pairBlocked' in view).toBe(false)
    // canReportGroup is a pre-existing 6.5 group-report field; nothing v3 may appear.
    expect(JSON.stringify(view)).not.toMatch(/pairBlocked|evidence|reported_user|message_reports/)
    const reporter = (await as(w.dave)('messages.read', { threadId: w.threadId })).thread as unknown as Record<string, unknown>
    expect(reporter).toMatchObject({ pairBlocked: true })
  })

  it('reported side keeps Book surfaces (no cascade, payload unchanged)', async () => {
    const w = await world()
    const ev = [await coachMsg(w.threadId, w.coach.userId)]
    await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'spam', evidenceMessageIds: ev })
    const kept = await db.query(`SELECT status FROM bookings WHERE session_id = $1`, [w.sessionId])
    expect(kept.length).toBeGreaterThan(0)
    expect(kept.every((r) => r.status !== 'cancelled')).toBe(true)
  })
})
