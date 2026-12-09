import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('lessons.past group roster guardian name', () => {
  it('carries the guardian name on junior roster rows', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const dave = await makeUser('Dave Kim')
    const year = new Date().getUTCFullYear()
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${year - 11}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const { sessionIds: [id] } = await makeSeries(coach, { title: 'Junior group', kind: 'group', audience: 'juniors', capacity: 4, methods: ['venmo'], priceCents: 2500, startTime: '17:00' })
    await as(dave)('bookings.create', { sessionId: id, playerIds: [mia], method: 'venmo' })
    const past = await as(coach)('lessons.past', { sessionId: id, playerId: mia }) as unknown as {
      roster: { name: string; guardianName: string | null }[]
    }
    expect(past.roster.length).toBe(1)
    expect(past.roster[0].name).toBe('Mia Kim')
    expect(past.roster[0].guardianName).toBe('Dave Kim')
  })
})
