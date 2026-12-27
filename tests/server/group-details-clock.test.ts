import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { groupDetails } from '@/server/modules/messaging/group-details'
import { listThreads, offeringThread, readThread } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser } from '../helpers/factories'

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

const AT = new Date('2026-12-01T00:25:00Z')

async function world() {
  const coach = await makeProvider('Clock Coach')
  await db.query(`UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  const family = await makeUser('Clock Fan')
  const created = await as(coach)('offerings.create', { kind: 'group', title: 'Saturday Clinic', capacity: 8, priceCents: 2000,
    methods: ['cash'], audience: 'adults', startDate: daysFromToday(15), startTime: '10:00', durationMinutes: 60 } as never)
  const offeringId = (created.offering as { id: string }).id
  const [session] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [offeringId])
  await as(family)('bookings.create', { sessionId: session.id, method: 'cash' })
  await db.query(`UPDATE sessions SET starts_at = '2026-12-05T18:00:00Z', ends_at = '2026-12-05T19:00:00Z' WHERE id = $1`, [session.id])
  await db.query(`UPDATE offerings SET repeat_weekdays = '{}' WHERE id = $1`, [offeringId])
  const threadId = await offeringThread(db, coach.providerId, offeringId)
  return { coach, family, threadId }
}

describe('group details clock (#4)', () => {
  it('wall-past reads ended, the fixture instant reads current with edit allowed', async () => {
    const { coach, threadId } = await world()
    const wall = await as(coach)('messages.groupDetails', { threadId }) as unknown as {
      can: { edit: boolean; announce: boolean; pin: boolean }; ended: boolean; time: string | null }
    expect(wall.can).toEqual({ edit: false, announce: false, pin: false })
    expect(wall.ended).toBe(true)
    expect(wall.time).toBeNull()
    const fixed = await groupDetails(db, coach, threadId, AT)
    expect(fixed.can).toEqual({ edit: true, announce: true, pin: true })
    expect(fixed.ended).toBe(false)
    expect(fixed.time).toContain('Dec 5')
  })

  it('thread list past flag follows the guarded clock; a hidden group stays hidden across past/active transitions until a new message', async () => {
    const { coach, threadId } = await world()
    const wallRows = await as(coach)('messages.threads', {}) as unknown as { id: string; past: boolean }[]
    expect(wallRows.find((r) => r.id === threadId)?.past).toBe(true)
    const fixedRows = await listThreads(db, coach, AT)
    expect(fixedRows.find((r) => r.id === threadId)?.past).toBe(false)
    await as(coach)('messages.hide', { threadId })
    const hiddenWall = await as(coach)('messages.threads', {}) as unknown as { id: string }[]
    expect(hiddenWall.some((r) => r.id === threadId)).toBe(false)
    // Build 80 Delete-for-me: becoming active again at the fixture instant
    // does NOT unhide — only a new visible message restores the row.
    const hiddenFixed = await listThreads(db, coach, AT)
    expect(hiddenFixed.some((r) => r.id === threadId)).toBe(false)
    await as(coach)('messages.send', { threadId, body: 'See you Dec 5' })
    const restoredWall = await as(coach)('messages.threads', {}) as unknown as { id: string }[]
    expect(restoredWall.some((r) => r.id === threadId)).toBe(true)
    const restoredFixed = await listThreads(db, coach, AT)
    expect(restoredFixed.some((r) => r.id === threadId)).toBe(true)
  })

  it('thread view past follows the guarded clock', async () => {
    const { family, threadId } = await world()
    const wall = await as(family)('messages.read', { threadId }) as unknown as { thread: { past: boolean } }
    expect(wall.thread.past).toBe(true)
    const fixed = await readThread(db, family, threadId, AT)
    expect(fixed.thread.past).toBe(false)
  })
})
