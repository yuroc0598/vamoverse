import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import * as channels from '@/server/modules/notifications/channels'
import { deliverInviteTexts } from '@/server/modules/notifications/dispatcher'
import { withinInviteTextBudget, withinTextBudget } from '@/server/modules/users/auth'
import { resetDb } from '../helpers/db'
import { inDays, inviteCode, makeProvider, makeSeries, makeUser, verifyMobile, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'

beforeEach(resetDb)
const flushTexts = () => deliverInviteTexts(db, 500)
afterEach(() => {
  vi.restoreAllMocks()
  delete process.env.SMS_DAILY_BUDGET
})

const JO = '+14155550142'
const number = (n: number) => `+1415555${String(1000 + n).padStart(4, '0')}`

const privateLesson = (extra: Record<string, unknown> = {}) => ({
  kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'],
  startDate: inDays(4), startTime: '07:00', durationMinutes: 60, holidays: 'keep', allowOverlap: true, ...extra,
})

const create = (coach: ProviderActor, extra: Record<string, unknown> = {}) => as(coach)('offerings.create', privateLesson(extra) as never)

const pendingNames = async (coach: ProviderActor) => (await as(coach)('invites.page', {})).pending.map((p) => p.name)
const clientIds = async (coach: ProviderActor) => (await as(coach)('clients.list', {})).map((c) => c.playerId)

describe('a lesson for someone who isn’t on Vamoverse yet', () => {
  it('texts a join link once, waits under Not joined yet, and lands in their To do when they join with that number', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    const made = await create(coach, { forPhone: '(415) 555-0142', forName: 'Jo Park' })
    expect(made).toMatchObject({
      booked: 0, booking: null, message: 'Published. Jo Park gets it at (415) 555-0142. You can also share your invite link with them.',
      onlyFor: { playerId: null, name: 'Jo Park', phoneText: '(415) 555-0142', text: 'Only Jo Park ((415) 555-0142) can see this lesson.' },
      offering: { visibility: 'invite', audience: 'adults' },
    })
    expect(made).not.toHaveProperty('invite')
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(1)
    await flushTexts()
    expect(sms.mock.calls[0][0]).toBe(JO)
    await flushTexts()
    expect(sms.mock.calls[0][1]).toBe(`Hi Jo, it’s Alex Rivera. I set up a lesson for you on Vamoverse. Join with this number to accept it: http://localhost:3000/p/alex-rivera?invite=${await inviteCode(coach)}`)
    const weekly = await create(coach, { title: 'Weekly private', forPhone: JO, forName: 'Jo Park', startTime: '09:00', repeatWeekdays: [1], endDate: inDays(30) })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(1)
    expect(await pendingNames(coach)).toEqual(['Jo Park'])
    expect(await db.query(`SELECT count(*)::int AS n FROM bookings WHERE offering_id = ANY($1)`, [[made.offering.id, weekly.offering.id]])).toEqual([{ n: 0 }])

    const jo = await verifyMobile(await makeUser('Jo Park'), JO)
    expect(await as(jo)('clients.join', { code: await inviteCode(coach) })).toEqual({ providerName: 'Alex Rivera', invitedLessons: 2, invitedEvents: 0 })
    expect(await pendingNames(coach)).toEqual([])
    const statuses = await db.query<{ status: string }>(`SELECT status FROM bookings WHERE player_id = $1`, [jo.playerId])
    expect(statuses.length).toBe(1 + weekly.sessionsCreated)
    expect(new Set(statuses.map((s) => s.status))).toEqual(new Set(['invited']))
    const cards = (await as(jo)('todo.list', {})).cards
    expect(cards.filter((c) => c.kind === 'invite' || c.kind === 'invite_series').length).toBe(2)
    expect(await as(jo)('clients.join', { code: await inviteCode(coach) })).toEqual({ providerName: 'Alex Rivera', invitedLessons: 0, invitedEvents: 0 })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(1)
  })

  it('someone who joins with another number or an unverified one doesn’t get it, and it keeps waiting under Not joined yet', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    await create(coach, { forPhone: JO, forName: 'Jo Park' })
    const other = await verifyMobile(await makeUser('Sam Lee'), '+14155550199')
    expect(await as(other)('clients.join', { code: await inviteCode(coach) })).toMatchObject({ invitedLessons: 0 })
    const unverified = await makeUser('Jo Park')
    await db.query(`UPDATE users SET phone = $2, phone_verified_at = NULL WHERE id = $1`, [unverified.userId, JO])
    expect(await as(unverified)('clients.join', { code: await inviteCode(coach) })).toMatchObject({ invitedLessons: 0 })
    expect(await pendingNames(coach)).toEqual(['Jo Park'])
    expect(await db.query(`SELECT count(*)::int AS n FROM bookings WHERE player_id = ANY($1)`, [[other.playerId, unverified.playerId]])).toEqual([{ n: 0 }])
    expect(await db.query(`SELECT delivered_at FROM offering_phone_invites`)).toEqual([{ delivered_at: null }])
    const jo = await verifyMobile(await makeUser('Jo Park'), '+14155550188')
    await db.query(`UPDATE users SET phone = NULL WHERE id = $1`, [unverified.userId])
    await verifyMobile(jo, JO)
    expect(await as(jo)('clients.join', { code: await inviteCode(coach) })).toMatchObject({ invitedLessons: 1 })
  })

  it('booking another of the coach’s lessons doesn’t swallow the waiting invite; joining by the link still delivers it', async () => {
    vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    await create(coach, { forPhone: JO, forName: 'Jo Park' })
    const { sessionIds: [open] } = await makeSeries(coach, { title: 'Drills', capacity: 4 })
    const jo = await verifyMobile(await makeUser('Jo Park'), JO)
    await as(jo)('bookings.create', { sessionId: open })
    expect(await pendingNames(coach)).toEqual(['Jo Park'])
    expect(await as(jo)('clients.join', { code: await inviteCode(coach) })).toMatchObject({ invitedLessons: 1 })
    expect(await pendingNames(coach)).toEqual([])
  })

  it('asks for one person, a full number and a name, and only on lessons for one person', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await expect(create(coach, { forPhone: JO, forName: 'Jo', forPlayerId: maya.playerId })).rejects.toMatchObject({ details: { reason: 'for_one_person' } })
    await expect(create(coach, { forPhone: '555-01', forName: 'Jo' })).rejects.toMatchObject({ details: { reason: 'invalid_phone' } })
    await expect(create(coach, { forPhone: JO })).rejects.toMatchObject({ details: { reason: 'name_required' } })
    await expect(create(coach, { forPhone: JO, forName: 'Jo', kind: 'group', capacity: 4 })).rejects.toMatchObject({ details: { reason: 'student_kind' } })
    expect(await as(coach)('offerings.list', {})).toEqual([])
    expect(await pendingNames(coach)).toEqual([])
  })
})

