import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

// Yurong decision: Report must NOT block. A report writes ONLY message_reports
// (no provider_blocks/user_blocks row, no side effect on bookings/threads);
// the Settings row stays 'Block' after a report; Block works independently.

// Report v3 flag OFF = exact 6.5 report-only behavior (this file pins it).
beforeEach(async () => { vi.stubEnv('VAMO_REPORT_V3', '0'); await resetDb() })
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
  const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
  await as(dana)('account.update', { findVisibility: 'everyone' })
  const { requestId } = await as(maya)('connections.request', { userId: dana.userId })
  const pair = ((await as(dana)('connections.accept', { requestId })) as unknown as { threadId: string }).threadId
  return { coach, dave, kid, threadId, maya, dana, pair }
}

const noBlocks = async () => {
  expect(await db.query(`SELECT 1 FROM user_blocks`)).toEqual([])
  expect(await db.query(`SELECT 1 FROM provider_blocks`)).toEqual([])
}

describe('report never blocks', () => {
  it('family→coach writes only the report row', async () => {
    const w = await world()
    expect(await as(w.dave)('messages.report', { threadId: w.threadId, reason: 'Pushy' })).toEqual({ reported: true, blocked: false })
    expect(await db.query(`SELECT reporter_user_id, reported_user_id FROM message_reports`)).toEqual([
      { reporter_user_id: w.dave.userId, reported_user_id: w.coach.userId },
    ])
    await noBlocks()
  })

  it('coach→family writes only the report row', async () => {
    const w = await world()
    expect(await as(w.coach)('messages.report', { threadId: w.threadId, reason: 'Spam' })).toEqual({ reported: true, blocked: false })
    expect(await db.query(`SELECT reporter_user_id FROM message_reports`)).toEqual([{ reporter_user_id: w.coach.userId }])
    await noBlocks()
  })

  it('peer 1:1 writes only the report row, and Block still works independently', async () => {
    const w = await world()
    const threadId = w.pair
    expect(await as(w.maya)('messages.report', { threadId, reason: 'Spam' })).toEqual({ reported: true, blocked: false })
    expect(await db.query(`SELECT 1 FROM message_reports`)).toHaveLength(1)
    await noBlocks()
    await as(w.maya)('messages.send', { threadId, body: 'still can write' })
    expect(await as(w.dana)('messages.block', { threadId })).toEqual({ blocked: true })
    expect(await db.query(`SELECT 1 FROM user_blocks`)).toHaveLength(1)
    await as(w.dana)('messages.unblock', { threadId })
    expect(await db.query(`SELECT 1 FROM user_blocks`)).toEqual([])
    expect(await db.query(`SELECT 1 FROM message_reports`)).toHaveLength(1)
  })
})
