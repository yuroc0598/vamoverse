import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// 275: progress.get for a coach's client (Ken via Sam) carries canSetLevel;
// a roster-only client (Omar, no bookings) gets empty progress with
// canSetLevel true for his coach; strangers 404.
beforeEach(resetDb)

describe('progress.get client gating', () => {
  it("Sam sees Ken's progress with canSetLevel; Omar's coach sees empty progress with canSetLevel", async () => {
    const sam = await makeProvider('Sam Rivera', { coaching: true, hitting: true })
    await verifySafety(sam)
    const alex = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(alex)
    const ken = await makeUser('Ken Ito')
    const omar = await makeUser('Omar Haddad')
    const mk = async (coach: Awaited<ReturnType<typeof makeProvider>>, kind: string, startTime = '16:00') => {
      const r = await makeSeries(coach, { kind, title: 'Lesson', capacity: 1, audience: 'all', methods: ['cash'], priceCents: 9000, startTime })
      return (r.sessionIds as string[])[0]
    }
    // Ken books Sam (booking-time addClient puts Ken on Sam's list, like the seed's Dec 5 hitting).
    await as(ken)('bookings.create', { sessionId: await mk(sam, 'hitting'), method: 'cash' })
    const kenRow = await db.query(`SELECT 1 FROM clients WHERE provider_id = $1 AND player_id = $2 AND status = 'active'`, [sam.providerId, ken.playerId!])
    expect(kenRow.length).toBe(1)
    const seen = await as(sam)('progress.get', { playerId: ken.playerId! }) as unknown as { canSetLevel: boolean; axes: { tier: number | null; lessons: number }[] }
    expect(seen.canSetLevel).toBe(true)
    expect(seen.axes.length).toBeGreaterThan(0)
    // Omar is only on Alex's roster: manual client row, no bookings, no levels.
    await db.query(`INSERT INTO clients (provider_id, player_id, source) VALUES ($1, $2, 'join') ON CONFLICT (provider_id, player_id) DO UPDATE SET status = 'active'`, [alex.providerId, omar.playerId!])
    const omarSeen = await as(alex)('progress.get', { playerId: omar.playerId! }) as unknown as { canSetLevel: boolean; axes: { tier: number | null; lessons: number }[] }
    expect(omarSeen.canSetLevel).toBe(true)
    expect(omarSeen.axes.every((a) => a.tier === null && a.lessons === 0)).toBe(true)
    // A stranger coach gets nothing.
    await expect(as(alex)('progress.get', { playerId: ken.playerId! })).rejects.toMatchObject({ code: 'not_found' })
  })
})
