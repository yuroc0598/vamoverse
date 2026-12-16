import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'

beforeEach(resetDb)

async function clinic(capacity: number) {
  const coach = await makeProvider('Floor Coach')
  await verifySafety(coach)
  return { coach, ...(await makeSeries(coach, { title: 'Floor Clinic', capacity, audience: 'all', repeatWeekdays: null })) }
}

describe('M1: series capacity floor (build 79)', () => {
  it('refuses to lower capacity below booked with the count message; the edit is not saved', async () => {
    const { coach, offering, sessionIds } = await clinic(4)
    for (const name of ['A', 'B', 'C']) await as(await makeUser(`Floor Fan ${name}`))('bookings.create', { sessionId: (sessionIds as string[])[0] })
    await expect(as(coach)('offerings.update', { offeringId: (offering as { id: string }).id, capacity: 2 }))
      .rejects.toMatchObject({ code: 'conflict', details: { reason: 'capacity_below_booked' } })
    try {
      await as(coach)('offerings.update', { offeringId: (offering as { id: string }).id, capacity: 2 })
      expect.unreachable()
    } catch (e) {
      expect((e as Error).message).toMatch(/3 players are booked on .+; the limit can’t go below 3\./)
    }
    const after = (await as(coach)('offerings.get', { offeringId: (offering as { id: string }).id })) as { capacity: number }
    expect(after.capacity).toBe(4)
  })

  it('allows lowering to exactly the booked count and with no bookings', async () => {
    const { coach, offering, sessionIds } = await clinic(4)
    await as(await makeUser('Floor Solo'))('bookings.create', { sessionId: (sessionIds as string[])[0] })
    const ok = (await as(coach)('offerings.update', { offeringId: (offering as { id: string }).id, capacity: 1 })) as { offering: { capacity: number } }
    expect(ok.offering.capacity).toBe(1)
    const bare = await clinic(4)
    const ok2 = (await as(bare.coach)('offerings.update', { offeringId: (bare.offering as { id: string }).id, capacity: 1 })) as { offering: { capacity: number } }
    expect(ok2.offering.capacity).toBe(1)
  })
})
