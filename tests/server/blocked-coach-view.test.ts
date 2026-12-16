import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function world() {
  const coach = await makeProvider('Blocked Coach')
  await verifySafety(coach)
  const parent = await makeUser('Block Parent')
  const kid = (await as(parent)('family.addJunior', { displayName: 'Blocked Kid', birthDate: `${y - 10}-04-02`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const { sessionIds } = await makeSeries(coach, { title: 'Blocked Clinic', audience: 'juniors', capacity: 8, methods: [] as never, priceCents: 0 })
  await as(parent)('bookings.create', { sessionId: (sessionIds as string[])[0], playerIds: [kid] })
  return { coach, parent, kid }
}

type Page = {
  playerName: string; age: number | null; photoUrl: string | null; notes: null; family: unknown[]; comingUp: { rows: unknown[] }; history: { rows: unknown[] }
}

describe('M4: blocked coach sees first name + past only (build 79)', () => {
  it('person page redacts to first name and history once the parent blocks the coach', async () => {
    const { coach, parent, kid } = await world()
    const full = (await as(coach)('people.get', { playerId: kid })) as Page
    expect(full.playerName).toBe('Blocked Kid')
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, parent.userId])
    const redacted = (await as(coach)('people.get', { playerId: kid })) as Page
    expect(redacted.playerName).toBe('Blocked')
    expect(redacted.age).toBeNull()
    expect(redacted.photoUrl).toBeNull()
    expect(redacted.family).toEqual([])
    expect(redacted.comingUp.rows).toEqual([])
    expect(redacted.history.rows).toEqual(full.history.rows)
  })
})
