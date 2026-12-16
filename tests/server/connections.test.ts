import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inviteCode, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

const findable = async (name: string) => {
  const who = await makeUser(name)
  await as(who)('account.update', { findVisibility: 'everyone' })
  return who
}

beforeEach(resetDb)

const stateOf = async (who: Actor, other: Actor) => (await as(who)('players.search', { query: other.displayName })).results.find((r) => r.userId === other.userId)?.connection
const notes = (userId: string) => db.query<{ kind: string; title: string; body: string; link: string }>(`SELECT kind, title, body, link FROM notifications WHERE user_id = $1 ORDER BY created_at`, [userId])
const connected = async (a: Actor, b: Actor) => (await db.query(`SELECT 1 FROM connections WHERE user_a = LEAST($1, $2) AND user_b = GREATEST($1, $2)`, [a.userId, b.userId])).length > 0

describe('connection requests', () => {
  it('sends a request with a note, shows it under Requests, and accepting opens the one 1:1 with one first line', async () => {
    const [maya, dana] = [await findable('Maya Lee'), await findable('Dana Cruz')]
    const { requestId, state } = await as(maya)('connections.request', { userId: dana.userId, note: 'Want to hit Saturday?' })
    expect(state).toBe('sent')
    expect(await notes(dana.userId)).toEqual([expect.objectContaining({ kind: 'connection.request', title: 'Maya Lee wants to connect', body: 'Want to hit Saturday?' })])
    expect(await as(dana)('connections.requests', {})).toMatchObject({
      incoming: [{ requestId, note: 'Want to hit Saturday?', person: { userId: maya.userId, name: 'Maya Lee', roleLabel: 'Player', photoUrl: null } }], outgoing: [],
    })
    expect(await as(maya)('connections.requests', {})).toMatchObject({ incoming: [], outgoing: [{ requestId, person: { name: 'Dana Cruz' } }] })
    expect([await stateOf(maya, dana), await stateOf(dana, maya)]).toEqual(['sent', 'received'])
    await expect(as(maya)('messages.start', { userId: dana.userId })).rejects.toMatchObject({ details: { reason: 'not_connected' } })
    const { threadId } = await as(dana)('connections.accept', { requestId })
    expect((await as(maya)('messages.read', { threadId })).messages.map((m) => [m.body, m.system])).toEqual([['Maya and Dana are connected', { kind: 'connected' }]])
    expect(await notes(maya.userId)).toEqual([expect.objectContaining({ kind: 'connection.accepted', title: 'Dana Cruz accepted your request', link: `/messages/${threadId}` })])
    expect([await stateOf(maya, dana), await stateOf(dana, maya)]).toEqual(['connected', 'connected'])
    expect((await as(maya)('messages.start', { userId: dana.userId })).threadId).toBe(threadId)
    await as(maya)('messages.send', { threadId, body: 'See you at court 3' })
    expect(await as(dana)('connections.requests', {})).toEqual({ incoming: [], outgoing: [], past: [{ requestId, person: expect.objectContaining({ userId: maya.userId, name: 'Maya Lee' }), note: 'Want to hit Saturday?', status: 'accepted', direction: 'incoming', decidedAt: expect.any(Date) }] })
    await expect(as(maya)('connections.request', { userId: dana.userId })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'connected' } })
  })

  it('declines silently: the sender still sees it as sent, can’t ask again for 30 days, then can', async () => {
    const [maya, dana] = [await findable('Maya'), await findable('Dana')]
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId })
    expect(await as(dana)('connections.decline', { requestId })).toEqual({ declined: true })
    expect(await notes(maya.userId)).toEqual([])
    expect((await as(maya)('connections.requests', {})).outgoing).toMatchObject([{ requestId }])
    expect(await stateOf(maya, dana)).toBe('sent')
    expect(await stateOf(dana, maya)).toBeNull()
    expect(await as(maya)('connections.request', { userId: dana.userId })).toEqual({ requestId, state: 'sent' })
    expect((await notes(dana.userId)).length).toBe(1)
    await db.query(`UPDATE connection_requests SET created_at = now() - interval '31 days' WHERE id = $1`, [requestId])
    expect((await as(maya)('connections.requests', {})).outgoing).toEqual([])
    const again = await as(maya)('connections.request', { userId: dana.userId })
    expect(again.requestId).not.toBe(requestId)
    await expect(as(dana)('connections.accept', { requestId })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('lets an unanswered request lapse after 30 days exactly like a declined one', async () => {
    const [maya, dana] = [await findable('Maya'), await findable('Dana')]
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId })
    await db.query(`UPDATE connection_requests SET created_at = now() - interval '29 days' WHERE id = $1`, [requestId])
    expect([await stateOf(maya, dana), await stateOf(dana, maya)]).toEqual(['sent', 'received'])
    await db.query(`UPDATE connection_requests SET created_at = now() - interval '31 days' WHERE id = $1`, [requestId])
    expect(await as(maya)('connections.requests', {})).toEqual({ incoming: [], outgoing: [], past: [] })
    expect(await as(dana)('connections.requests', {})).toEqual({ incoming: [], outgoing: [], past: [] })
    expect([await stateOf(maya, dana), await stateOf(dana, maya)]).toEqual([null, null])
    await expect(as(dana)('connections.accept', { requestId })).rejects.toMatchObject({ code: 'not_found' })
    const again = await as(maya)('connections.request', { userId: dana.userId })
    expect(again.requestId).not.toBe(requestId)
    expect(await db.query(`SELECT status FROM connection_requests WHERE id = $1`, [requestId])).toEqual([{ status: 'expired' }])
    await as(dana)('connections.accept', { requestId: again.requestId })
  })

  it('allows one request per pair, points you to theirs if they asked first, and refuses yourself', async () => {
    const [maya, dana] = [await findable('Maya'), await findable('Dana')]
    const first = await as(maya)('connections.request', { userId: dana.userId })
    expect(await as(maya)('connections.request', { userId: dana.userId, note: 'again' })).toEqual(first)
    await expect(as(dana)('connections.request', { userId: maya.userId })).rejects.toMatchObject({ code: 'conflict', message: 'Maya already asked you. Accept it under Requests.', details: { reason: 'they_asked' } })
    await expect(as(maya)('connections.request', { userId: maya.userId })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(maya)('connections.accept', { requestId: first.requestId })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('can’t reach someone blocked either way, or set to connections or none', async () => {
    const [maya, dana, sam] = [await findable('Maya'), await findable('Dana'), await findable('Sam')]
    await db.query(`INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)`, [dana.userId, maya.userId])
    await expect(as(maya)('connections.request', { userId: dana.userId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(dana)('connections.request', { userId: maya.userId })).rejects.toMatchObject({ code: 'not_found' })
    for (const findVisibility of ['connections', 'none'] as const) {
      await as(sam)('account.update', { findVisibility })
      await expect(as(maya)('connections.request', { userId: sam.userId })).rejects.toMatchObject({ code: 'not_found' })
    }
    const coach = await makeProvider('Alex Rivera')
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, maya.userId])
    await expect(as(maya)('connections.request', { userId: coach.userId })).rejects.toMatchObject({ code: 'not_found' })
    expect(await db.query(`SELECT 1 FROM connection_requests`)).toEqual([])
  })

  it('lets the receiver block or report from a request, which declines it and blocks both ways', async () => {
    const [maya, dana, sam] = [await findable('Maya'), await findable('Dana'), await findable('Sam')]
    const { requestId } = await as(maya)('connections.request', { userId: dana.userId, note: 'buy now' })
    expect(await as(dana)('connections.report', { requestId, reason: 'Selling' })).toEqual({ reported: true, blocked: true })
    expect(await db.query(`SELECT reporter_user_id, reported_user_id, reason, conversation_id FROM message_reports`))
      .toEqual([{ reporter_user_id: dana.userId, reported_user_id: maya.userId, reason: 'Selling', conversation_id: null }])
    expect(await as(dana)('connections.requests', {})).toEqual({ incoming: [], outgoing: [], past: [{ requestId, person: expect.objectContaining({ userId: maya.userId }), note: 'buy now', status: 'declined', direction: 'incoming', decidedAt: expect.any(Date) }] })
    expect(await stateOf(dana, maya)).toBeUndefined()
    expect(await stateOf(maya, dana)).toBeUndefined()
    await expect(as(maya)('connections.request', { userId: dana.userId })).rejects.toMatchObject({ code: 'not_found' })
    const second = await as(sam)('connections.request', { userId: dana.userId })
    expect(await as(dana)('connections.block', { requestId: second.requestId })).toEqual({ blocked: true })
    expect(await db.query(`SELECT status FROM connection_requests WHERE id = $1`, [second.requestId])).toEqual([{ status: 'declined' }])
    expect(await connected(sam, dana)).toBe(false)
  })

  it('needs a verified phone and allows 20 requests a day', async () => {
    const unverified = await makeUser('New', { verified: false, onboard: false })
    const dana = await findable('Dana')
    await expect(as(unverified)('connections.request', { userId: dana.userId })).rejects.toMatchObject({ code: 'forbidden', details: { reason: 'phone_not_verified' } })
    const maya = await findable('Maya')
    const people = await Promise.all(Array.from({ length: 21 }, (_, i) => findable(`Person ${i}`)))
    for (const p of people.slice(0, 20)) await as(maya)('connections.request', { userId: p.userId })
    await expect(as(maya)('connections.request', { userId: people[20].userId })).rejects.toMatchObject({ code: 'rate_limited' })
  })
})

describe('what connects', () => {
  it('connects on any booking, even a group one with no 1:1, and on joining through the invite link', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const [maya, dave] = [await findable('Maya'), await findable('Dave')]
    await as(maya)('bookings.create', { sessionId })
    expect(await connected(maya, coach)).toBe(true)
    expect((await as(maya)('messages.threads', {})).filter((t) => t.kind === 'direct')).toEqual([])
    await as(maya)('messages.start', { providerId: coach.providerId })
    const kid = await as(dave)('family.addJunior', { displayName: 'Leo', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: kid.id })
    expect(await db.query(`SELECT source FROM connections WHERE user_a = LEAST($1, $2) AND user_b = GREATEST($1, $2)`, [dave.userId, coach.userId])).toEqual([{ source: 'invite' }])
    expect(await stateOf(coach, dave)).toBe('connected')
    expect((await as(coach)('messages.contacts', {})).students.map((s) => s.label)).toEqual(['Dave · Leo', 'Maya'])
  })

  it('accepts a pending request when the two connect another way, and lists other connections in contacts', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const [maya, dana] = [await findable('Maya'), await findable('Dana')]
    const { requestId } = await as(maya)('connections.request', { userId: coach.userId })
    await as(maya)('bookings.create', { sessionId })
    expect(await db.query(`SELECT status FROM connection_requests WHERE id = $1`, [requestId])).toEqual([{ status: 'accepted' }])
    const { requestId: second } = await as(maya)('connections.request', { userId: dana.userId })
    await as(dana)('connections.accept', { requestId: second })
    expect((await as(maya)('messages.contacts', {})).others).toEqual([{ label: 'Dana', username: dana.username, target: { userId: dana.userId }, area: null, ntrp: null, utr: null, roleLabel: 'Player', junior: false }])
    await as(dana)('account.update', { findVisibility: 'none' })
    await expect(as(maya)('connections.request', { userId: dana.userId })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'connected' } })
    expect((await as(maya)('messages.contacts', {})).others).toEqual([{ label: 'Dana', username: dana.username, target: { userId: dana.userId }, area: null, ntrp: null, utr: null, roleLabel: 'Player', junior: false }])
  })

  it('tells a group member whether they can reply privately to the coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const maya = await findable('Maya')
    await as(maya)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    await as(coach)('messages.setMode', { threadId, mode: 'announcement' })
    expect((await as(maya)('messages.read', { threadId })).thread.replyPrivately).toEqual({ providerId: coach.providerId, connected: true, coach: 'Alex Rivera' })
  })
})
