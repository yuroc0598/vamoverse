import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser } from '../helpers/factories'

beforeEach(resetDb)

// 6.7 packages.public viewer state: per-row `blocked`, always present.

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId]))[0].slug
  const id = newId('pkg')
  await db.query(`INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes, active)
    VALUES ($1, $2, 'Ten pack', 10, 8000, $3, 60, true)`, [id, coach.providerId, ['private']])
  const maya = await makeUser('Maya Chen')
  return { coach, slug, maya }
}

type Row = { id: string; blocked?: string }

describe('packages.public blocked', () => {
  it('reads none for strangers and signed-out, byMe/byThem for a blocked pair', async () => {
    const w = await world()
    expect(((await as(w.maya)('packages.public', { slug: w.slug })) as Row[]).map((p) => p.blocked)).toEqual(['none'])
    expect(((await as(null)('packages.public', { slug: w.slug })) as Row[]).map((p) => p.blocked)).toEqual(['none'])
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.maya.userId, w.coach.userId])
    expect(((await as(w.maya)('packages.public', { slug: w.slug })) as Row[]).map((p) => p.blocked)).toEqual(['byMe'])
    // Coach viewing their own page: viewer is the provider user → 'none'.
    expect(((await as(w.coach)('packages.public', { slug: w.slug })) as Row[]).map((p) => p.blocked)).toEqual(['none'])
    await db.query(`DELETE FROM user_blocks`)
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.coach.userId, w.maya.userId])
    expect(((await as(w.maya)('packages.public', { slug: w.slug })) as Row[]).map((p) => p.blocked)).toEqual(['byThem'])
  })
})