const connectWith = async (coach: ProviderActor, who: Actor) => {
  const { requestId } = await as(who)('connections.request', { userId: coach.userId })
  await as(coach)('connections.accept', { requestId })
}

describe('a number that already has an account', () => {
  it('someone connected gets the invite straight away with no text, labelled with the name the coach typed', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    const maya = await verifyMobile(await makeUser('Maya Chen'), JO)
    await connectWith(coach, maya)
    await create(coach, { forPhone: '415-555-0142', forName: 'Jo Park' })
    await flushTexts()
    expect(sms).not.toHaveBeenCalled()
    const [booking] = await db.query<{ id: string; status: string; name: string }>(`SELECT id, status, player_name AS name FROM bookings WHERE player_id = $1`, [maya.playerId])
    expect(booking).toMatchObject({ status: 'invited', name: 'Jo Park' })
    expect((await as(maya)('todo.list', {})).cards.some((c) => c.kind === 'invite')).toBe(true)
    expect(await pendingNames(coach)).toEqual(['Jo Park'])
    expect(await clientIds(coach)).toEqual([])
    await expect(as(coach)('people.get', { playerId: maya.playerId })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(coach)('progress.get', { playerId: maya.playerId })).rejects.toMatchObject({ code: 'not_found' })
    await as(maya)('bookings.acceptInvite', { bookingId: booking.id, method: 'cash' })
    expect(await clientIds(coach)).toEqual([maya.playerId])
    expect(await pendingNames(coach)).toEqual([])
    expect((await as(coach)('people.get', { playerId: maya.playerId })).playerName).toBe('Maya Chen')
  })

  it('someone not connected gets an app notice with the join link instead of a text; joining connects them and delivers it', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    const maya = await verifyMobile(await makeUser('Maya Chen'), JO)
    await create(coach, { forPhone: JO, forName: 'Maya' })
    await flushTexts()
    expect(sms).not.toHaveBeenCalled()
    expect(await db.query(`SELECT count(*)::int AS n FROM bookings WHERE player_id = $1`, [maya.playerId])).toEqual([{ n: 0 }])
    const [notice] = await db.query<{ title: string; link: string }>(`SELECT title, link FROM notifications WHERE user_id = $1 AND kind = 'invite.connect'`, [maya.userId])
    expect(notice).toEqual({ title: 'Alex Rivera set up a lesson for you', link: `/p/alex-rivera?invite=${await inviteCode(coach)}` })
    expect(await pendingNames(coach)).toEqual(['Maya'])
    expect(await as(maya)('clients.join', { code: await inviteCode(coach) })).toMatchObject({ invitedLessons: 1 })
    expect(await db.query(`SELECT source FROM connections`)).toEqual([{ source: 'phone_invite' }])
    expect((await as(maya)('todo.list', {})).cards.some((c) => c.kind === 'invite')).toBe(true)
    await create(coach, { forPhone: JO, forName: 'Maya', startTime: '11:00' })
    expect(await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'invite.connect'`, [maya.userId])).toEqual([{ n: 1 }])
  })

  it('the coach’s reply is the same for a connection, an account they aren’t connected with, a blocked account, and no account', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const [a, b, c, d] = [await makeProvider('Alex Rivera'), await makeProvider('Sam Okafor'), await makeProvider('Lee Park'), await makeProvider('Ana Ruiz')]
    const maya = await verifyMobile(await makeUser('Maya Chen'), JO)
    await connectWith(a, maya)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [c.providerId, maya.userId])
    const replies = [await create(a, { forPhone: JO, forName: 'Jo Park' }), await create(b, { forPhone: JO, forName: 'Jo Park' }), await create(c, { forPhone: JO, forName: 'Jo Park' }), await create(d, { forPhone: '+14155550143', forName: 'Jo Park' })]
    const shape = (r: (typeof replies)[number]) => ({ booked: r.booked, booking: r.booking, onlyFor: { ...r.onlyFor, phoneText: null, text: null }, message: r.message.replace(/\(415\) 555-014\d/, 'PHONE'), keys: Object.keys(r).sort() })
    expect(new Set(replies.map((r) => JSON.stringify(shape(r)))).size).toBe(1)
    for (const r of replies) {
      expect(JSON.stringify(r)).not.toContain('Maya')
      expect(JSON.stringify(r)).not.toContain(maya.playerId)
    }
    await flushTexts()
    expect(sms.mock.calls.map((call) => call[0])).toEqual(['+14155550143'])
    expect(await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'invite.connect'`, [maya.userId])).toEqual([{ n: 1 }])
    expect(await db.query<{ provider: string }>(`SELECT o.provider_id AS provider FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE b.player_id = $1`, [maya.playerId])).toEqual([{ provider: a.providerId }])
  })
})

