import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, inviteCode, makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function coachWithVenmo() {
  const coach = await makeProvider('Coach Alex')
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-rivera-tennis' })
  return coach
}

const eveningSlot = { startDate: inDays(1), startTime: '22:30', durationMinutes: 60, slotsPerDay: 1, allowOverlap: true, holidays: 'keep' } as const

describe('new-lesson publish sends allowed pay methods (fix #11)', () => {
  it('publishes a paid group lesson at 10:30 PM with the form body', async () => {
    const coach = await coachWithVenmo()
    const { offering, sessionsCreated } = await as(coach)('offerings.create', {
      kind: 'group', title: 'Group lesson', capacity: 4, priceCents: 6000, methods: ['venmo'], ...eveningSlot,
    } as never)
    expect(offering).toMatchObject({ kind: 'group', priceCents: 6000, methods: ['venmo'] })
    expect(sessionsCreated).toBeGreaterThan(0)
  })

  it('publishes a paid private lesson at 10:30 PM with the form body', async () => {
    const coach = await coachWithVenmo()
    const { offering, sessionsCreated } = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 6000, methods: ['venmo'], ...eveningSlot,
    } as never)
    expect(offering).toMatchObject({ kind: 'private', priceCents: 6000, methods: ['venmo'] })
    expect(sessionsCreated).toBeGreaterThan(0)
  })

  it('books two picked players into group seats after create (the app sequence)', async () => {
    const coach = await coachWithVenmo()
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Lee')
    const code = await inviteCode(coach)
    await as(maya)('clients.join', { code })
    await as(sam)('clients.join', { code })
    const created = await as(coach)('offerings.create', {
      kind: 'group', title: 'Group lesson', capacity: 4, priceCents: 6000, methods: ['venmo'], ...eveningSlot,
    } as never)
    expect(created.sessionId).toEqual(expect.any(String))
    for (const playerId of [maya.playerId!, sam.playerId!]) {
      await as(coach)('bookings.addPlayer', { sessionId: created.sessionId!, playerId, allFuture: false })
    }
    const roster = await as(coach)('sessions.roster', { sessionId: created.sessionId! })
    expect(roster.map((r) => r.playerName).sort()).toEqual(['Maya Chen', 'Sam Lee'])
  })

  it('publishes a free group lesson with no methods', async () => {
    const coach = await coachWithVenmo()
    const { offering, sessionsCreated } = await as(coach)('offerings.create', {
      kind: 'group', title: 'Group lesson', capacity: 4, priceCents: 0, methods: [], ...eveningSlot,
    } as never)
    expect(offering).toMatchObject({ priceCents: 0, methods: [] })
    expect(sessionsCreated).toBeGreaterThan(0)
  })

  it('rejects the old form body (paid, methods []) with no_payment_method', async () => {
    const coach = await coachWithVenmo()
    await expect(as(coach)('offerings.create', {
      kind: 'group', title: 'Group lesson', capacity: 4, priceCents: 6000, methods: [], ...eveningSlot,
    } as never)).rejects.toMatchObject({ details: { reason: 'no_payment_method' } })
  })
})
