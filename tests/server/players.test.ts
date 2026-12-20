import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(async () => { vi.stubEnv('VAMO_REPORT_V3', '0'); await resetDb() })
afterEach(() => { vi.unstubAllEnvs() })

const names = async (who: Actor, query: string) => (await as(who)('players.search', { query })).results.map((r) => r.name)
const phoneOf = async (who: Actor) => (await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [who.userId]))[0].phone
const everyone = (who: Actor) => as(who)('account.update', { findVisibility: 'everyone' })
const connectPair = async (from: Actor, to: Actor) => {
  await everyone(to)
  const { requestId } = await as(from)('connections.request', { userId: to.userId })
  return (await as(to)('connections.accept', { requestId })).threadId
}
const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

describe('players search', () => {
  it('finds coaches, paid hitting partners and players by name with their role, area or city and rating', async () => {
    const alex = await makeProvider('Alex Rivera')
    await as(alex)('provider.update', { homeArea: 'Palo Alto' })
    const sam = await makeProvider('Alexa Hit', { coaching: false, hitting: true })
    const maya = await makeUser('Alexis Moore')
    await as(maya)('account.update', { city: 'San Jose', findVisibility: 'everyone' })
    const dana = await makeUser('Dana')
    const { results } = await as(dana)('players.search', { query: 'ale' })
    expect(results.map((r) => [r.name, r.role, r.roleLabel, r.city])).toEqual([
      ['Alex Rivera', 'coach', 'Coach', 'Palo Alto'], ['Alexa Hit', 'hitter', 'Paid hitting', null], ['Alexis Moore', 'player', 'Player', 'San Jose'],
    ])
    expect(results[2]).toMatchObject({ userId: maya.userId, playerId: maya.playerId, providerId: null, ratingText: 'Intermediate', kids: [] })
    expect(results[1]).toMatchObject({ providerId: sam.providerId })
    expect(await names(dana, 'Dana')).toEqual(['Dana'])
  })

  it('never returns kids; a coach sees only their active students’ kids, other players don’t', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    await everyone(dave)
    const mia = await addKid(dave, 'Mia Kim')
    const maya = await makeUser('Maya')
    expect(await names(maya, 'Mia')).toEqual([])
    expect(await names(coach, 'Mia')).toEqual([])
    expect((await as(maya)('players.search', { query: 'Kim' })).results).toMatchObject([{ name: 'Dave Kim', kids: [] }])
    // Non-student kid excluded…
    expect((await as(coach)('players.search', { query: 'Kim' })).results).toMatchObject([{ name: 'Dave Kim', kids: [] }])
    // …active student’s kid included, same shape (name and age only).
    await db.query(`INSERT INTO clients (provider_id, player_id, status, source) VALUES ($1, $2, 'active', 'booking') ON CONFLICT DO NOTHING`, [coach.providerId, mia.id])
    const [found] = (await as(coach)('players.search', { query: 'Kim' })).results
    expect(found.kids).toEqual([{ playerId: expect.any(String), name: 'Mia Kim', age: expect.any(Number) }])
    expect(Object.keys(found.kids[0]).sort()).toEqual(['age', 'name', 'playerId'])
  })

  it('lists a parent who doesn’t play only for coaches', async () => {
    const coach = await makeProvider('Alex Rivera')
    const parent = await makeUser('Pat Parent', { onboard: false })
    await as(parent)('onboarding.complete', { displayName: 'Pat Parent', adult: true, playsTennis: false, booksForKids: true, kids: [{ displayName: 'Leo', birthDate: '2015-01-01', guardianConsent: true, level: { tier: 'green_ball' } }] } as never)
    await db.query(`UPDATE users SET find_visibility = 'everyone' WHERE id = $1`, [parent.userId])
    const maya = await makeUser('Maya')
    expect(await names(maya, 'Pat')).toEqual([])
    expect(await names(coach, 'Pat')).toEqual(['Pat Parent'])
  })

  it('matches a phone number only in full, on a verified number', async () => {
    const maya = await makeUser('Maya')
    await everyone(maya)
    const dana = await makeUser('Dana')
    const phone = await phoneOf(maya)
    expect((await as(dana)('players.search', { query: phone.slice(2, 8) })).results).toEqual([])
    const full = await as(dana)('players.search', { query: `(${phone.slice(2, 5)}) ${phone.slice(5, 8)}-${phone.slice(8)}` })
    expect(full).toMatchObject({ phone, results: [{ name: 'Maya' }] })
    await db.query(`UPDATE users SET phone_verified_at = NULL WHERE id = $1`, [maya.userId])
    expect(await as(dana)('players.search', { query: phone })).toEqual({ phone, results: [] })
    expect((await as(dana)('players.search', { query: 'Maya' })).phone).toBeNull()
  })

  it('follows Who can find you: everyone by default, connections, or none, which hides from everyone', async () => {
    const coach = await makeProvider('Alex Rivera')
    const sam = await makeProvider('Sam Hit', { coaching: false, hitting: true })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId })
    const [dana, friend] = [await makeUser('Dana'), await makeUser('Friend')]
    await connectPair(maya, friend)
    await as(maya)('account.update', { findVisibility: 'connections' })
    expect([(await as(coach)('account.get', {})).findVisibility, (await as(sam)('account.get', {})).findVisibility, (await as(dana)('account.get', {})).findVisibility])
      .toEqual(['everyone', 'everyone', 'everyone'])
    expect([await names(dana, 'Alex'), await names(dana, 'Sam')]).toEqual([['Alex Rivera'], ['Sam Hit']])
    expect(await names(dana, 'Maya')).toEqual([])
    expect((await as(dana)('players.search', { query: await phoneOf(maya) })).results).toEqual([])
    expect((await as(dana)('players.search', { query: `@${maya.username}` })).results).toEqual([])
    await expect(as(dana)('messages.start', { userId: maya.userId })).rejects.toMatchObject({ code: 'not_found' })
    expect(await names(coach, 'Maya')).toEqual(['Maya'])
    expect(await names(friend, 'Maya')).toEqual(['Maya'])
    await as(maya)('account.update', { findVisibility: 'none' })
    expect([await names(dana, 'Maya'), await names(coach, 'Maya'), await names(friend, 'Maya')]).toEqual([[], [], []])
    expect((await as(maya)('messages.start', { userId: friend.userId })).threadId).toEqual(expect.any(String))
    expect((await as(coach)('messages.contacts', {})).students.map((s) => s.label)).toEqual(['Maya'])
    await as(maya)('account.update', { findVisibility: 'everyone' })
    expect(await names(dana, 'Maya')).toEqual(['Maya'])
  })

  it('finds a brand-new player and a brand-new parent with no setting changed', async () => {
    const coach = await makeProvider('Alex Rivera')
    await makeUser('Nina New')
    const parent = await makeUser('Pat Parent', { onboard: false })
    await as(parent)('onboarding.complete', { displayName: 'Pat Parent', adult: true, playsTennis: false, booksForKids: true, kids: [{ displayName: 'Leo', birthDate: '2015-01-01', guardianConsent: true, level: { tier: 'green_ball' } }] } as never)
    expect(await names(coach, 'Nina')).toEqual(['Nina New'])
    expect(await names(coach, 'Pat')).toEqual(['Pat Parent'])
    expect(await names(coach, 'Leo')).toEqual([])
  })

  it('leaves out people blocked either way, by a player or a coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    const threadId = await connectPair(maya, dana)
    await everyone(maya)
    await as(dana)('messages.block', { threadId })
    expect(await names(maya, 'Dana')).toEqual([])
    expect(await names(dana, 'Maya')).toEqual([])
    await as(dana)('messages.unblock', { threadId })
    expect(await names(maya, 'Dana')).toEqual(['Dana'])
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, maya.userId])
    expect(await names(coach, 'Maya')).toEqual([])
    expect(await names(maya, 'Alex')).toEqual([])
  })

  it('needs you signed in and allows 30 searches a minute', async () => {
    await expect(as(null)('players.search', { query: 'Maya' })).rejects.toMatchObject({ code: 'unauthorized' })
    const dana = await makeUser('Dana')
    for (let i = 0; i < 30; i++) await as(dana)('players.search', { query: 'Maya' })
    await expect(as(dana)('players.search', { query: 'Maya' })).rejects.toMatchObject({ code: 'rate_limited' })
  })
})