describe('who a lesson can be for', () => {
  it('forPlayerId must be a connection, and they join the client list only when they accept', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await expect(create(coach, { forPlayerId: maya.playerId })).rejects.toMatchObject({ details: { reason: 'not_connected' } })
    await connectWith(coach, maya)
    const made = await create(coach, { forPlayerId: maya.playerId })
    expect(made).toMatchObject({ booked: 1, booking: { status: 'invited' }, onlyFor: { playerId: maya.playerId, name: 'Maya Chen' } })
    expect(await clientIds(coach)).toEqual([])
    await as(maya)('bookings.acceptInvite', { bookingId: made.booking!.id, method: 'cash' })
    expect(await clientIds(coach)).toEqual([maya.playerId])
  })

  it('the invite names the guardian as the recipient for a child and the player for an adult', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const maya = await makeUser('Maya Chen')
    await connectWith(coach, maya)
    const adult = await create(coach, { forPlayerId: maya.playerId })
    expect(adult.onlyFor).toMatchObject({ playerId: maya.playerId, name: 'Maya Chen', bookerName: 'Maya Chen' })
    const dave = await makeUser('Dave Kim')
    const leo = await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    await connectWith(coach, dave)
    const child = await create(coach, { forPlayerId: leo.id, startTime: '09:00' })
    expect(child.onlyFor).toMatchObject({ playerId: leo.id, name: 'Leo Kim', bookerName: 'Dave Kim' })
  })

  it('a connected parent’s kid can be picked; the kid becomes a client only when the parent accepts, and the reply says nothing the coach didn’t pick', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-03-03', guardianConsent: true, level: { tier: 'green_ball' } })
    await expect(create(coach, { forPlayerId: leo.id })).rejects.toMatchObject({ details: { reason: 'not_connected' } })
    await connectWith(coach, dave)
    const made = await create(coach, { forPlayerId: leo.id })
    expect(made.onlyFor).toEqual({ playerId: leo.id, name: 'Leo Kim', text: 'Only Leo Kim can see this lesson', phoneText: null, bookerName: 'Dave Kim' })
    expect(JSON.stringify(made).replace(/\b[a-z]{2,4}_[0-9a-f]{32}\b/g, '')).not.toMatch(/2014|birth|green_ball/i)
    expect(await clientIds(coach)).toEqual([])
    await as(dave)('bookings.acceptInvite', { bookingId: made.booking!.id, method: 'cash' })
    expect(await clientIds(coach)).toEqual([leo.id])
  })

  it('a connection who blocked the coach can’t be picked', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await connectWith(coach, maya)
    await db.query(`INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)`, [coach.providerId, maya.userId])
    await expect(create(coach, { forPlayerId: maya.playerId })).rejects.toMatchObject({ code: 'forbidden' })
    expect(await as(coach)('offerings.list', {})).toEqual([])
  })

  it('an empty For is an open time anyone can book, as before', async () => {
    const coach = await makeProvider('Alex Rivera')
    const made = await create(coach, {})
    expect(made).toMatchObject({ onlyFor: null, booked: 0, message: 'Published.' })
    expect(made.offering.visibility).not.toBe('invite')
    expect(await pendingNames(coach)).toEqual([])
  })
})

