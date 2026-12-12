import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// CTO requirement: the reported user and any third party get 0 rows / never
// see reports or evidence through ANY command/read path. Only the reporter's
// own pair state (pairBlocked) is visible to the reporter. Review is
// service-path only — no command exposes message_reports/evidence.

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

const y = new Date().getUTCFullYear()

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  const dave = await makeUser('Dave Kim')
  const maya = await makeUser('Maya Chen')
  const kid = (await as(dave)('family.addJunior', {
    displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' as const },
  })).id as string
  const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, startTime: '09:00', audience: 'all' })
  await as(dave)('bookings.create', { sessionId, playerIds: [kid] })
  const threadId = ((await as(coach)('messages.start', { playerId: kid })) as unknown as { threadId: string }).threadId
  await as(coach)('messages.send', { threadId, body: 'See you Thursday' })
  const ev = (await db.query<{ id: string }>(
    `SELECT id FROM messages WHERE conversation_id = $1 AND sender_user_id = $2 ORDER BY created_at, id LIMIT 1`,
    [threadId, coach.userId]))[0]!.id
  await as(dave)('messages.report', { threadId, reason: 'spam', evidenceMessageIds: [ev] })
  return { coach, dave, maya, threadId }
}

const CLEAN = /pairBlocked|evidence|reported_user|message_reports/

describe('report invisibility: reported user', () => {
  it('sees zero report traces on every read path', async () => {
    const w = await world()
    const read = await as(w.coach)('messages.read', { threadId: w.threadId })
    expect(JSON.stringify(read)).not.toMatch(CLEAN)
    const threads = await as(w.coach)('messages.threads', {})
    expect(JSON.stringify(threads)).not.toMatch(CLEAN)
    const search = await as(w.coach)('messages.search', { q: 'Noah' })
    expect(JSON.stringify(search)).not.toMatch(CLEAN)
    const notes = await db.query(`SELECT kind, title, body FROM notifications WHERE user_id = $1`, [w.coach.userId])
    expect(JSON.stringify(notes)).not.toMatch(/report/i)
  })
})

describe('report invisibility: third party', () => {
  it('sees zero report traces on every read path', async () => {
    const w = await world()
    const threads = await as(w.maya)('messages.threads', {})
    expect(JSON.stringify(threads)).not.toMatch(CLEAN)
    const search = await as(w.maya)('messages.search', { q: 'Noah' })
    expect(JSON.stringify(search)).not.toMatch(CLEAN)
    const found = await as(w.maya)('players.search', { query: 'Noah' })
    expect(JSON.stringify(found)).not.toMatch(CLEAN)
  })
})

describe('report invisibility: reporter sees only own pair state', () => {
  it('pairBlocked true, no evidence/reason/rows exposed', async () => {
    const w = await world()
    const read = (await as(w.dave)('messages.read', { threadId: w.threadId })) as unknown as {
      thread: Record<string, unknown>; messages: unknown[]
    }
    expect(read.thread).toMatchObject({ pairBlocked: true })
    expect(JSON.stringify(read)).not.toMatch(/evidence|reported_user|message_reports/)
    // Service path (review surface): the rows exist with status pending.
    expect(await db.query(`SELECT status FROM message_reports`)).toEqual([{ status: 'pending' }])
    expect(await db.query(`SELECT count(*)::int AS n FROM message_report_evidence`)).toEqual([{ n: 1 }])
  })
})
