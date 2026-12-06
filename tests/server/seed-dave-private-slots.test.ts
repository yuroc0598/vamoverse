import { beforeAll, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

let dave: Actor

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[dave] = await Promise.all(['+14155550105'].map(byPhone))
}, 120_000)

const hoursAway = (at: Date) => (new Date(at).getTime() - Date.now()) / 3_600_000

const juniorSlots = () => db.query<{ id: string; startsAt: Date; endsAt: Date; priceCents: number; audience: string; kind: string; capacity: number; open: number }>(
  `SELECT s.id, s.starts_at AS "startsAt", s.ends_at AS "endsAt", o.price_cents AS "priceCents", o.audience, o.kind, o.capacity,
     (SELECT count(*) FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','requested','held','invited','waitlisted','offered','attended'))::int AS open
   FROM sessions s JOIN offerings o ON o.id = s.offering_id
   WHERE o.title = 'Junior private lesson' AND o.audience = 'juniors' AND o.kind = 'private' AND s.status = 'scheduled' AND s.starts_at > now() ORDER BY s.starts_at`)

describe('r4 persona fixtures: Dave’s two open private slots for Leo and Noah', () => {
  it('are two distinct unbooked 60-minute $90 junior privates more than a week out; Noah’s stock tier is still cleared', async () => {
    const slots = await juniorSlots()
    expect(slots).toHaveLength(2)
    expect(slots[0].id).not.toBe(slots[1].id)
    for (const s of slots) {
      expect(s).toMatchObject({ priceCents: 9000, audience: 'juniors', kind: 'private', capacity: 1, open: 0 })
      expect((new Date(s.endsAt).getTime() - new Date(s.startsAt).getTime()) / 60_000).toBe(60)
      expect(hoursAway(s.startsAt)).toBeGreaterThan(7 * 24)
      expect(hoursAway(s.startsAt)).toBeLessThan(14 * 24)
    }
    expect(await db.query(`SELECT 1 FROM players WHERE display_name = 'Noah Kim' AND tier IS NULL AND ntrp IS NULL AND wtn IS NULL AND utr_singles IS NULL AND utr_doubles IS NULL`)).toHaveLength(1)
  })

  it('Leo is eligible now; Noah is refused only for the missing level until Dave adds one; then Noah fits too', async () => {
    const [first, second] = await juniorSlots()
    const family = async (sessionId: string) => Object.fromEntries((await as(dave)('sessions.view', { sessionId })).family.map((p) => [p.displayName, p.eligibility]))
    for (const s of [first, second]) {
      const f = await family(s.id)
      expect(f['Leo Kim']).toMatchObject({ eligible: true, needsApproval: false })
      expect(f['Noah Kim']).toMatchObject({ eligible: false, reason: 'rating_or_tier_missing', message: 'Add a rating or level to Noah Kim’s profile first.' })
    }
    await expect(as(dave)('bookings.create', { sessionId: first.id, playerIds: [(await as(dave)('family.list', {})).find((p) => p.displayName === 'Noah Kim')!.id], method: 'venmo' })).rejects.toThrow(/rating or level/)
    const noah = (await as(dave)('family.list', {})).find((p) => p.displayName === 'Noah Kim')!
    await as(dave)('players.update', { playerId: noah.id, tier: 'green_ball' })
    expect((await family(second.id))['Noah Kim']).toMatchObject({ eligible: true, needsApproval: false })
    const leo = (await as(dave)('family.list', {})).find((p) => p.displayName === 'Leo Kim')!
    await as(dave)('bookings.create', { sessionId: first.id, playerIds: [leo.id], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: second.id, playerIds: [noah.id], method: 'venmo' })
    expect((await db.query(`SELECT 1 FROM bookings WHERE session_id = ANY($1) AND status = 'confirmed' AND order_id IS NULL`, [[first.id, second.id]]))).toHaveLength(2)
    await db.query(`UPDATE players SET tier = NULL WHERE id = $1`, [noah.id])
  })
})
