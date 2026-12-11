import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

// UX ruling (c14c3): an invited booking/registration holds NO seat —
// taken moves only AFTER accept. Pending invites show '7 of 8', never '8 of 8'.

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await (await import('../helpers/factories')).verifySafety(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 8, startTime: '09:00', audience: 'all' })
  const maya = await makeUser('Maya Chen')
  await as(maya)('clients.join', { code: await inviteCode(coach) })
  return { coach, maya, sessionId }
}

const taken = async (coach: Actor, sessionId: string) =>
  (await as(coach)('sessions.get', { sessionId }) as unknown as { seatsTaken: number; invitedCount: number })

describe('invite seat math', () => {
  it('bookings.invite does not move taken; accept does', async () => {
    const w = await world()
    expect((await taken(w.coach, w.sessionId)).seatsTaken).toBe(0)
    const done = await as(w.coach)('bookings.invite', { sessionId: w.sessionId, playerId: w.maya.playerId }) as unknown as {
      bookingId: string; status: string
    }
    expect(done.status).toBe('invited')
    const during = await taken(w.coach, w.sessionId)
    expect(during.seatsTaken).toBe(0)
    expect(during.invitedCount).toBe(1)
    await as(w.maya)('bookings.acceptInvite', { bookingId: done.bookingId })
    const after = await taken(w.coach, w.sessionId)
    expect(after.seatsTaken).toBe(1)
    expect(after.invitedCount).toBe(0)
  })

  it('accepting the only invite fills the first seat, never double-counts', async () => {
    const w = await world()
    const done = await as(w.coach)('bookings.invite', { sessionId: w.sessionId, playerId: w.maya.playerId }) as unknown as {
      bookingId: string
    }
    await as(w.maya)('bookings.acceptInvite', { bookingId: done.bookingId })
    expect((await taken(w.coach, w.sessionId)).seatsTaken).toBe(1)
  })
})