describe('chats between two players', () => {
  it('is one chat per pair once two players connect, with no limits after that', async () => {
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    await expect(as(maya)('messages.start', { userId: dana.userId })).rejects.toMatchObject({ code: 'forbidden', message: 'Connect with Dana first.', details: { reason: 'not_connected' } })
    const threadId = await connectPair(maya, dana)
    expect((await as(dana)('messages.start', { userId: maya.userId })).threadId).toBe(threadId)
    expect((await as(maya)('messages.start', { userId: dana.userId })).threadId).toBe(threadId)
    for (const body of ['Hi Dana', 'see maya.com', 'Saturday?', 'Hello?']) await as(maya)('messages.send', { threadId, body })
    expect((await as(dana)('messages.threads', {}))[0]).toMatchObject({ id: threadId, kind: 'pair', title: 'Maya', swipeLeft: 'delete', providerId: null })
    expect((await as(maya)('messages.threads', {}))[0]).toMatchObject({ title: 'Dana' })
    expect((await as(dana)('messages.read', { threadId })).thread).toMatchObject({ title: 'Maya', canBlock: true, blocked: false, bookThemIn: null })
  })

  it('lets either player report without blocking, then block; a block stops writes, and Unblock undoes only your own block', async () => {
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    const threadId = await connectPair(maya, dana)
    await as(maya)('messages.send', { threadId, body: 'Hi' })
    expect(await as(dana)('messages.report', { threadId, reason: 'Spam' })).toEqual({ reported: true, blocked: false })
    expect(await db.query(`SELECT provider_id, reported_user_id FROM message_reports`)).toEqual([{ provider_id: null, reported_user_id: maya.userId }])
    expect(await db.query(`SELECT 1 FROM user_blocks`)).toEqual([])
    await as(maya)('messages.send', { threadId, body: 'Hello?' })
    expect(await as(dana)('messages.block', { threadId })).toEqual({ blocked: true })
    await expect(as(maya)('messages.send', { threadId, body: 'Hello?' })).rejects.toMatchObject({ code: 'forbidden', message: 'You can’t message Dana.' })
    expect((await as(maya)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, canBlock: false, cantSend: 'You can’t message Dana.' })
    expect((await as(dana)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, canBlock: true, cantSend: 'You blocked Maya. You can’t message, book or invite each other.' })
    await expect(as(maya)('messages.start', { userId: dana.userId })).rejects.toMatchObject({ code: 'forbidden' })
    await as(maya)('messages.unblock', { threadId })
    await expect(as(maya)('messages.send', { threadId, body: 'Hello?' })).rejects.toMatchObject({ code: 'forbidden' })
    await as(dana)('messages.unblock', { threadId })
    await as(dana)('messages.send', { threadId, body: 'Sorry, hi' })
  })

  it('uses the coach’s 1:1 when one of the two is a coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya')
    const threadId = await connectPair(coach, maya)
    expect((await as(coach)('messages.read', { threadId })).thread).toMatchObject({ kind: 'direct', title: 'Maya' })
    expect((await as(maya)('messages.start', { providerId: coach.providerId })).threadId).toBe(threadId)
    expect((await as(maya)('messages.start', { userId: coach.userId })).threadId).toBe(threadId)
    expect((await as(coach)('messages.start', { userId: maya.userId })).threadId).toBe(threadId)
    for (const body of ['Hi Maya', 'alexrivera.com', 'Want a lesson?', 'Hello?']) await as(coach)('messages.send', { threadId, body })
  })

  it('lets the player report a coach without blocking, then block; keeps blocks from either side out of the coach’s 1:1', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya')
    const threadId = await connectPair(coach, maya)
    await as(coach)('messages.send', { threadId, body: 'Hi Maya' })
    expect((await as(maya)('messages.read', { threadId })).thread).toMatchObject({ canBlock: true, blocked: false })
    expect(await as(maya)('messages.report', { threadId, reason: 'Pushy' })).toEqual({ reported: true, blocked: false })
    expect(await db.query(`SELECT reported_user_id FROM message_reports`)).toEqual([{ reported_user_id: coach.userId }])
    expect(await db.query(`SELECT 1 FROM user_blocks`)).toEqual([])
    await as(coach)('messages.send', { threadId, body: 'Hello?' })
    expect(await as(maya)('messages.block', { threadId })).toEqual({ blocked: true })
    await expect(as(coach)('messages.send', { threadId, body: 'Hello?' })).rejects.toMatchObject({ code: 'forbidden', message: 'You can’t message Maya.' })
    expect((await as(coach)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, canBlock: true, iBlocked: false })
    expect((await as(maya)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, canBlock: true, cantSend: 'You blocked Alex Rivera. You can’t message, book or invite each other.' })
    expect(await names(coach, 'Maya')).toEqual([])
    await expect(as(coach)('messages.start', { userId: maya.userId })).rejects.toMatchObject({ code: 'forbidden' })
    await as(maya)('messages.unblock', { threadId })
    await as(coach)('messages.send', { threadId, body: 'Sorry' })
  })

  it('stops a coach the family blocked from booking or inviting them, and the coach keeps a Block button', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, repeatWeekdays: null })
    const { sessionIds: [other] } = await makeSeries(coach, { title: 'Later', capacity: 4, repeatWeekdays: null, startTime: '08:00' })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId })
    const { threadId } = await as(maya)('messages.start', { providerId: coach.providerId })
    await as(maya)('messages.send', { threadId, body: 'Hi' })
    await as(maya)('messages.block', { threadId })
    expect((await as(maya)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, canBlock: true, iBlocked: true })
    expect((await as(coach)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, canBlock: true, iBlocked: false })
    const refused = { code: 'forbidden', message: 'This isn’t available right now.' }
    await expect(makeSeries(coach, { kind: 'private', title: 'Maya', capacity: 1, repeatWeekdays: null, startTime: '10:00', forPlayerId: maya.playerId })).rejects.toMatchObject(refused)
    await expect(as(coach)('bookings.addPlayer', { sessionId: other, playerId: maya.playerId })).rejects.toMatchObject(refused)
    expect(await as(coach)('invites.send', { playerIds: [maya.playerId], offeringId: offering.id })).toMatchObject({ sent: 0 })
    await as(coach)('messages.block', { threadId })
    expect((await as(coach)('messages.read', { threadId })).thread).toMatchObject({ iBlocked: true })
  })

  it('keeps a coach blocked by another coach in their chat from writing through the coach’s page', async () => {
    const [a, b] = [await makeProvider('Alex Rivera'), await makeProvider('Bea Stone')]
    const threadId = await connectPair(b, a)
    await as(a)('messages.block', { threadId })
    await expect(as(b)('messages.start', { providerId: a.providerId })).rejects.toMatchObject({ code: 'forbidden', message: 'This isn’t available right now.', details: { reason: 'blocked_pair' } })
    await expect(as(a)('messages.start', { providerId: b.providerId })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('can’t leave, switch or show-name a chat between two players, but can hide it', async () => {
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    const threadId = await connectPair(maya, dana)
    await expect(as(maya)('messages.leave', { threadId })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(maya)('messages.setShowName', { threadId, show: true })).rejects.toMatchObject({ code: 'bad_request' })
    await as(dana)('messages.hide', { threadId })
    expect(await as(dana)('messages.threads', {})).toEqual([])
    await as(maya)('messages.send', { threadId, body: 'Still there?' })
    expect((await as(dana)('messages.threads', {})).map((t) => t.id)).toEqual([threadId])
  })
})
