import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import * as channels from '@/server/modules/notifications/channels'
import { deliverPending } from '@/server/modules/notifications/dispatcher'
import { enqueue } from '@/server/modules/notifications/outbox'
import * as tabs from '@/server/modules/users/tabs'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const tokenA = 'a'.repeat(64)
const tokenB = 'b'.repeat(64)

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks() })

type Me = { iconCount: number; tabs: { key: string; badge: number | null }[] }
const me = async (who: Parameters<typeof as>[0]) => (await as(who)('account.me', {})) as unknown as Me
const tab = (m: Me, key: string) => m.tabs.find((t) => t.key === key)!.badge ?? 0

async function world() {
  const coach = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
  await connectPayouts(coach)
  await verifySafety(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, {
    kind: 'hitting', title: 'Winter hitting', capacity: 1, priceCents: 0, methods: [], levelSystem: 'utr', levelMin: 5, levelMax: 8,
    startDate: daysFromToday(9), startTime: '09:00', allowOverlap: true,
  })
  const player = await makeUser('Kai Ito')
  const requested = await as(player)('bookings.create', { sessionId } as never)
  return { coach, player, sessionId, requestId: requested.booking.id as string }
}
const openThread = async (coach: Parameters<typeof as>[0], playerId: string) => (await as(coach)('messages.start', { playerId }) as { threadId: string }).threadId
const say = (who: Parameters<typeof as>[0], threadId: string, body: string) => as(who)('messages.send', { threadId, body } as never)

describe('one authoritative icon count on account.me', () => {
  it('puts the open To do count and the eligible Chat unread on the Chat tab once, shows nothing on Calendar, and the icon count is that same total', async () => {
    const { coach, player, requestId } = await world()
    expect(requestId).toBeTruthy()
    const before = await me(coach) as Me & { chatBadge: { unread: number; todo: number; total: number } }
    expect(tab(before, 'calendar')).toBe(0)
    expect(before.tabs.find((t) => t.key === 'calendar')!.badge).toBeNull()
    expect(tab(before, 'chat')).toBe(1)
    expect(before.chatBadge).toEqual({ unread: 0, todo: 1, total: 1 })
    expect(before.iconCount).toBe(1)
    const thread = await openThread(coach, player.playerId)
    await say(player, thread, 'Hi coach')
    const after = await me(coach) as Me & { chatBadge: { unread: number; todo: number; total: number } }
    expect(after.tabs.find((t) => t.key === 'calendar')!.badge).toBeNull()
    expect(tab(after, 'chat')).toBe(2)
    expect(after.chatBadge).toEqual({ unread: 1, todo: 1, total: 2 })
    expect(after.iconCount).toBe(tab(after, 'chat'))
    expect(after.iconCount).toBe(2)
    expect((await me(player)).iconCount).toBe(0)
  })

  it('a muted conversation contributes nothing, marked unread counts 1, and resolving or reading changes the next count', async () => {
    const { coach, player, requestId } = await world()
    const thread = await openThread(coach, player.playerId)
    await say(player, thread, 'one')
    await say(player, thread, 'two')
    expect((await me(coach)).iconCount).toBe(1 + 2)
    await as(coach)('messages.mute', { threadId: thread, muted: true })
    expect((await me(coach)).iconCount).toBe(1)
    await as(coach)('messages.mute', { threadId: thread, muted: false })
    await as(coach)('messages.read', { threadId: thread } as never)
    expect((await me(coach)).iconCount).toBe(1)
    await as(coach)('messages.markUnread', { threadId: thread, unread: true })
    expect((await me(coach)).iconCount).toBe(2)
    await as(coach)('bookings.decline', { bookingId: requestId })
    expect((await me(coach)).iconCount).toBe(1)
  })

  it('computing it never marks a notification read', async () => {
    const { coach } = await world()
    await enqueue(db, { userId: coach.userId, kind: 'booking.confirmed', title: 'Booked', body: 'x' })
    const before = JSON.stringify(await db.query(`SELECT id, read_at FROM notifications ORDER BY id`))
    await me(coach)
    await me(coach)
    expect(JSON.stringify(await db.query(`SELECT id, read_at FROM notifications ORDER BY id`))).toBe(before)
  })
})

