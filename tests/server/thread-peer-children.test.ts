import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { directThread } from '@/server/modules/messaging/messages'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser, notificationsFor, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function coachWorld(name = 'Alex Rivera') {
  const coach = await makeProvider(name)
  await verifySafety(coach)
  await db.query(`UPDATE providers SET rate_private_cents = 8000, private_minutes = 60 WHERE id = $1`, [coach.providerId])
  await db.query(`INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, 3, '09:00', '12:00')`, [coach.providerId])
  return coach
}

async function addKid(dave: Actor, displayName: string) {
  return (await as(dave)('family.addJunior', {
    displayName, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' as const },
  })).id as string
}

async function joinKid(coach: ProviderActor, dave: Actor, kidId: string) {
  await as(dave)('clients.join', { code: await inviteCode(coach), playerId: kidId })
}

const childrenOf = async (viewer: Actor | ProviderActor, threadId: string) =>
  ((await as(viewer)('messages.read', { threadId })) as unknown as { thread: { peer: { children: unknown[] } | null } }).thread.peer?.children

describe('thread peer children', () => {
  it('lists a parent’s two kids with invitable flags', async () => {
    const coach = await coachWorld()
    const dave = await makeUser('Dave Kim')
    const noah = await addKid(dave, 'Noah Kim')
    const leo = await addKid(dave, 'Leo Kim')
    await joinKid(coach, dave, noah)
    await joinKid(coach, dave, leo)
    const threadId = await directThread(db, coach.providerId, dave.userId)
    expect(await childrenOf(coach, threadId)).toEqual([
      { id: leo, name: 'Leo Kim', invitable: true },
      { id: noah, name: 'Noah Kim', invitable: true },
    ])
  })

  it('marks an archived kid not invitable but still listed', async () => {
    const coach = await coachWorld()
    const dave = await makeUser('Eve Parent')
    const kid = await addKid(dave, 'Pip Kim')
    await joinKid(coach, dave, kid)
    await db.query(`UPDATE clients SET status = 'archived' WHERE player_id = $1`, [kid])
    const threadId = await directThread(db, coach.providerId, dave.userId)
    expect(await childrenOf(coach, threadId)).toEqual([{ id: kid, name: 'Pip Kim', invitable: false }])
  })

  it('omits the key entirely for non-parent peers and for non-coach viewers', async () => {
    const coach = await coachWorld()
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    const soloId = await directThread(db, coach.providerId, maya.userId)
    const soloPeer = ((await as(coach)('messages.read', { threadId: soloId })) as unknown as { thread: { peer: Record<string, unknown> } }).thread.peer
    expect('children' in soloPeer).toBe(false)
    const dave = await makeUser('Dave Solo')
    await joinKid(coach, dave, await addKid(dave, 'Solo Kid'))
    const threadId = await directThread(db, coach.providerId, dave.userId)
    const familyPeer = ((await as(dave)('messages.read', { threadId })) as unknown as { thread: { peer: Record<string, unknown> } }).thread.peer
    expect('children' in familyPeer).toBe(false)
  })
})

describe('coach invites a junior to a group session', () => {
  it('books the child invited with the parent as recipient and returns when/price', async () => {
    const coach = await coachWorld()
    const dave = await makeUser('Dave Kim')
    const noah = await addKid(dave, 'Noah Kim')
    await joinKid(coach, dave, noah)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4 })
    const done = (await as(coach)('bookings.addPlayer', { sessionId, playerId: noah })) as unknown as {
      added: number; results: { sessionId: string; status: string; bookingId: string; startsAt: string; priceCents: number }[] }
    expect(done.added).toBe(1)
    expect(done.results[0].status).toBe('invited')
    expect(done.results[0].startsAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(done.results[0].priceCents).toBeDefined()
    const [row] = await db.query<{ status: string; bookedBy: string }>(
      `SELECT status, booked_by_user_id AS "bookedBy" FROM bookings WHERE id = $1`, [done.results[0].bookingId])
    expect(row.status).toBe('invited')
    expect(row.bookedBy).toBe(dave.userId)
    expect(await notificationsFor(dave.userId)).toContain('booking.invited')
    expect(await notificationsFor(coach.userId)).not.toContain('booking.invited')
  })
})
