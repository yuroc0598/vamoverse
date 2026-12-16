import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

describe('student comingUp rows carry kind (Money P2 dots)', () => {
  it('every comingUp row has the offering kind', async () => {
    const coach = await makeProvider('Kind Coach')
    await verifySafety(coach)
    const { sessionIds } = await makeSeries(coach, { title: 'Kind Clinic', methods: [], priceCents: 0, audience: 'juniors' })
    const parent = await makeUser('Kind Parent')
    const kid = (await as(parent)('family.addJunior', { displayName: 'Kind Kid', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    await as(parent)('bookings.create', { sessionId: (sessionIds as string[])[0], playerIds: [kid], method: 'cash' })
    const page = (await as(coach)('clients.get', { playerId: kid })) as {
      comingUp: { rows: { kind: string; sessionId: string }[] } | null
    }
    expect(page.comingUp).not.toBeNull()
    expect(page.comingUp!.rows.length).toBeGreaterThan(0)
    for (const row of page.comingUp!.rows) expect(row.kind).toBe('group')
  })
})
