import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('Build 82 #12-offer: OfferedSession carries status', () => {
  it('keeps cancelled sessions in scope with status for badging', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds } = await makeSeries(coach, { title: 'Clinic', capacity: 4 })
    await as(coach)('sessions.cancel', { sessionId: sessionIds[0], reason: 'rain' })
    const up = await as(coach)('sessions.offered', { scope: 'upcoming' }) as unknown as {
      id: string; status: string; totalCents: number; counterpart: string | null }[]
    expect(up).toHaveLength(1)
    const cancelled = up[0]
    expect(cancelled.id).toBe(sessionIds[0])
    expect(cancelled.status).toBe('cancelled')
    const live = await makeSeries(coach, { title: 'Live', capacity: 4 })
    const up2 = await as(coach)('sessions.offered', { scope: 'upcoming' }) as unknown as { id: string; status: string }[]
    expect(up2.find((r) => r.id === live.sessionIds[0])!.status).toBe('scheduled')
    expect(typeof cancelled.totalCents).toBe('number')
    expect(cancelled.counterpart).toBeNull()
  })
})