describe('limits on invite texts', () => {
  it('one text per coach and number every 30 days, even after the coach removes the invite', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    await create(coach, { forPhone: JO, forName: 'Jo Park' })
    const [invite] = (await as(coach)('invites.page', {})).pending
    await as(coach)('clients.removeInvite', { inviteId: invite.id })
    expect(await pendingNames(coach)).toEqual([])
    await create(coach, { forPhone: JO, forName: 'Jo Park', startTime: '10:00' })
    expect(await pendingNames(coach)).toEqual(['Jo Park'])
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(1)
    await db.query(`UPDATE invite_texts SET texted_at = now() - interval '31 days'`)
    await create(coach, { forPhone: JO, forName: 'Jo Park', startTime: '12:00' })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(2)
  })

  it('a coach sends at most 10 invite texts a day, and a number gets at most 3 a day from all coaches', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    for (let i = 0; i < 11; i++) await create(coach, { forPhone: number(i), forName: `Player ${i}`, startTime: `${String(6 + i).padStart(2, '0')}:00` })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(10)
    expect((await pendingNames(coach)).length).toBe(11)
    sms.mockClear()
    for (const name of ['Sam Okafor', 'Lee Park', 'Ana Ruiz', 'Kim Diaz']) await create(await makeProvider(name), { forPhone: JO, forName: 'Jo Park' })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(3)
  })

  it('a coach over their daily cap doesn’t use up a number’s texts for other coaches', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    for (let i = 0; i < 10; i++) await create(coach, { forPhone: number(i), forName: `Player ${i}`, startTime: `${String(6 + i).padStart(2, '0')}:00` })
    for (let i = 0; i < 3; i++) await create(coach, { forPhone: JO, forName: 'Jo Park', startTime: `${String(17 + i)}:00` })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(10)
    sms.mockClear()
    for (const name of ['Sam Okafor', 'Lee Park', 'Ana Ruiz']) await create(await makeProvider(name), { forPhone: JO, forName: 'Jo Park' })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(3)
  })

  it('invite texts stop at half the daily SMS budget, so sign-in codes always have room', async () => {
    process.env.SMS_DAILY_BUDGET = '4'
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValue(true)
    for (let i = 0; i < 3; i++) await create(await makeProvider(`Coach ${i}`), { forPhone: number(i), forName: `Player ${i}` })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(2)
    expect(await withinInviteTextBudget(db)).toBe(false)
    expect(await withinTextBudget(db)).toBe(true)
    expect(await withinTextBudget(db)).toBe(true)
  })

  it('a failed text can be sent with the next lesson', async () => {
    const sms = vi.spyOn(channels, 'sendSms').mockResolvedValueOnce(false).mockResolvedValue(true)
    const coach = await makeProvider('Alex Rivera')
    await create(coach, { forPhone: JO, forName: 'Jo Park' })
    await flushTexts()
    expect(await db.query(`SELECT count(*)::int AS n FROM invite_texts`)).toEqual([{ n: 0 }])
    expect(await db.query(`SELECT count(*)::int AS n FROM invite_text_queue`)).toEqual([{ n: 0 }])
    await create(coach, { forPhone: JO, forName: 'Jo Park', startTime: '10:00' })
    await flushTexts()
    expect(sms).toHaveBeenCalledTimes(2)
    expect(await db.query(`SELECT count(*)::int AS n FROM invite_texts`)).toEqual([{ n: 1 }])
  })
})
