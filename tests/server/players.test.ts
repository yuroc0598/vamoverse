import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const names = async (who: Actor, query: string) => (await as(who)('players.search', { query })).results.map((r) => r.name)
const phoneOf = async (who: Actor) => (await db.query<{ phone: string }>(`SELECT phone FROM users WHERE id = $1`, [who.userId]))[0].phone
const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

describe('players search', () => {
  it('finds coaches, paid hitting partners and players by name with their role, area or city and rating', async () => {
    const alex = await makeProvider('Alex Rivera')
    await as(alex)('provider.update', { homeArea: 'Palo Alto' })
    const sam = await makeProvider('Alexa Hit', { coaching: false, hitting: true })
    const maya = await makeUser('Alexis Moore')
    await as(maya)('account.update', { city: 'San Jose' })
    const dana = await makeUser('Dana')
    const { results } = await as(dana)('players.search', { query: 'ale' })
    expect(results.map((r) => [r.name, r.role, r.roleLabel, r.city])).toEqual([
      ['Alex Rivera', 'coach', 'Coach', 'Palo Alto'], ['Alexa Hit', 'hitter', 'Paid hitting', null], ['Alexis Moore', 'player', 'Player', 'San Jose'],
    ])
    expect(results[2]).toMatchObject({ userId: maya.userId, playerId: maya.playerId, providerId: null, ratingText: 'Intermediate', kids: [] })
    expect(results[1]).toMatchObject({ providerId: sam.providerId })
    expect(await names(dana, 'Dana')).toEqual([])
  })

  it('never returns kids; a coach sees a parent’s kids by name and age only, other players don’t', async () => {
    const coach = await makeProvider('Alex Rivera')
    const dave = await makeUser('Dave Kim')
    await addKid(dave, 'Mia Kim')
    const maya = await makeUser('Maya')
    expect(await names(maya, 'Mia')).toEqual([])
    expect(await names(coach, 'Mia')).toEqual([])
    expect((await as(maya)('players.search', { query: 'Kim' })).results).toMatchObject([{ name: 'Dave Kim', kids: [] }])
    const [found] = (await as(coach)('players.search', { query: 'Kim' })).results
    expect(found.kids).toEqual([{ playerId: expect.any(String), name: 'Mia Kim', age: expect.any(Number) }])
    expect(Object.keys(found.kids[0]).sort()).toEqual(['age', 'name', 'playerId'])
  })

  it('lists a parent who doesn’t play only for coaches', async () => {
    const coach = await makeProvider('Alex Rivera')
    const parent = await makeUser('Pat Parent', { onboard: false })
    await as(parent)('onboarding.complete', { displayName: 'Pat Parent', adult: true, playsTennis: false, booksForKids: true, kids: [{ displayName: 'Leo', birthDate: '2015-01-01', guardianConsent: true, level: { tier: 'green_ball' } }] } as never)
    const maya = await makeUser('Maya')
    expect(await names(maya, 'Pat')).toEqual([])
    expect(await names(coach, 'Pat')).toEqual(['Pat Parent'])
  })

  it('matches a phone number only in full, on a verified number', async () => {
    const maya = await makeUser('Maya')
    const dana = await makeUser('Dana')
    const phone = await phoneOf(maya)
    expect((await as(dana)('players.search', { query: phone.slice(2, 8) })).results).toEqual([])
    const full = await as(dana)('players.search', { query: `(${phone.slice(2, 5)}) ${phone.slice(5, 8)}-${phone.slice(8)}` })
    expect(full).toMatchObject({ phone, results: [{ name: 'Maya' }] })
    await db.query(`UPDATE users SET phone_verified_at = NULL WHERE id = $1`, [maya.userId])
    expect(await as(dana)('players.search', { query: phone })).toEqual({ phone, results: [] })
    expect((await as(dana)('players.search', { query: 'Maya' })).phone).toBeNull()
  })

  it('hides someone with Show me in Find off, except from their coaches and people they already chat with, by name and by phone', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId })
    const [dana, friend] = [await makeUser('Dana'), await makeUser('Friend')]
    const { threadId } = await as(friend)('messages.start', { userId: maya.userId })
    await as(friend)('messages.send', { threadId, body: 'Hi Maya' })
    await as(maya)('account.update', { showInFind: false })
    expect(await as(maya)('account.get', {})).toMatchObject({ showInFind: false })
    expect(await names(dana, 'Maya')).toEqual([])
    expect((await as(dana)('players.search', { query: await phoneOf(maya) })).results).toEqual([])
    await expect(as(dana)('messages.start', { userId: maya.userId })).rejects.toMatchObject({ code: 'not_found' })
    expect(await names(coach, 'Maya')).toEqual(['Maya'])
    expect(await names(friend, 'Maya')).toEqual(['Maya'])
  })

  it('leaves out people blocked either way, by a player or a coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    const { threadId } = await as(maya)('messages.start', { userId: dana.userId })
    await as(maya)('messages.send', { threadId, body: 'Hi' })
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
  it('is one chat per pair, a question for the person who got it, with the first-contact limits until they reply', async () => {
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    const { threadId } = await as(maya)('messages.start', { userId: dana.userId })
    expect((await as(dana)('messages.start', { userId: maya.userId })).threadId).toBe(threadId)
    expect(await as(dana)('messages.threads', {})).toEqual([])
    await expect(as(maya)('messages.send', { threadId, body: 'see maya.com' })).rejects.toMatchObject({ message: 'You can send links once Dana replies.' })
    for (const body of ['Hi Dana', 'Want to hit?', 'Saturday?']) await as(maya)('messages.send', { threadId, body })
    await expect(as(maya)('messages.send', { threadId, body: 'Hello?' })).rejects.toMatchObject({ code: 'forbidden', message: 'You can send more once Dana replies.' })
    expect((await as(dana)('messages.threads', {}))[0]).toMatchObject({ id: threadId, kind: 'pair', title: 'Maya', question: true, swipeLeft: 'delete', providerId: null })
    expect((await as(maya)('messages.threads', {}))[0]).toMatchObject({ title: 'Dana', question: false })
    expect((await as(dana)('messages.read', { threadId })).thread).toMatchObject({ title: 'Maya', question: true, canBlock: true, blocked: false, bookThemIn: null })
    await as(dana)('messages.send', { threadId, body: 'Sure, at the club: club.com' })
    expect((await as(dana)('messages.threads', {}))[0]).toMatchObject({ question: false })
    await as(maya)('messages.send', { threadId, body: 'Great, see maya.com' })
  })

  it('lets either player block or report, so the other can’t write, and Unblock undoes only your own block', async () => {
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    const { threadId } = await as(maya)('messages.start', { userId: dana.userId })
    await as(maya)('messages.send', { threadId, body: 'Hi' })
    expect(await as(dana)('messages.report', { threadId, reason: 'Spam' })).toEqual({ reported: true, blocked: true })
    expect(await db.query(`SELECT provider_id, reported_user_id FROM message_reports`)).toEqual([{ provider_id: null, reported_user_id: maya.userId }])
    await expect(as(maya)('messages.send', { threadId, body: 'Hello?' })).rejects.toMatchObject({ code: 'forbidden', message: 'You can’t message Dana.' })
    expect((await as(maya)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, canBlock: false, cantSend: 'You can’t message Dana.' })
    expect((await as(dana)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, canBlock: true, cantSend: 'You blocked Maya.' })
    await expect(as(maya)('messages.start', { userId: dana.userId })).rejects.toMatchObject({ code: 'not_found' })
    await as(maya)('messages.unblock', { threadId })
    await expect(as(maya)('messages.send', { threadId, body: 'Hello?' })).rejects.toMatchObject({ code: 'forbidden' })
    await as(dana)('messages.unblock', { threadId })
    await as(dana)('messages.send', { threadId, body: 'Sorry, hi' })
  })

  it('uses the coach’s 1:1 when one of the two is a coach, and limits a coach writing first to someone new', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya')
    const { threadId } = await as(coach)('messages.start', { userId: maya.userId })
    expect((await as(maya)('messages.start', { providerId: coach.providerId })).threadId).toBe(threadId)
    expect((await as(maya)('messages.start', { userId: coach.userId })).threadId).toBe(threadId)
    await expect(as(coach)('messages.send', { threadId, body: 'alexrivera.com' })).rejects.toMatchObject({ message: 'You can send links once Maya replies.' })
    for (const body of ['Hi Maya', 'I coach at the club', 'Want a lesson?']) await as(coach)('messages.send', { threadId, body })
    await expect(as(coach)('messages.send', { threadId, body: 'Hello?' })).rejects.toMatchObject({ message: 'You can send more once Maya replies.' })
    await as(maya)('messages.send', { threadId, body: 'Yes please' })
    await as(coach)('messages.send', { threadId, body: 'Book here: alexrivera.com' })
  })

  it('lets the player block and report a coach who wrote to them, and keeps blocks from either side out of the coach’s 1:1', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya')
    const { threadId } = await as(coach)('messages.start', { userId: maya.userId })
    await as(coach)('messages.send', { threadId, body: 'Hi Maya' })
    expect((await as(maya)('messages.read', { threadId })).thread).toMatchObject({ canBlock: true, blocked: false })
    expect(await as(maya)('messages.report', { threadId, reason: 'Pushy' })).toEqual({ reported: true, blocked: true })
    expect(await db.query(`SELECT reported_user_id FROM message_reports`)).toEqual([{ reported_user_id: coach.userId }])
    await expect(as(coach)('messages.send', { threadId, body: 'Hello?' })).rejects.toMatchObject({ code: 'forbidden', message: 'You can’t message Maya.' })
    expect((await as(coach)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, canBlock: true, iBlocked: false })
    expect((await as(maya)('messages.read', { threadId })).thread).toMatchObject({ blocked: true, canBlock: true, cantSend: 'You blocked Alex Rivera.' })
    expect(await names(coach, 'Maya')).toEqual([])
    await expect(as(coach)('messages.start', { userId: maya.userId })).rejects.toMatchObject({ code: 'not_found' })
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
    const refused = { code: 'forbidden', message: 'You can’t book or invite Maya.' }
    await expect(makeSeries(coach, { kind: 'private', title: 'Maya', capacity: 1, repeatWeekdays: null, startTime: '10:00', forPlayerId: maya.playerId })).rejects.toMatchObject(refused)
    await expect(as(coach)('bookings.addPlayer', { sessionId: other, playerId: maya.playerId })).rejects.toMatchObject(refused)
    expect(await as(coach)('invites.send', { playerIds: [maya.playerId], offeringId: offering.id })).toMatchObject({ sent: 0 })
    await as(coach)('messages.block', { threadId })
    expect((await as(coach)('messages.read', { threadId })).thread).toMatchObject({ iBlocked: true })
  })

  it('keeps a coach blocked by another coach in their chat from writing through the coach’s page', async () => {
    const [a, b] = [await makeProvider('Alex Rivera'), await makeProvider('Bea Stone')]
    const { threadId } = await as(b)('messages.start', { userId: a.userId })
    await as(b)('messages.send', { threadId, body: 'Hi Alex' })
    await as(a)('messages.block', { threadId })
    await expect(as(b)('messages.start', { providerId: a.providerId })).rejects.toMatchObject({ code: 'forbidden', message: 'You can’t message Alex Rivera.' })
    await expect(as(a)('messages.start', { providerId: b.providerId })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('can’t leave, switch or show-name a chat between two players, but can hide it', async () => {
    const [maya, dana] = [await makeUser('Maya'), await makeUser('Dana')]
    const { threadId } = await as(maya)('messages.start', { userId: dana.userId })
    await as(maya)('messages.send', { threadId, body: 'Hi' })
    await expect(as(maya)('messages.leave', { threadId })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(as(maya)('messages.setShowName', { threadId, show: true })).rejects.toMatchObject({ code: 'bad_request' })
    await as(dana)('messages.hide', { threadId })
    expect(await as(dana)('messages.threads', {})).toEqual([])
    await as(maya)('messages.send', { threadId, body: 'Still there?' })
    expect((await as(dana)('messages.threads', {})).map((t) => t.id)).toEqual([threadId])
  })
})
