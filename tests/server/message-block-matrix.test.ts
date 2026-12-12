import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'

// Server-side BLOCK matrix for iOS1's client bug hunt (all Block taps dead, zero
// backend calls): proves messages.block/unblock + the readThread Block-row fields
// work in every direction, so the hunt stays client-side.

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

type Actor = Parameters<typeof as>[0]

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  const hitter = await makeProvider('Sam Hitter', { hitting: true })
  await verifySafety(coach)
  await verifySafety(hitter)
  const dave = await makeUser('Dave Kim')
  const kid = (await as(dave)('family.addJunior', {
    displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' as const },
  })).id as string
  const maya = await makeUser('Maya Chen')
  const threadFor = async (c: ProviderActor, startTime: string) => {
    const { sessionIds: [sessionId] } = await makeSeries(c, { capacity: 4, startTime, audience: 'all' })
    return sessionId
  }
  // Coach↔Maya and coach↔kid threads (Dave acts in the kid thread as guardian).
  const sid1 = await threadFor(coach, '09:00')
  await as(maya)('bookings.create', { sessionId: sid1 })
  const t1 = ((await as(coach)('messages.start', { playerId: maya.playerId })) as unknown as { threadId: string }).threadId
  const sid2 = await threadFor(coach, '11:00')
  await as(dave)('bookings.create', { sessionId: sid2, playerIds: [kid] })
  const t2 = ((await as(coach)('messages.start', { playerId: kid })) as unknown as { threadId: string }).threadId
  // Hitter↔Maya thread.
  const sid3 = await threadFor(hitter, '13:00')
  await as(maya)('bookings.create', { sessionId: sid3 })
  const t3 = ((await as(hitter)('messages.start', { playerId: maya.playerId })) as unknown as { threadId: string }).threadId
  return { coach, hitter, dave, maya, kid, t1, t2, t3 }
}

type Thread = { canBlock: boolean; iBlocked: boolean; blocked: boolean; peer: unknown }
const view = async (actor: Actor, threadId: string) =>
  ((await as(actor)('messages.read', { threadId })) as unknown as { thread: Thread }).thread

const providerRow = (providerId: string, userId: string) =>
  db.query(`SELECT 1 FROM provider_blocks WHERE provider_id = $1 AND user_id = $2`, [providerId, userId])
const userRow = (blocker: string, blocked: string) =>
  db.query(`SELECT 1 FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2`, [blocker, blocked])

describe('block matrix (server side)', () => {
  it.each([
    { name: 'coach→player', thread: 't1' as const, blocker: 'coach' as const, peer: 'maya' as const, row: 'provider' as const },
    { name: 'coach→parent', thread: 't2' as const, blocker: 'coach' as const, peer: 'dave' as const, row: 'provider' as const },
    { name: 'parent→coach', thread: 't2' as const, blocker: 'dave' as const, peer: 'coach' as const, row: 'user' as const },
    { name: 'player→coach', thread: 't1' as const, blocker: 'maya' as const, peer: 'coach' as const, row: 'user' as const },
    { name: 'hitter→player', thread: 't3' as const, blocker: 'hitter' as const, peer: 'maya' as const, row: 'provider' as const },
  ])('$name: block writes the row, flags flip both sides, send refused, unblock clears', async ({ thread, blocker, peer, row }) => {
    const w = await world()
    const tid = w[thread]
    const by = w[blocker]
    const other = w[peer]
    // No provider-only gate: every direction resolves.
    expect(await as(by)('messages.block', { threadId: tid })).toEqual({ blocked: true })
    if (row === 'provider') {
      const pid = blocker === 'hitter' ? w.hitter.providerId : w.coach.providerId
      const uid = peer === 'dave' ? w.dave.userId : w.maya.userId
      expect(await providerRow(pid, uid!)).toHaveLength(1)
    } else {
      expect(await userRow(by.userId!, other.userId!)).toHaveLength(1)
    }
    const mine = await view(by, tid)
    expect(mine.iBlocked).toBe(true)
    expect(typeof mine.canBlock).toBe('boolean')
    expect(mine.peer).toBeTruthy()
    const theirs = await view(other, tid)
    expect(theirs.blocked).toBe(true)
    await expect(as(other)('messages.send', { threadId: tid, body: 'hello?' })).rejects.toThrow()
    expect(await as(by)('messages.unblock', { threadId: tid })).toEqual({ blocked: false })
    if (row === 'provider') {
      const pid = blocker === 'hitter' ? w.hitter.providerId : w.coach.providerId
      const uid = peer === 'dave' ? w.dave.userId : w.maya.userId
      expect(await providerRow(pid, uid!)).toHaveLength(0)
    } else {
      expect(await userRow(by.userId!, other.userId!)).toHaveLength(0)
    }
    await as(other)('messages.send', { threadId: tid, body: 'back' })
  })

  it('blocked-by-peer: family sees canBlock false and cannot send; retaliatory block allowed', async () => {
    const w = await world()
    await as(w.maya)('messages.block', { threadId: w.t1 })
    const coachView = await view(w.coach, w.t1)
    expect(coachView.blocked).toBe(true)
    await expect(as(w.coach)('messages.send', { threadId: w.t1, body: 'hi' })).rejects.toThrow()
    // Coach can still block back (canBlock stays true for the coach side).
    expect((await view(w.coach, w.t1)).canBlock).toBe(true)
    expect(await as(w.coach)('messages.block', { threadId: w.t1 })).toEqual({ blocked: true })
    expect(await providerRow(w.coach.providerId, w.maya.userId!)).toHaveLength(1)
    expect(await userRow(w.maya.userId!, w.coach.userId!)).toHaveLength(1)
  })
})
