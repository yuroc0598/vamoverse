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

let maya: Actor

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[maya] = await Promise.all(['+14155550103'].map(byPhone))
}, 120_000)

describe('r4 persona fixtures: Maya’s prepaid lesson and clinic', () => {
  it('Maya has one active 10-lesson 60-minute purchase from Alex, nothing used', async () => {
    const credits = await as(maya)('credits.mine', {})
    expect(credits).toHaveLength(1)
    expect(credits[0]).toMatchObject({ providerName: 'Alex Rivera', name: '10 private lessons', creditsTotal: 10, creditsUsed: 0, status: 'active', durationMinutes: 60, kinds: ['private'] })
  })

  it('an unbooked 60-minute credit-accepting private on the canonical series is open to Maya about a week out, and Maya has 10 prepaid lessons for it', async () => {
    const slots = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
       WHERE o.title = 'Private lesson' AND o.kind = 'private' AND o.audience = 'all' AND o.accepts_credits AND s.status = 'scheduled'
         AND s.ends_at - s.starts_at = interval '60 minutes' AND s.starts_at > now() + interval '6 days 12 hours' AND s.starts_at < now() + interval '13 days'
         AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','requested','held','invited','waitlisted','offered','attended'))`)
    expect(slots.length).toBeGreaterThan(0)
    const view = await as(maya)('sessions.view', { sessionId: slots[0].id })
    expect(view.family.map((p) => p.eligibility)).toEqual([{ eligible: true, needsApproval: false, reason: null, message: null }])
    expect(view.session).toMatchObject({ kind: 'private', capacity: 1, priceCents: 9000, acceptsCredits: true, audience: 'all' })
    expect(view.credits).toBe(10)
  })

  it('a later 3.5 Doubles Clinic occurrence is unbooked and fits Maya’s level without approval; prepaid does not apply to it', async () => {
    const open = await db.query<{ id: string }>(
      `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
       WHERE o.title = '3.5 Doubles Clinic' AND s.status = 'scheduled' AND s.starts_at > now()
         AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','requested','held','invited','waitlisted','offered','attended','cancelled'))
       ORDER BY s.starts_at`)
    expect(open.length).toBeGreaterThan(3)
    const view = await as(maya)('sessions.view', { sessionId: open[0].id })
    expect(view.family[0].eligibility).toEqual({ eligible: true, needsApproval: false, reason: null, message: null })
    expect(view.credits).toBe(0)
    expect(view.session).toMatchObject({ kind: 'group', levelSystem: 'ntrp', levelMin: 3, levelMax: 4, seatsTaken: 0 })
  })
})
