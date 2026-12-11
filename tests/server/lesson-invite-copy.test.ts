import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { inviteCode, makeProvider, makeUser } from '../helpers/factories'

beforeEach(resetDb)

// Mock 4828/6029: lesson invites read "Alex invited you to a private lesson Thu at
// 7 PM." (family) / "You invited Emma to a private lesson ..." (coach).
describe('lesson invite copy (257c)', () => {
  it('renders the generic type plus day and time on both sides', async () => {
    const alex = await makeProvider('Alex Rivera')
    const emma = await makeUser('Emma Stone')
    await as(emma)('clients.join', { code: await inviteCode(alex) })
    const { threadId } = await as(emma)('messages.start', { providerId: alex.providerId })
    await as(alex)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'],
      startDate: '2027-01-07', startTime: '19:00', durationMinutes: 60, forPlayerId: emma.playerId,
    } as never)
    const family = (await as(emma)('messages.read', { threadId })).messages.filter((m) => m.kind === 'system').map((m) => m.body)
    expect(family).toContain('Alex invited you to a private lesson Thu at 7 PM.')
    const coach = (await as(alex)('messages.read', { threadId })).messages.filter((m) => m.kind === 'system').map((m) => m.body)
    expect(coach).toContain('You invited Emma to a private lesson Thu at 7 PM.')
  })
})
