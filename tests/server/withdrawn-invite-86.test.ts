import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('withdrawn invite suppresses actions', () => {
  it('coach withdraw degrades the card and refuses a late accept', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Clinic', kind: 'group', capacity: 4, audience: 'all' })
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const threadId = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId as string
    const { bookingId } = await as(coach)('bookings.invite', { sessionId: sid, playerId: maya.playerId }) as unknown as { bookingId: string }
    const cancelled = await as(coach)('bookings.cancel', { bookingId }) as unknown as { message: string }
    expect(cancelled.message).toBe('Invite cancelled.')
    const updates = ((await as(maya)('messages.read', { threadId })) as unknown as {
      messages: { update: { kind: string; inviteState: string | null; action: unknown; secondAction: unknown } | null }[]
    }).messages.map((m) => m.update).filter((u) => u?.kind === 'invite')
    expect(updates.length).toBeGreaterThan(0)
    expect(updates[updates.length - 1]).toMatchObject({ inviteState: 'cancelled', secondAction: null })
    await expect(as(maya)('bookings.acceptInvite', { bookingId }))
      .rejects.toMatchObject({ message: 'This invite was already answered.' })
  })
})
