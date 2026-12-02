import sharp from 'sharp'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const everyone = (who: Actor, extra: Record<string, unknown> = {}) => as(who)('account.update', { findVisibility: 'everyone', ...extra })
const usernameOf = async (who: Actor) => (await as(who)('account.get', {})).username
const names = async (who: Actor, query: string) => (await as(who)('players.search', { query })).results.map((r) => r.name)
const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

describe('@username', () => {
  it('makes one from the name at sign-up, or takes the one picked, unique in any letter case', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await usernameOf(maya)).toBe('mayachen')
    expect((await as(maya)('account.me', {}))!.username).toBe('mayachen')
    const twin = await makeUser('Maya Chen')
    expect(await usernameOf(twin)).toMatch(/^mayachen\d{1,4}$/)
    const fresh = await makeUser('Pat', { onboard: false })
    const { username } = await as(fresh)('account.suggestUsername', { name: 'Maya Chen' })
    expect(username).toMatch(/^mayachen\d{1,4}$/)
    await expect(as(fresh)('onboarding.complete', { displayName: 'Pat Lee', username: 'MAYACHEN', adult: true, playsTennis: true, level: { tier: 'beginner' } }))
      .rejects.toMatchObject({ code: 'conflict', message: 'That username is taken. Try another.', details: { reason: 'username_taken', field: 'username' } })
    await as(fresh)('onboarding.complete', { displayName: 'Pat Lee', username: '@PatL', adult: true, playsTennis: true, level: { tier: 'beginner' } })
    expect(await usernameOf(fresh)).toBe('PatL')
    expect((await as(fresh)('account.suggestUsername', { name: 'É' })).username).toMatch(/^eplayer/)
  })

  it('can be changed, keeps letter case, and refuses bad, reserved or taken names', async () => {
    const [maya, dana] = [await makeUser('Maya Chen'), await makeUser('Dana Cruz')]
    await as(maya)('account.update', { username: 'Maya_C' })
    expect(await usernameOf(maya)).toBe('Maya_C')
    await as(maya)('account.update', { username: 'maya_c' })
    expect(await usernameOf(maya)).toBe('maya_c')
    await expect(as(dana)('account.update', { username: 'MAYA_C' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'username_taken' } })
    for (const bad of ['ab', 'has space', 'a'.repeat(21), 'dot.name']) {
      await expect(as(dana)('account.update', { username: bad })).rejects.toMatchObject({ code: 'bad_request', message: expect.stringContaining('Use 3 to 20 letters, numbers or underscores.') })
    }
    await expect(as(dana)('account.update', { username: 'Admin' })).rejects.toMatchObject({ code: 'bad_request', details: { reason: 'username_reserved' } })
    expect(await usernameOf(dana)).toBe('danacruz')
  })

  it('frees the username when the account is deleted', async () => {
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.delete', { confirm: 'DELETE' })
    const next = await makeUser('Maya Chen')
    expect(await usernameOf(next)).toBe('mayachen')
  })

  it('is searchable in Players (a leading @ matches the start of usernames) and comes back next to the name', async () => {
    const [maya, dana] = [await makeUser('Maya Chen'), await makeUser('Dana Cruz')]
    await everyone(maya)
    await as(maya)('account.update', { username: 'acehitter' })
    expect((await as(dana)('players.search', { query: '@ace' })).results).toMatchObject([{ name: 'Maya Chen', username: 'acehitter' }])
    expect(await names(dana, 'hitter')).toEqual(['Maya Chen'])
    expect(await names(dana, '@hitter')).toEqual([])
    const { requestId } = await as(dana)('connections.request', { userId: maya.userId })
    expect((await as(maya)('connections.requests', {})).incoming[0].person).toMatchObject({ name: 'Dana Cruz', username: 'danacruz' })
    expect((await as(dana)('connections.requests', {})).outgoing[0].person).toMatchObject({ username: 'acehitter' })
    const { threadId } = await as(maya)('connections.accept', { requestId })
    await as(maya)('messages.send', { threadId, body: 'Hi' })
    expect((await as(dana)('messages.threads', {}))[0]).toMatchObject({ title: 'Maya Chen', username: 'acehitter' })
    const read = await as(dana)('messages.read', { threadId })
    expect(read.thread).toMatchObject({ title: 'Maya Chen', username: 'acehitter' })
    expect(read.messages.at(-1)).toMatchObject({ senderName: 'Maya Chen', senderUsername: 'acehitter' })
    expect((await as(dana)('messages.members', { threadId })).members.map((m) => m.username).sort()).toEqual(['acehitter', 'danacruz'])
    expect((await as(dana)('messages.contacts', {})).others).toEqual([{ label: 'Maya Chen', username: 'acehitter', target: { userId: maya.userId } }])
    expect((await as(dana)('messages.search', { q: '@ace' })).threads.map((t) => t.id)).toEqual([threadId])
  })

  it('stays hidden in groups until Show my name is on, like the name and photo', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 6, repeatWeekdays: null })
    const [maya, dana] = [await makeUser('Maya Chen'), await makeUser('Dana Cruz')]
    await as(maya)('bookings.create', { sessionId })
    await as(dana)('bookings.create', { sessionId })
    const { threadId } = await as(coach)('messages.start', { offeringId: offering.id })
    await as(maya)('messages.send', { threadId, body: 'Hi all' })
    expect((await as(dana)('messages.read', { threadId })).messages.at(-1)).toMatchObject({ senderUsername: null })
    expect(JSON.stringify(await as(dana)('messages.members', { threadId }))).not.toContain('mayachen')
    expect((await as(coach)('messages.read', { threadId })).messages.at(-1)).toMatchObject({ senderUsername: 'mayachen' })
    await as(maya)('messages.setShowName', { threadId, show: true })
    expect((await as(dana)('messages.read', { threadId })).messages.at(-1)).toMatchObject({ senderName: 'Maya Chen', senderUsername: 'mayachen' })
  })

  it('comes back in the lesson For list and the client list, where a coach can search by it', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId })
    expect((await as(coach)('messages.contacts', {})).students).toEqual([{ label: 'Maya Chen', username: 'mayachen', target: { playerId: maya.playerId } }])
    expect((await as(coach)('clients.list', { search: '@mayach' })).map((c) => [c.playerName, c.contactUsername])).toEqual([['Maya Chen', 'mayachen']])
    expect(await as(coach)('people.get', { playerId: maya.playerId })).toMatchObject({ contactName: 'Maya Chen', contactUsername: 'mayachen' })
    expect((await as(maya)('messages.contacts', {})).coaches).toEqual([{ label: 'Alex Rivera', username: 'alexrivera', target: { providerId: coach.providerId } }])
  })
})

