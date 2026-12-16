import sharp from 'sharp'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inDays, inviteCode, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { weekdayOf as weekdayOfDate } from '@/lib/time'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)

const everyone = (who: Actor, extra: Record<string, unknown> = {}) => as(who)('account.update', { findVisibility: 'everyone', ...extra })
const usernameOf = async (who: Actor) => (await as(who)('account.get', {})).username
const names = async (who: Actor, query: string) => (await as(who)('players.search', { query })).results.map((r) => r.name)
const addKid = (parent: Actor, name: string) =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })

describe('@username', () => {
  it('makes one from the name at sign-up, or takes the one picked, saved in lower case', async () => {
    const maya = await makeUser('Maya Chen')
    expect(await usernameOf(maya)).toBe('mayachen')
    expect((await as(maya)('account.me', {}))!.username).toBe('mayachen')
    const twin = await makeUser('Maya Chen')
    expect(await usernameOf(twin)).toMatch(/^mayachen\d{1,4}$/)
    const fresh = await makeUser('Pat', { onboard: false })
    const { username } = await as(fresh)('account.suggestUsername', { name: 'Maya Chen' })
    expect(username).toMatch(/^mayachen\d{1,4}$/)
    await expect(as(fresh)('onboarding.complete', { displayName: 'Pat Lee', username: 'MAYACHEN', adult: true, playsTennis: true, level: { tier: 'beginner' } }))
      .rejects.toMatchObject({ code: 'conflict', message: '@mayachen is taken. Try another.', details: { reason: 'username_taken', field: 'username' } })
    await as(fresh)('onboarding.complete', { displayName: 'Pat Lee', username: '@PatL', adult: true, playsTennis: true, level: { tier: 'beginner' } })
    expect(await usernameOf(fresh)).toBe('patl')
    expect((await as(fresh)('account.suggestUsername', { name: 'É' })).username).toMatch(/^eplayer/)
  })

  it('can be changed, is saved in lower case with dots allowed, and refuses bad, reserved or taken names', async () => {
    const [maya, dana] = [await makeUser('Maya Chen'), await makeUser('Dana Cruz')]
    await as(maya)('account.update', { username: ' @AlexRivera.Tennis ' })
    expect(await usernameOf(maya)).toBe('alexrivera.tennis')
    await as(maya)('account.update', { username: 'Maya_C' })
    expect(await usernameOf(maya)).toBe('maya_c')
    await expect(as(dana)('account.update', { username: 'MAYA_C' })).rejects.toMatchObject({ code: 'conflict', message: '@maya_c is taken. Try another.', details: { reason: 'username_taken' } })
    for (const bad of ['ab', 'has space', 'a'.repeat(21), 'dash-name', 'é_name']) {
      await expect(as(dana)('account.update', { username: bad })).rejects.toMatchObject({ code: 'bad_request', message: expect.stringContaining('Use 3 to 20 letters, numbers, dots or underscores.') })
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
    expect((await as(dana)('messages.contacts', {})).others).toEqual([{ label: 'Maya Chen', username: 'acehitter', target: { userId: maya.userId }, area: null, ntrp: null, utr: null, roleLabel: 'Player', junior: false }])
    expect((await as(dana)('messages.search', { q: '@ace' })).threads.map((t) => t.id)).toEqual([threadId])
  })

  it('stays hidden in groups until Show your name is on, like the name and photo', async () => {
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
    expect((await as(coach)('messages.contacts', {})).students).toEqual([{ label: 'Maya Chen', username: 'mayachen', target: { playerId: maya.playerId }, area: null, ntrp: null, utr: null, roleLabel: 'Player', junior: false }])
    expect((await as(coach)('clients.list', { search: '@mayach' })).map((c) => [c.playerName, c.contactUsername])).toEqual([['Maya Chen', 'mayachen']])
    expect(await as(coach)('people.get', { playerId: maya.playerId })).toMatchObject({ contactName: 'Maya Chen', contactUsername: 'mayachen' })
    expect((await as(maya)('messages.contacts', {})).coaches).toEqual([{ label: 'Alex Rivera', username: 'alexrivera', target: { providerId: coach.providerId }, area: null, ntrp: null, utr: null, roleLabel: 'Coach', junior: false }])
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
    expect((await as(dave)('family.list', {})).map((p) => [p.displayName, p.upcomingCount, p.settling])).toEqual([['Dave Kim', 0, false], ['Leo Kim', 1, false], ['Mia Kim', 1, false]])
    await expect(as(dave)('family.removeJunior', { playerId: mia.id })).rejects.toMatchObject({
      code: 'conflict', message: 'Mia has 1 booking coming up. Cancel it first.', details: { reason: 'kid_has_upcoming', title: 'Can’t remove Mia yet', upcomingCount: 1 },
    })
    const { sessionIds: [second] } = await makeSeries(coach, { audience: 'juniors', capacity: 4, repeatWeekdays: null, levelTiers: ['green_ball'], startDate: inDays(9) })
    await as(dave)('bookings.create', { sessionId: second, playerIds: [leo.id] })
    await expect(as(dave)('family.removeJunior', { playerId: leo.id })).rejects.toMatchObject({ message: 'Leo has 2 bookings coming up. Cancel them first.', details: { upcomingCount: 2 } })
    await startSession(sessionId)
    const miaBooking = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_id = $1`, [mia.id]))[0].id
    await as(coach)('bookings.attendance', { bookingId: miaBooking, outcome: 'attended' })
    await as(coach)('clients.update', { playerId: mia.id, notes: 'Great forehand' })
    await as(dave)('family.removeJunior', { playerId: mia.id })

    expect((await as(dave)('family.list', {})).map((p) => p.displayName)).toEqual(['Dave Kim', 'Leo Kim'])
    expect((await as(dave)('me.get', {})).groups[1].rows.map((r) => r.title)).toEqual(['Leo Kim', 'Add your child'])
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

describe('removing a kid right after a lesson', () => {
  it('doesn’t count a lesson that has ended as coming up, but waits for its payment to settle', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { audience: 'juniors', capacity: 4, repeatWeekdays: null, levelTiers: ['green_ball'] })
    const dave = await makeUser('Dave Kim')
    const mia = await addKid(dave, 'Mia Kim')
    const { booking } = await as(dave)('bookings.create', { sessionId, playerIds: [mia.id] })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [sessionId])
    expect((await as(dave)('family.list', {})).find((p) => p.id === mia.id)).toMatchObject({ upcomingCount: 0, settling: true })
    await expect(as(dave)('family.removeJunior', { playerId: mia.id })).rejects.toMatchObject({
      code: 'conflict', message: 'Payments for lessons that just ended go through within a few hours.', details: { reason: 'kid_payments_settling', title: 'Can’t remove Mia yet' },
    })
    await as(coach)('bookings.attendance', { bookingId: booking.id, outcome: 'attended' })
    expect((await as(dave)('family.list', {})).find((p) => p.id === mia.id)).toMatchObject({ upcomingCount: 0, settling: false })
    await as(dave)('family.removeJunior', { playerId: mia.id })
  })
})

describe('Me for coaches and paid hitters', () => {
  it('counts and lists as Students only people who booked a lesson or signed up for a camp, current or past', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const [maya, dana, joined] = [await makeUser('Maya Chen'), await makeUser('Dana Cruz'), await makeUser('Jo Join')]
    await as(maya)('bookings.create', { sessionId })
    const { booking } = await as(dana)('bookings.create', { sessionId })
    await as(dana)('bookings.cancel', { bookingId: booking.id })
    await as(coach)('clients.update', { playerId: dana.playerId, status: 'archived' })
    await as(joined)('clients.join', { code: await inviteCode(coach) })
    await as(coach)('offerings.create', { kind: 'private', title: 'Private', capacity: 1, priceCents: 0, methods: [], startDate: inDays(6), startTime: '10:00', durationMinutes: 60, allowOverlap: true, holidays: 'keep', forPlayerId: joined.playerId } as never)
    expect(await db.query(`SELECT status FROM bookings WHERE player_id = $1`, [joined.playerId])).toEqual([{ status: 'invited' }])
    const rows = (await as(coach)('me.get', {})).groups.find((g) => g.key === 'coaching')!.rows
    expect(rows.find((r) => r.key === 'students')!.title).toBe('Students · 2')
    expect((await as(coach)('clients.list', { booked: true, includeArchived: true })).map((c) => c.playerName)).toEqual(['Dana Cruz', 'Maya Chen'])
    expect((await as(coach)('clients.list', { booked: true })).map((c) => c.playerName)).toEqual(['Maya Chen'])
    expect((await as(coach)('clients.list', {})).map((c) => c.playerName)).toEqual(['Jo Join', 'Maya Chen'])
  })

  it('lists every lesson type, Private included, current first then past', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true, hitting: true })
    const weekly = (await makeSeries(coach, { title: 'Weekly clinic', repeatWeekdays: [new Date().getDay()], endDate: inDays(60) })).offering
    const privateOne = (await makeSeries(coach, { kind: 'private', title: 'Private', capacity: 1, repeatWeekdays: null, startDate: inDays(3) })).offering
    const done = (await makeSeries(coach, { title: 'Old clinic', repeatWeekdays: null })).offering
    await db.query(`UPDATE sessions SET starts_at = now() - interval '3 days', ends_at = now() - interval '3 days' + interval '1 hour' WHERE offering_id = $1`, [done.id])
    const stopped = (await makeSeries(coach, { title: 'Stopped', repeatWeekdays: null, startDate: inDays(4) })).offering
    await as(coach)('offerings.archive', { offeringId: stopped.id })
    const hit = (await makeSeries(coach, { kind: 'hitting', title: 'Hit', capacity: 1, repeatWeekdays: null })).offering
    const campInput = (title: string, from: number) => ({
      title, audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: inDays(from), endDate: inDays(from + 2), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 30000 }], waiverBody: 'Risks.',
    }) as never
    const summer = (await as(coach)('events.create', campInput('Summer Camp', 14))).event
    const called = (await as(coach)('events.create', campInput('Called off', 20))).event
    await as(coach)('events.publish', { eventId: called.id } as never)
    await as(coach)('events.cancel', { eventId: called.id })
    const lessons = await as(coach)('offerings.all', { kind: 'lessons' })
    expect(lessons.current.map((o) => o.id)).toEqual([weekly.id, privateOne.id, summer.id])
    expect(lessons.past.map((o) => o.id)).toEqual([called.id, stopped.id, done.id])
    expect(lessons.current.find((o) => o.id === privateOne.id)).toMatchObject({ type: 'offering', kindLabel: 'Lesson', summary: expect.any(String) })
    expect(lessons.current.at(-1)).toMatchObject({ type: 'event', kind: 'camp', kindLabel: 'Camp', title: 'Summer Camp', priceText: '$300', statusLabel: 'Draft',
      cancelText: expect.stringMatching(/^Free to cancel until /), summary: expect.stringContaining('$300') })
    expect(lessons.past[0]).toMatchObject({ type: 'event', statusLabel: 'Cancelled' })
    expect(await as(coach)('offerings.all', { kind: 'hitting' })).toMatchObject({ current: [{ id: hit.id, type: 'offering' }], past: [] })
    const rows = (await as(coach)('me.get', {})).groups.find((g) => g.key === 'coaching')!.rows
    expect(rows.slice(0, 3).map((r) => [r.key, r.title, r.path])).toEqual([['lessons', 'Lessons', '/lessons'], ['hitting', 'Paid hitting', '/hitting'], ['students', 'Students · 0', '/students']])
    expect(rows.map((r) => r.key)).not.toContain('bio')
  })
})

describe('review fixes', () => {
  it('never lets a booking and a removal of the same kid both go through', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    for (let i = 0; i < 4; i++) {
      const { sessionIds: [sessionId] } = await makeSeries(coach, { audience: 'juniors', capacity: 4, repeatWeekdays: null, levelTiers: ['green_ball'], startDate: inDays(3 + i) })
      const dave = await makeUser(`Dave ${i}`)
      const kid = await addKid(dave, `Kid ${i}`)
      const [removed, booked] = await Promise.allSettled([
        as(dave)('family.removeJunior', { playerId: kid.id }),
        as(dave)('bookings.create', { sessionId, playerIds: [kid.id] }),
      ])
      expect([removed.status, booked.status]).not.toEqual(['fulfilled', 'fulfilled'])
      const open = await db.query(`SELECT 1 FROM bookings b JOIN players p ON p.id = b.player_id WHERE p.id = $1 AND p.removed_at IS NOT NULL AND b.status IN ('held','requested','confirmed','invited','waitlisted','offered')`, [kid.id])
      expect(open).toEqual([])
    }
  })

  it('refuses a photo, a camp sign-up or a booking for a kid already removed', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { audience: 'juniors', capacity: 4, repeatWeekdays: null, levelTiers: ['green_ball'] })
    const dave = await makeUser('Dave Kim')
    const mia = await addKid(dave, 'Mia Kim')
    await as(dave)('family.removeJunior', { playerId: mia.id })
    const image = (await sharp({ create: { width: 64, height: 64, channels: 3, background: 'red' } }).png().toBuffer()).toString('base64')
    await expect(as(dave)('photos.set', { playerId: mia.id, image })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(dave)('bookings.create', { sessionId, playerIds: [mia.id] })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('refuses usernames that look official or like a deleted account, in any letter case', async () => {
    const dana = await makeUser('Dana Cruz')
    for (const name of ['vamo_support', 'VamoverseHelp', 'myvamo', 'admin1', 'Support_Team', 'staffer', 'OfficialDana', 'moderator9', 'system_x', 'deleted_0123456789ab', 'Deleted_x', 'help']) {
      await expect(as(dana)('account.update', { username: name })).rejects.toMatchObject({ code: 'bad_request', details: { reason: 'username_reserved' } })
    }
    expect((await as(dana)('account.suggestUsername', { name: 'Admin Vamo' })).username).toMatch(/^player/)
  })

  it('gives two people with the same name different usernames when they sign up at the same moment', async () => {
    const [a, b] = [await makeUser('Lee Park', { onboard: false }), await makeUser('Lee Park', { onboard: false })]
    const done = await Promise.all([a, b].map((who) => as(who)('onboarding.complete', { displayName: 'Lee Park', adult: true, playsTennis: true, level: { tier: 'beginner' } })))
    const names = done.map((d) => d!.actor.username)
    expect(new Set(names).size).toBe(2)
    expect(names).toContain('leepark')
  })

  it('stops a parent whose only kid was removed from booking the coach’s clients-only lessons', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { sessionIds: [juniors] } = await makeSeries(coach, { audience: 'juniors', capacity: 4, repeatWeekdays: null, levelTiers: ['green_ball'] })
    const { sessionIds: [clientsOnly] } = await makeSeries(coach, { visibility: 'clients', capacity: 4, repeatWeekdays: null, startTime: '08:00' })
    const sarah = await makeUser('Sarah Patel')
    const ava = await addKid(sarah, 'Ava Patel')
    const { booking } = await as(sarah)('bookings.create', { sessionId: juniors, playerIds: [ava.id] })
    await as(sarah)('bookings.cancel', { bookingId: booking.id })
    await as(sarah)('family.removeJunior', { playerId: ava.id })
    await expect(as(sarah)('bookings.create', { sessionId: clientsOnly })).rejects.toThrow('people the coach already coaches')
  })

  it('renames a player on their open camp sign-ups too', async () => {
    const coach = await makeProvider('Alex Rivera')
    const detail = await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: ['cash'], capacity: 4,
      schedule: { startDate: inDays(14), endDate: inDays(15), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Both days', priceCents: 20000 }],
    } as never)
    await as(coach)('events.publish', { eventId: detail.event.id })
    const optionId = (await as(coach)('events.get', { eventId: detail.event.id })).options[0].id
    const maya = await makeUser('Maya Chen')
    await as(maya)('events.register', { eventId: detail.event.id, optionId, playerId: maya.playerId, photoConsent: true, method: 'cash' } as never)
    await as(maya)('account.update', { displayName: 'Maya Lin' })
    expect(await db.query(`SELECT player_name FROM event_registrations WHERE player_id = $1`, [maya.playerId])).toEqual([{ player_name: 'Maya Lin' }])
  })
})

describe('row lines for the tour', () => {
  it('gives each lesson and camp a price line and a cancel line, and each client row a rating', async () => {
    const coach = await makeProvider('Alex Rivera')
    await db.query(`UPDATE providers SET cancel_window_hours = 24 WHERE id = $1`, [coach.providerId])
    await makeSeries(coach, { title: 'Paid clinic', priceCents: 9000, methods: ['cash'], repeatWeekdays: null })
    await makeSeries(coach, { title: 'Free clinic', repeatWeekdays: null, startDate: inDays(3) })
    const camp = (await as(coach)('events.create', {
      title: 'Camp', audience: 'adults', methods: ['cash'], capacity: 4,
      schedule: { startDate: inDays(14), endDate: inDays(15), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Both days', priceCents: 20000 }, { label: 'Day one', priceCents: 12000, dates: [inDays(14)] }],
    } as never)).event
    const { current } = await as(coach)('offerings.all', { kind: 'lessons' })
    expect(current.map((c) => [c.title, c.priceText, c.cancelText])).toEqual([
      ['Paid clinic', '$90', 'Free to cancel until 24 hours before.'],
      ['Free clinic', 'Free', 'Free to cancel.'],
      ['Camp', 'from $120', expect.stringMatching(/^Free to cancel until \w{3}, \w{3} \d{1,2}\.$/)],
    ])
    expect(current.at(-1)!.id).toBe(camp.id)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null, startDate: inDays(4) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.setLevel', { playsTennis: true, level: { utrSingles: 4.5 } })
    await as(maya)('bookings.create', { sessionId })
    expect((await as(coach)('clients.list', {})).map((c) => [c.playerName, c.ratingText])).toEqual([['Maya Chen', 'UTR 4.5']])
  })
})

describe('the Me money row', () => {
  it('is titled Money, with the line as detail', async () => {
    const coach = await makeProvider('Alex Rivera')
    const moneyRow = async (who: Actor) => (await as(who)('me.get', {})).groups.find((g) => g.key === 'money')!.rows[0]
    expect(await moneyRow(coach)).toMatchObject({ key: 'money', title: 'Money', path: '/money', detail: 'Set up how you get paid' })
    await as(coach)('payHow.update', { venmoHandle: 'alex-rivera' })
    expect(await moneyRow(coach)).toMatchObject({ title: 'Money', detail: '$0 in the last 30 days' })
    expect(await moneyRow(await makeUser('Maya Chen'))).toMatchObject({ title: 'Money', detail: 'Nothing to pay' })
  })
})

describe('lesson times across a daylight saving change', () => {
  const local = (at: Date | string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(at))

  it('generates weekly sessions at the same wall-clock time on both sides of the November change', async () => {
    const { expand } = await import('@/server/modules/schedule/recurrence')
    const spec = { timezone: 'America/Los_Angeles', startDate: '2026-10-23', startTime: '15:30', durationMinutes: 75, slotsPerDay: 1, repeatWeekdays: [5], repeatEveryWeeks: 1, endDate: '2026-11-13' }
    expect(expand(spec, '2026-10-23', '2026-11-13').map((o) => local(o.startsAt))).toEqual(['Oct 23, 3:30 PM', 'Oct 30, 3:30 PM', 'Nov 6, 3:30 PM', 'Nov 13, 3:30 PM'])
  })

  it('shows the same time on Lessons and the public page for a series that started before the change; only a moved date differs', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { offering, sessionIds } = await makeSeries(coach, { title: 'Junior Development', startTime: '15:30', durationMinutes: 75, repeatWeekdays: [weekdayOfDate(inDays(3))], endDate: inDays(40), capacity: 6 })
    await db.query(`UPDATE offerings SET start_date = '2026-10-23' WHERE id = $1`, [offering.id])
    const card = (await as(coach)('offerings.all', { kind: 'lessons' })).current.find((o) => o.id === offering.id)!
    expect(card.summary).toContain('3:30 – 4:45 PM')
    const [{ slug }] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId])
    const times = async () => (await as(null)('schedule.public', { slug })).sessions.filter((x) => x.offeringId === offering.id).map((x) => local(x.startsAt).split(', ')[1])
    expect(new Set(await times())).toEqual(new Set(['3:30 PM']))
    await as(coach)('sessions.move', { sessionId: sessionIds[0], startTime: '16:30' })
    expect((await times())[0]).toBe('4:30 PM')
    expect((await as(coach)('offerings.all', { kind: 'lessons' })).current.find((o) => o.id === offering.id)!.summary).toContain('3:30 – 4:45 PM')
  })
})

describe('rating lines', () => {
  it('always shows NTRP with one decimal, and UTR and WTN as they are', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const maya = await makeUser('Maya Chen')
    await as(maya)('account.setLevel', { playsTennis: true, level: { ntrp: 3 } })
    expect((await as(maya)('me.get', {})).groups[0].rows[0].detail).toBe('NTRP 3.0')
    await as(maya)('bookings.create', { sessionId })
    expect((await as(coach)('clients.list', {}))[0].ratingText).toBe('NTRP 3.0')
    expect((await as(coach)('people.get', { playerId: maya.playerId })).rating).toBe('NTRP 3.0')
    await as(maya)('account.setLevel', { playsTennis: true, level: { ntrp: null, utrSingles: 4.5, wtn: 22 } })
    expect((await as(maya)('me.get', {})).groups[0].rows[0].detail).toBe('UTR 4.5 · WTN 22')
    expect((await as(coach)('people.get', { playerId: maya.playerId })).rating).toBe('UTR 4.5')
  })
})

describe('kid photos for the parent and the kid’s coaches', () => {
  it('shows a kid’s photo on Me, the coach’s Students list and student page, and the roster; nobody else gets the link', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { audience: 'juniors', capacity: 4, repeatWeekdays: null, levelTiers: ['green_ball'] })
    const [dave, sara] = [await makeUser('Dave Kim'), await makeUser('Sara Lee')]
    const noah = await addKid(dave, 'Noah Kim')
    const mia = await addKid(dave, 'Mia Kim')
    const leo = await addKid(sara, 'Leo Lee')
    const image = (await sharp({ create: { width: 64, height: 64, channels: 3, background: 'red' } }).png().toBuffer()).toString('base64')
    const { photoUrl } = await as(dave)('photos.set', { playerId: mia.id, image })
    await as(dave)('bookings.create', { sessionId, playerIds: [mia.id] })
    await as(sara)('bookings.create', { sessionId, playerIds: [leo.id] })
    const kidRows = (await as(dave)('me.get', {})).groups.find((g) => g.key === 'family')!.rows.filter((r) => r.key.startsWith('kid:'))
    expect(kidRows.map((r) => [r.title, r.photoUrl])).toEqual([['Mia Kim', photoUrl], ['Noah Kim', null]])
    expect((await as(dave)('family.list', {})).filter((p) => p.guardianUserId).map((p) => p.id)).toEqual([mia.id, noah.id])
    expect((await as(coach)('clients.list', {})).find((c) => c.playerId === mia.id)).toMatchObject({ photoUrl })
    expect(await as(coach)('clients.get', { playerId: mia.id })).toMatchObject({ photoUrl })
    expect((await as(coach)('sessions.roster', { sessionId })).find((r) => r.playerId === mia.id)).toMatchObject({ photoUrl })
    const seenBySara = JSON.stringify([await as(sara)('sessions.view', { sessionId } as never), await as(sara)('me.get', {}), await as(sara)('family.list', {}), await as(sara)('bookings.mine', {} as never)])
    expect(seenBySara).not.toContain(photoUrl)
    await as(coach)('clients.update', { playerId: mia.id, status: 'archived' })
    expect((await as(coach)('clients.list', { includeArchived: true })).find((c) => c.playerId === mia.id)).toMatchObject({ photoUrl: null })
    expect((await as(coach)('sessions.roster', { sessionId })).find((r) => r.playerId === mia.id)).toMatchObject({ photoUrl: null })
    const { photoUrl: noahPhoto } = await as(dave)('photos.set', { playerId: noah.id, image })
    await as(dave)('bookings.create', { sessionId, playerIds: [noah.id] })
    const noahPage = await as(coach)('people.get', { playerId: noah.id })
    expect(noahPage.photoUrl).toBe(noahPhoto)
    expect(noahPage.family.map((f) => [f.name, f.photoUrl])).toEqual([['Mia Kim', null], ['Noah Kim', noahPhoto]])
    expect(JSON.stringify(noahPage)).not.toContain(photoUrl)
  })
})

describe('a coach’s invite for a kid', () => {
  it('isn’t counted as coming up, and is declined quietly when the parent removes the kid', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = await addKid(dave, 'Leo Kim')
    const { requestId } = await as(dave)('connections.request', { userId: coach.userId })
    await as(coach)('connections.accept', { requestId })
    const weekday = weekdayOfDate(inDays(3))
    await as(coach)('offerings.create', { kind: 'private', title: 'Tuesdays', capacity: 1, priceCents: 0, methods: [], startDate: inDays(3), startTime: '16:00', durationMinutes: 60,
      repeatWeekdays: [weekday], endDate: inDays(3 + 28), allowOverlap: true, holidays: 'keep', forPlayerId: leo.id } as never)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings WHERE player_id = $1 AND status = 'invited'`, [leo.id]))[0].n).toBe(5)
    expect((await as(dave)('family.list', {})).find((p) => p.id === leo.id)).toMatchObject({ upcomingCount: 0, settling: false })
    await db.query(`DELETE FROM notifications`)
    await as(dave)('family.removeJunior', { playerId: leo.id })
    expect(await db.query(`SELECT DISTINCT status FROM bookings WHERE player_id = $1`, [leo.id])).toEqual([{ status: 'declined' }])
    expect(await db.query(`SELECT kind FROM notifications WHERE user_id = $1`, [coach.userId])).toEqual([])
  })
})

