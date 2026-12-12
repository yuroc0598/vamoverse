import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { loadEntries } from '@/server/modules/calendar/coach'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

// Same-start sessions must read back in creation order no matter where later
// UPDATEs move their heap rows (heap order alone flips on reused databases).
describe('coach calendar same-start tie-break', () => {
  it('keeps creation order after an update moves the earlier session', async () => {
    const coach = await makeProvider()
    const run = as(coach)
    const day = inDays(5)
    const first = await run('offerings.create', {
      kind: 'group', title: 'First', capacity: 8, priceCents: 0, methods: [],
      startDate: day, startTime: '16:00', durationMinutes: 90, allowOverlap: true, holidays: 'keep',
    } as never) as unknown as { offering: { id: string } }
    const second = await run('offerings.create', {
      kind: 'private', title: 'Second', capacity: 1, priceCents: 0, methods: [],
      startDate: day, startTime: '16:00', durationMinutes: 60, allowOverlap: true, holidays: 'keep',
    } as never) as unknown as { offering: { id: string } }
    const [a] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [first.offering.id])
    const [b] = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [second.offering.id])
    // Move the earlier session's heap row by rewriting its indexed start twice.
    await db.query(`UPDATE sessions SET starts_at = starts_at + interval '1 hour' WHERE id = $1`, [a.id])
    await db.query(`UPDATE sessions SET starts_at = starts_at - interval '1 hour' WHERE id = $1`, [a.id])
    const entries = await loadEntries(db, coach.providerId, coach.userId, day, day, 'America/Los_Angeles')
    expect(entries.map((e) => e.item.id)).toEqual([`session:${a.id}`, `session:${b.id}`])
  })
})