describe('your name', () => {
  it('is changed from Me and shows everywhere the name is read live', async () => {
    const [maya, dana] = [await makeUser('Maya Chen'), await makeUser('Dana Cruz')]
    await everyone(maya)
    const renamed = (await as(maya)('account.update', { displayName: 'Maya Lin' }))!
    expect((await as(renamed)('account.me', {}))!.displayName).toBe('Maya Lin')
    expect((await as(renamed)('me.get', {})).groups[0].rows[0].title).toBe('Maya Lin')
    expect(await names(dana, 'Maya')).toEqual(['Maya Lin'])
    expect(await usernameOf(maya)).toBe('mayachen')
  })
})

describe('Players near you', () => {
  it('lists your city first, then other cities closest first, then the rest by name; a search still covers everyone', async () => {
    const people: [string, string | null][] = [['Dan Far', 'Santa Rosa'], ['Ann Same', 'palo alto'], ['Eve Unknown', 'Smallville'], ['Fay None', null], ['Cara Near', 'San Jose, CA'], ['Ben Next', 'Mountain View']]
    for (const [name, city] of people) await everyone(await makeUser(name), { city })
    const zed = await makeProvider('Zed Coach')
    await as(zed)('provider.update', { homeArea: 'Cupertino' })
    const maya = await makeUser('Maya')
    await as(maya)('account.update', { city: 'Palo Alto, CA' })
    expect(await names(maya, '')).toEqual(['Ann Same', 'Ben Next', 'Zed Coach', 'Cara Near', 'Dan Far', 'Eve Unknown', 'Fay None'])
    expect(await names(maya, 'a')).toEqual([])
    expect(await names(maya, 'Dan')).toEqual(['Dan Far'])
    await as(maya)('account.update', { city: 'Smallville' })
    expect(await names(maya, '')).toEqual(['Eve Unknown', 'Ann Same', 'Ben Next', 'Cara Near', 'Dan Far', 'Fay None', 'Zed Coach'])
    await as(maya)('account.update', { city: null })
    expect(await names(maya, '')).toEqual(['Ann Same', 'Ben Next', 'Cara Near', 'Dan Far', 'Eve Unknown', 'Fay None', 'Zed Coach'])
  })
})