describe('the public page for someone signed in', () => {
  it('says which sessions you or your kids are booked, invited or waitlisted on; guests get nothing new', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [semi] } = await makeSeries(coach, { kind: 'semi_private', title: 'Semi', capacity: 2, repeatWeekdays: null, startDate: inDays(4) })
    const { sessionIds: [clinic] } = await makeSeries(coach, { title: 'Clinic', capacity: 1, repeatWeekdays: null, startDate: inDays(5) })
    const { sessionIds: [open] } = await makeSeries(coach, { title: 'Open', capacity: 4, repeatWeekdays: null, startDate: inDays(6) })
    const [maya, sarah, dana] = [await makeUser('Maya Chen'), await makeUser('Sarah Patel'), await makeUser('Dana Cruz')]
    await as(maya)('bookings.create', { sessionId: semi })
    await as(sarah)('bookings.create', { sessionId: semi })
    await as(dana)('bookings.create', { sessionId: clinic })
    await as(maya)('bookings.create', { sessionId: clinic })
    const [{ slug }] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId])
    const mine = async (who: Actor | null) => Object.fromEntries((await as(who)('schedule.public', { slug })).sessions.map((s) => [s.id, 'mine' in s ? s.mine : 'none']))
    expect(await mine(maya)).toEqual({ [semi]: 'booked', [clinic]: 'waitlisted', [open]: null })
    expect(await mine(dana)).toEqual({ [semi]: null, [clinic]: 'booked', [open]: null })
    expect(await mine(null)).toEqual({ [semi]: 'none', [clinic]: 'none', [open]: 'none' })
  })
})

