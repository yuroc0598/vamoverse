import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('account.get playerId (#44)', () => {
  it('returns the signed-in user’s own player id for a pure player and a coach', async () => {
    const maya = await makeUser('Maya Chen')
    const coach = await makeProvider('Alex Rivera')
    const [mayaPlayer] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [maya.userId])
    const [coachPlayer] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [coach.userId])
    expect(((await as(maya)('account.get', {})) as unknown as { playerId: string | null }).playerId).toBe(mayaPlayer.id)
    expect(((await as(coach)('account.get', {})) as unknown as { playerId: string | null }).playerId).toBe(coachPlayer.id)
  })
})