describe('removing a kid', () => {
  it('is refused while the kid has lessons coming up, then keeps their history with the coach and stops new bookings', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { audience: 'juniors', capacity: 4, repeatWeekdays: null, levelTiers: ['green_ball'] })
    const dave = await makeUser('Dave Kim')
    const mia = await addKid(dave, 'Mia Kim')
    const leo = await addKid(dave, 'Leo Kim')
    const image = (await sharp({ create: { width: 64, height: 64, channels: 3, background: 'red' } }).png().toBuffer()).toString('base64')
    await as(dave)('photos.set', { playerId: mia.id, image })
    await as(dave)('bookings.create', { sessionId, playerIds: [mia.id, leo.id] })
    await expect(as(dave)('family.removeJunior', { playerId: mia.id })).rejects.toMatchObject({
      code: 'conflict', message: expect.stringContaining('Mia has lessons or camps coming up. Cancel them first, then remove Mia.'), details: { reason: 'kid_has_upcoming' },
    })
    await startSession(sessionId)
    const miaBooking = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_id = $1`, [mia.id]))[0].id
    await as(coach)('bookings.attendance', { bookingId: miaBooking, outcome: 'attended' })
    await as(coach)('clients.update', { playerId: mia.id, notes: 'Great forehand' })
    await as(dave)('family.removeJunior', { playerId: mia.id })

    expect((await as(dave)('family.list', {})).map((p) => p.displayName)).toEqual(['Dave Kim', 'Leo Kim'])
    expect((await as(dave)('me.get', {})).groups[1].rows.map((r) => r.title)).toEqual(['Leo Kim', 'Add child'])
    await expect(as(dave)('bookings.create', { sessionId, playerIds: [mia.id] })).rejects.toMatchObject({ code: 'not_found' })
    expect(await db.query(`SELECT 1 FROM photos WHERE player_id = $1`, [mia.id])).toEqual([])

    const page = await as(coach)('people.get', { playerId: mia.id })
    expect(page).toMatchObject({ playerName: 'Mia Kim', removed: true, notes: 'Great forehand', bookFor: null, photoUrl: null })
    expect(page.history.rows).toMatchObject([{ came: true }])
    expect(page.family.map((f) => f.name)).toEqual(['Leo Kim', 'Mia Kim'])
    expect((await as(coach)('people.get', { playerId: leo.id })).family.map((f) => f.name)).toEqual(['Leo Kim'])
    expect((await as(coach)('clients.list', {})).map((c) => c.playerName)).toEqual(['Leo Kim'])
    expect((await as(coach)('clients.list', { includeArchived: true })).map((c) => [c.playerName, c.status])).toEqual([['Leo Kim', 'active'], ['Mia Kim', 'archived']])
    expect((await as(coach)('messages.contacts', {})).students.map((s) => s.label)).toEqual(['Dave Kim · Leo Kim'])
    expect((await as(coach)('players.search', { query: 'Dave' })).results[0].kids.map((k) => k.name)).toEqual(['Leo Kim'])
    const later = await makeSeries(coach, { audience: 'juniors', capacity: 4, repeatWeekdays: null, levelTiers: ['green_ball'], startDate: inDays(5) })
    await expect(as(coach)('bookings.addPlayer', { sessionId: later.sessionIds[0], playerId: mia.id })).rejects.toMatchObject({ code: 'not_found', message: 'Student not found.' })
    await expect(as(coach)('offerings.create', { kind: 'private', title: 'Private', capacity: 1, priceCents: 0, methods: [], startDate: inDays(6), startTime: '10:00', durationMinutes: 60, allowOverlap: true, holidays: 'keep', forPlayerId: mia.id } as never))
      .rejects.toMatchObject({ code: 'not_found' })
    await expect(as(coach)('invites.send', { playerIds: [mia.id], offeringId: later.offering.id })).rejects.toMatchObject({ code: 'not_found', message: 'Student not found.' })
  })
})

describe('Me for coaches and paid hitters', () => {
  it('lists every lesson type, Private included, current first then past', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
    const weekly = (await makeSeries(coach, { title: 'Weekly clinic', repeatWeekdays: [new Date().getDay()], endDate: inDays(60) })).offering
    const privateOne = (await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, repeatWeekdays: null, startDate: inDays(3) })).offering
    const done = (await makeSeries(coach, { title: 'Old clinic', repeatWeekdays: null })).offering
    await db.query(`UPDATE sessions SET starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '1 hour' WHERE offering_id = $1`, [done.id])
    const stopped = (await makeSeries(coach, { title: 'Stopped', repeatWeekdays: null, startDate: inDays(4) })).offering
    await as(coach)('offerings.archive', { offeringId: stopped.id })
    const hit = (await makeSeries(coach, { kind: 'hitting', title: 'Hit', capacity: 1, repeatWeekdays: null })).offering
    const lessons = await as(coach)('offerings.all', { kind: 'lessons' })
    expect(lessons.current.map((o) => o.id).sort()).toEqual([weekly.id, privateOne.id].sort())
    expect(lessons.past.map((o) => o.id).sort()).toEqual([done.id, stopped.id].sort())
    expect(lessons.current.find((o) => o.id === privateOne.id)).toMatchObject({ kindLabel: expect.any(String), summary: expect.any(String) })
    expect(await as(coach)('offerings.all', { kind: 'hitting' })).toMatchObject({ current: [{ id: hit.id }], past: [] })
    const rows = (await as(coach)('me.get', {})).groups.find((g) => g.key === 'coaching')!.rows
    expect(rows.slice(0, 3).map((r) => [r.key, r.title, r.path])).toEqual([['lessons', 'Lessons', '/lessons'], ['hitting', 'Paid hitting', '/hitting'], ['students', 'Students · 0', '/students']])
    expect(rows.map((r) => r.key)).not.toContain('bio')
  })
})