describe('camps on the public page for someone signed in', () => {
  it('says signed up, waitlisted or invited for you or your kids; guests get nothing new', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { capacity: 4, repeatWeekdays: null })
    const detail = await as(coach)('events.create', {
      title: 'Fremont Open', audience: 'adults', methods: ['cash'], capacity: 1,
      schedule: { startDate: inDays(14), endDate: inDays(15), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Both days', priceCents: 3000 }],
    } as never)
    const eventId = detail.event.id
    await as(coach)('events.publish', { eventId })
    const optionId = (await as(coach)('events.get', { eventId })).options[0].id
    const [maya, dana, sarah, lee] = [await makeUser('Maya Chen'), await makeUser('Dana Cruz'), await makeUser('Sarah Patel'), await makeUser('Lee Park')]
    await as(maya)('events.register', { eventId, optionId, playerId: maya.playerId, photoConsent: true, method: 'cash' } as never)
    await as(dana)('events.register', { eventId, optionId, playerId: dana.playerId, photoConsent: true, method: 'cash' } as never)
    await as(sarah)('bookings.create', { sessionId })
    await as(coach)('invites.send', { playerIds: [sarah.playerId], eventId })
    const [{ slug }] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId])
    const mine = async (who: Actor | null) => { const e = (await as(who)('schedule.public', { slug })).events.find((x) => x.id === eventId)!; return 'mine' in e ? e.mine : 'none' }
    expect([await mine(maya), await mine(dana), await mine(sarah), await mine(lee), await mine(null)]).toEqual(['signedUp', 'waitlisted', 'invited', null, 'none'])
  })
})
