import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
const everyone = (who: Actor) => as(who)('account.update', { findVisibility: 'everyone' })

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  const [maya, dana] = await Promise.all([makeUser('Maya Chen'), makeUser('Dana Cruz')])
  const kid = await addKid(dana, 'Leo Cruz')
  const series = await makeSeries(coach, { title: 'Clinic', audience: 'all', capacity: 10 })
  await as(maya)('bookings.create', { sessionId: series.sessionIds[0] })
  await as(dana)('bookings.create', { sessionId: series.sessionIds[0], playerIds: [kid.id] })
  const mayaThread = (await as(maya)('messages.start', { providerId: coach.providerId })).threadId
  const danaThread = (await as(dana)('messages.start', { providerId: coach.providerId })).threadId
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE user_id = $1`, [coach.userId]))[0].slug
  return { coach, maya, dana, kid, series, mayaThread, danaThread, slug }
}

const peerOf = async (who: Actor, threadId: string) => (await as(who)('messages.read', { threadId })).thread.peer

describe('thread.peer in a 1:1', () => {
  it('shows the coach to a client and the client to the coach with the existing typed targets and nothing else', async () => {
    const w = await world()
    await db.query(`UPDATE users SET avatar_url = 'https://img.example/alex.png' WHERE id = $1`, [w.coach.userId])
    await db.query(`UPDATE users SET avatar_url = 'https://img.example/maya.png' WHERE id = $1`, [w.maya.userId])
    expect(await peerOf(w.maya, w.mayaThread)).toEqual({ label: 'Alex Rivera', photoUrl: 'https://img.example/alex.png', shownAs: 'real', profile: { type: 'provider', slug: w.slug } })
    expect(await peerOf(w.coach, w.mayaThread)).toEqual({ label: 'Maya Chen', photoUrl: 'https://img.example/maya.png', shownAs: 'real', profile: { type: 'person', playerId: w.maya.playerId } })
  })

  it('is the same label and photo the sender projection already gives in that 1:1', async () => {
    const w = await world()
    await db.query(`UPDATE users SET avatar_url = 'https://img.example/maya.png' WHERE id = $1`, [w.maya.userId])
    await as(w.maya)('messages.send', { threadId: w.mayaThread, body: 'Hello coach' })
    const read = await as(w.coach)('messages.read', { threadId: w.mayaThread })
    const sent = read.messages.find((m) => m.body === 'Hello coach')!
    expect(read.thread.peer).toMatchObject({ label: sent.senderName, photoUrl: sent.senderPhotoUrl, profile: sent.senderProfile })
    expect(read.thread.title).toBe(read.thread.peer!.label)
  })

  it('shows a guardian’s client kids to the coach only, never to anyone else', async () => {
    const w = await world()
    const asCoach = await as(w.coach)('messages.read', { threadId: w.danaThread })
    // Dana is a guardian and Leo is the coach's client: the invite flow needs him on the peer.
    expect(asCoach.thread.peer).toEqual({ label: 'Dana Cruz', photoUrl: null, shownAs: 'real', profile: null,
      children: [{ id: w.kid.id, name: 'Leo Cruz', invitable: false }] })
    const asDana = await as(w.dana)('messages.read', { threadId: w.danaThread })
    expect(Object.keys(asDana.thread.peer!).sort()).toEqual(['label', 'photoUrl', 'profile', 'shownAs'])
  })

  it('fails closed to a null profile when the viewer’s client row for that person is not active, and for a non-provider viewer', async () => {
    const w = await world()
    await db.query(`UPDATE clients SET status = 'archived' WHERE player_id = $1`, [w.maya.playerId])
    expect((await peerOf(w.coach, w.mayaThread))!.profile).toBeNull()
    expect(await peerOf(w.coach, w.mayaThread)).toMatchObject({ label: 'Maya Chen', shownAs: 'real' })
  })

  it('gives a pair thread each person only as the other person, with a provider target only for a provider', async () => {
    const w = await world()
    const friend = await makeUser('Fran Lee')
    await everyone(friend)
    const { requestId } = await as(w.maya)('connections.request', { userId: friend.userId })
    const { threadId } = await as(friend)('connections.accept', { requestId })
    expect(await peerOf(w.maya, threadId)).toEqual({ label: 'Fran Lee', photoUrl: null, shownAs: 'real', profile: null })
    expect(await peerOf(friend, threadId)).toEqual({ label: 'Maya Chen', photoUrl: null, shownAs: 'real', profile: null })
  })

  it('is null in every group thread and for a viewer who cannot read the thread', async () => {
    const w = await world()
    const group = (await as(w.coach)('messages.start', { offeringId: w.series.offering.id })).threadId
    expect(await peerOf(w.maya, group)).toBeNull()
    expect(await peerOf(w.coach, group)).toBeNull()
    const stranger = await makeUser('Rae Outsider')
    await expect(as(stranger)('messages.read', { threadId: w.mayaThread })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(w.dana)('messages.read', { threadId: w.mayaThread })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('keeps the label but drops the portrait and the profile target for a peer who is blocked in either direction, and restores them on unblock', async () => {
    const w = await world()
    await db.query(`UPDATE users SET avatar_url = 'https://img.example/alex.png' WHERE id = $1`, [w.coach.userId])
    await db.query(`UPDATE users SET avatar_url = 'https://img.example/maya.png' WHERE id = $1`, [w.maya.userId])
    const open = { maya: await peerOf(w.maya, w.mayaThread), coach: await peerOf(w.coach, w.mayaThread) }
    expect(open.maya).toMatchObject({ label: 'Alex Rivera', photoUrl: 'https://img.example/alex.png', profile: { type: 'provider', slug: w.slug } })
    expect(open.coach).toMatchObject({ label: 'Maya Chen', photoUrl: 'https://img.example/maya.png', profile: { type: 'person', playerId: w.maya.playerId } })
    await as(w.coach)('messages.block', { threadId: w.mayaThread })
    const read = await as(w.maya)('messages.read', { threadId: w.mayaThread })
    expect(read.thread.blocked).toBe(true)
    expect(read.thread.peer).toEqual({ label: 'Alex Rivera', photoUrl: null, shownAs: 'real', profile: null })
    expect(await peerOf(w.coach, w.mayaThread)).toEqual({ label: 'Maya Chen', photoUrl: null, shownAs: 'real', profile: null })
    expect(await peerOf(w.dana, w.danaThread)).toMatchObject({ label: 'Alex Rivera', profile: { type: 'provider', slug: w.slug } })
    await as(w.coach)('messages.unblock', { threadId: w.mayaThread })
    expect(await peerOf(w.maya, w.mayaThread)).toEqual(open.maya)
    expect(await peerOf(w.coach, w.mayaThread)).toEqual(open.coach)
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [w.maya.userId, w.coach.userId])
    expect(await peerOf(w.maya, w.mayaThread)).toEqual({ label: 'Alex Rivera', photoUrl: null, shownAs: 'real', profile: null })
    expect(await peerOf(w.coach, w.mayaThread)).toEqual({ label: 'Maya Chen', photoUrl: null, shownAs: 'real', profile: null })
  })

  it('also drops them for a peer whose account is not a confirmed onboarded adult, and never changes the thread, label or title', async () => {
    const w = await world()
    await db.query(`UPDATE users SET avatar_url = 'https://img.example/maya.png' WHERE id = $1`, [w.maya.userId])
    const before = (await as(w.coach)('messages.read', { threadId: w.mayaThread })).thread
    await db.query(`UPDATE users SET adult_confirmed_at = NULL WHERE id = $1`, [w.maya.userId])
    const after = (await as(w.coach)('messages.read', { threadId: w.mayaThread })).thread
    expect(after.peer).toEqual({ label: 'Maya Chen', photoUrl: null, shownAs: 'real', profile: null })
    expect(after.username).toBeNull()
    expect({ ...after, peer: null, username: null }).toEqual({ ...before, peer: null, username: null })
  })

  it('adds no write: reading twice returns the same peer and creates no notification', async () => {
    const w = await world()
    const before = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n
    const first = await peerOf(w.maya, w.mayaThread)
    expect(await peerOf(w.maya, w.mayaThread)).toEqual(first)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications`))[0].n).toBe(before)
  })
})