describe('APNs uses the same count', () => {
  it('the push badge is the icon count (To do + unmuted Chat), not the unread notification rows, computed once for two devices', async () => {
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    const { coach, player } = await world()
    const thread = await openThread(coach, player.playerId)
    await say(player, thread, 'Hi coach')
    await as(coach)('devices.register', { token: tokenA, environment: 'sandbox' })
    await as(coach)('devices.register', { token: tokenB, environment: 'production' })
    await db.query(`DELETE FROM notifications`)
    for (const title of ['One', 'Two', 'Three']) await enqueue(db, { userId: coach.userId, kind: 'booking.confirmed', title, body: 'x', link: null })
    const counts = vi.spyOn(tabs, 'iconCounts')
    await deliverPending(db)
    expect(push).toHaveBeenCalledTimes(6)
    for (const call of push.mock.calls) expect(call[0].badge).toBe(2)
    expect(counts).toHaveBeenCalledTimes(3)
    expect((await me(coach)).iconCount).toBe(2)
    const unreadRows = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications WHERE read_at IS NULL`))[0].n
    expect(unreadRows).toBe(3)
  })

  it('a muted chat is excluded from the pushed badge, and an account without the app is skipped', async () => {
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    const { coach, player } = await world()
    const thread = await openThread(coach, player.playerId)
    await say(player, thread, 'Hi coach')
    await as(coach)('messages.mute', { threadId: thread, muted: true })
    await as(coach)('devices.register', { token: tokenA, environment: 'sandbox' })
    await db.query(`DELETE FROM notifications`)
    await enqueue(db, { userId: coach.userId, kind: 'booking.confirmed', title: 'Booked', body: 'x', link: null })
    await enqueue(db, { userId: player.userId, kind: 'booking.confirmed', title: 'Booked', body: 'x', link: null })
    await deliverPending(db)
    expect(push).toHaveBeenCalledTimes(1)
    expect(push.mock.calls[0][0]).toMatchObject({ token: tokenA, badge: 1 })
  })
})

describe('device token revocation', () => {
  it('a successful unregister removes the token from the next recipient lookup, so the next push never targets it', async () => {
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    const maya = await makeUser('Maya')
    await as(maya)('devices.register', { token: tokenA, environment: 'sandbox' })
    await as(maya)('devices.register', { token: tokenB, environment: 'sandbox' })
    expect(await as(maya)('devices.unregister', { token: tokenA })).toEqual({ removed: true })
    await db.query(`DELETE FROM notifications`)
    await enqueue(db, { userId: maya.userId, kind: 'booking.confirmed', title: 'Booked', body: 'x', link: null })
    await deliverPending(db)
    expect(push.mock.calls.map((c) => c[0].token)).toEqual([tokenB])
  })

  it('an account cannot unregister a token reassigned to another account, and pushes follow the current owner only', async () => {
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    const [maya, sam] = await Promise.all([makeUser('Maya'), makeUser('Sam')])
    await as(maya)('devices.register', { token: tokenA, environment: 'sandbox' })
    await as(sam)('devices.register', { token: tokenA, environment: 'sandbox' })
    expect(await as(maya)('devices.unregister', { token: tokenA })).toEqual({ removed: false })
    expect((await db.query<{ userId: string }>(`SELECT user_id AS "userId" FROM devices WHERE token = $1`, [tokenA])).map((r) => r.userId)).toEqual([sam.userId])
    await db.query(`DELETE FROM notifications`)
    await enqueue(db, { userId: maya.userId, kind: 'booking.confirmed', title: 'For Maya', body: 'x', link: null })
    await enqueue(db, { userId: sam.userId, kind: 'booking.confirmed', title: 'For Sam', body: 'x', link: null })
    await deliverPending(db)
    expect(push.mock.calls.map((c) => [c[0].token, c[0].title])).toEqual([[tokenA, 'For Sam']])
  })
})
