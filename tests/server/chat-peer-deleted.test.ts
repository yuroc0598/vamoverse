import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, sam] = await Promise.all([makeUser('Maya Chen'), makeUser('Sam Okafor')])
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
  for (const who of [maya, sam]) await as(who)('bookings.create', { sessionId: series.sessionIds[0] })
  await db.query(`UPDATE users SET avatar_url = 'https://img.example/maya.png' WHERE id = $1`, [maya.userId])
  await db.query(`UPDATE users SET avatar_url = 'https://img.example/alex.png' WHERE id = $1`, [coach.userId])
  const mayaThread = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
  const samThread = (await as(sam)('messages.start', { providerId: coach.providerId })).threadId
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = $1`, [coach.userId]))[0].slug
  return { coach, maya, sam, series, mayaThread, samThread, slug }
}

const peerOf = async (who: Actor, threadId: string) => (await as(who)('messages.read', { threadId })).thread.peer
const clearBookings = (where: string, id: string) => db.query(`UPDATE bookings SET status = 'cancelled' WHERE ${where} = $1`, [id])

describe('thread.peer for a deleted account', () => {
  it('a deleted client shows the existing anonymized label, no photo and no profile target, and other clients are unchanged', async () => {
    const w = await world()
    expect(await peerOf(w.coach, w.mayaThread)).toEqual({ label: 'Maya Chen', photoUrl: 'https://img.example/maya.png', shownAs: 'real', profile: { type: 'person', playerId: w.maya.playerId } })
    await clearBookings('booked_by_user_id', w.maya.userId)
    await as(w.maya)('account.delete', { confirm: 'DELETE' })
    expect(await peerOf(w.coach, w.mayaThread)).toEqual({ label: 'Deleted user', photoUrl: null, shownAs: 'real', profile: null })
    expect(await peerOf(w.coach, w.samThread)).toMatchObject({ label: 'Sam Okafor', profile: { type: 'person', playerId: w.sam.playerId } })
  })

  it('leaves live peers, sender projections and the roster unchanged when another account is deleted', async () => {
    const w = await world()
    await as(w.coach)('messages.send', { threadId: w.mayaThread, body: 'Coach to Maya' })
    const groupId = (await as(w.coach)('messages.start', { offeringId: w.series.offering.id })).threadId
    await as(w.sam)('messages.send', { threadId: groupId, body: 'Sam in group' })
    const snapshot = async () => JSON.stringify({
      peer: await peerOf(w.coach, w.samThread),
      sender: (await as(w.coach)('messages.read', { threadId: groupId })).messages.filter((m) => m.body === 'Sam in group').map((m) => [m.senderShownAs, m.senderProfile, m.senderName]),
      members: (await as(w.coach)('messages.members', { threadId: groupId })).members.filter((m) => m.label === 'Sam Okafor').map((m) => [m.shownAs, m.profile, m.label]),
      samPeerForSam: await peerOf(w.sam, w.samThread),
    })
    const before = await snapshot()
    expect(before).toContain('"type":"person"')
    await clearBookings('booked_by_user_id', w.maya.userId)
    await as(w.maya)('account.delete', { confirm: 'DELETE' })
    expect(await snapshot()).toBe(before)
  })

  it('a deleted provider shows the existing anonymized label, no photo and no provider target to its clients', async () => {
    const w = await world()
    expect(await peerOf(w.maya, w.mayaThread)).toEqual({ label: 'Alex Rivera', photoUrl: 'https://img.example/alex.png', shownAs: 'real', profile: { type: 'provider', slug: w.slug } })
    await clearBookings('provider_id', w.coach.providerId)
    await as(w.coach)('account.delete', { confirm: 'DELETE' })
    expect(await peerOf(w.maya, w.mayaThread)).toEqual({ label: 'Deleted user', photoUrl: null, shownAs: 'real', profile: null })
    expect(await peerOf(w.sam, w.samThread)).toEqual({ label: 'Deleted user', photoUrl: null, shownAs: 'real', profile: null })
  })

  it('a deleted friend in a pair thread shows the anonymized label with no photo or target and the existing title', async () => {
    const w = await world()
    const friend = await makeUser('Fran Lee')
    await as(friend)('account.update', { findVisibility: 'everyone' })
    const { requestId } = await as(w.maya)('connections.request', { userId: friend.userId })
    const { threadId } = await as(friend)('connections.accept', { requestId })
    await db.query(`UPDATE users SET avatar_url = 'https://img.example/fran.png' WHERE id = $1`, [friend.userId])
    expect(await peerOf(w.maya, threadId)).toEqual({ label: 'Fran Lee', photoUrl: 'https://img.example/fran.png', shownAs: 'real', profile: null })
    await as(friend)('account.delete', { confirm: 'DELETE' })
    const read = await as(w.maya)('messages.read', { threadId })
    expect(read.thread.peer).toEqual({ label: 'Deleted user', photoUrl: null, shownAs: 'real', profile: null })
    expect(read.thread.title).toBe('Deleted user')
  })
})
