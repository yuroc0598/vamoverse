import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function groupBooked() {
  const coach = await makeProvider('Alex Rivera')
  const clinic = await makeSeries(coach, { title: '3.5 Doubles Clinic', kind: 'group', capacity: 4, startTime: '18:00' })
  return { coach, clinic }
}

describe('messages.start offering gate negatives (269b review)', () => {
  it('a provider-blocked family still gets the id but cannot read (sync excludes blocks)', async () => {
    const { coach, clinic } = await groupBooked()
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: clinic.sessionIds[0] })
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, maya.userId])
    const mine = await as(maya)('messages.start', { offeringId: clinic.offering.id })
    expect(typeof mine.threadId).toBe('string')
    await expect(as(maya)('messages.read', { threadId: mine.threadId })).rejects.toThrow()
  })

  it('a cancelled booking no longer opens the thread', async () => {
    const { clinic } = await groupBooked()
    const maya = await makeUser('Maya Chen')
    const made = await as(maya)('bookings.create', { sessionId: clinic.sessionIds[0] }) as unknown as { booking: { id: string } }
    await as(maya)('bookings.cancel', { bookingId: made.booking.id })
    await expect(as(maya)('messages.start', { offeringId: clinic.offering.id })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('a waitlisted-only booking does not open the thread (fail-closed vs sync)', async () => {
    const coach = await makeProvider('Alex Rivera')
    const clinic = await makeSeries(coach, { title: 'Tiny Group', kind: 'group', capacity: 1, startTime: '18:00' })
    const first = await makeUser('First Player')
    await as(first)('bookings.create', { sessionId: clinic.sessionIds[0] })
    const waiting = await makeUser('Wendy Wait')
    const w = await as(waiting)('bookings.create', { sessionId: clinic.sessionIds[0] }) as unknown as { booking: { status: string } }
    expect(w.booking.status).toBe('waitlisted')
    await expect(as(waiting)('messages.start', { offeringId: clinic.offering.id })).rejects.toMatchObject({ code: 'not_found' })
  })

  it("a parent booked for their junior opens the thread and can read", async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const clinic = await makeSeries(coach, { title: 'Junior Group', kind: 'group', capacity: 4, startTime: '18:00', audience: 'juniors' })
    const dave = await makeUser('Dave Kim')
    const noahId = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' } }) as unknown as { id: string }).id
    await as(dave)('bookings.create', { sessionId: clinic.sessionIds[0], playerIds: [noahId], method: 'venmo' })
    const mine = await as(dave)('messages.start', { offeringId: clinic.offering.id })
    expect(typeof mine.threadId).toBe('string')
    const read = await as(dave)('messages.read', { threadId: mine.threadId }) as unknown as { messages: unknown[] }
    expect(Array.isArray(read.messages)).toBe(true)
  })

  it('a voluntarily-left member re-requesting stays out while the old booking is the only qualifier', async () => {
    const { clinic } = await groupBooked()
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: clinic.sessionIds[0] })
    const mine = await as(maya)('messages.start', { offeringId: clinic.offering.id })
    await db.query(
      `UPDATE conversation_members SET left_at = now(), left_by_sync = false WHERE conversation_id = $1 AND user_id = $2`,
      [mine.threadId, maya.userId])
    const again = await as(maya)('messages.start', { offeringId: clinic.offering.id })
    expect(again.threadId).toBe(mine.threadId)
    await expect(as(maya)('messages.read', { threadId: mine.threadId })).rejects.toThrow()
  })
})
