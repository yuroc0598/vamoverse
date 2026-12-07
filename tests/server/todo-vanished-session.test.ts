import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import * as channels from '@/server/modules/notifications/channels'
import { deliverPending } from '@/server/modules/notifications/dispatcher'
import { enqueue } from '@/server/modules/notifications/outbox'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)
afterEach(() => { vi.restoreAllMocks() })

type Todo = { badge: number; cards: { id: string; kind: string; text: string }[] }

async function twoWaitlists() {
  const coach = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
  await connectPayouts(coach)
  await verifySafety(coach)
  const sessions: string[] = []
  const bookings: string[] = []
  for (const [title, hour] of [['Winter hitting', '09:00'], ['Spring hitting', '11:00']]) {
    const { sessionIds: [sessionId] } = await makeSeries(coach, { kind: 'hitting', title, capacity: 1, priceCents: 0, methods: [], startDate: daysFromToday(9), startTime: hour, allowOverlap: true })
    const holder = await makeUser(`Holder ${title}`)
    expect((await as(holder)('bookings.create', { sessionId })).booking.status).toBe('confirmed')
    const waiter = await makeUser(`Waiter ${title.split(' ')[0]}`)
    const placed = await as(waiter)('bookings.create', { sessionId })
    expect(placed.booking.status).toBe('waitlisted')
    sessions.push(sessionId)
    bookings.push(placed.booking.id)
  }
  return { coach, sessions, bookings }
}

const vanishAfterWaitlistQuery = (sessionId: string) => {
  const real = db.query.bind(db)
  let fired = false
  vi.spyOn(db, 'query').mockImplementation((async (sql: string, params?: unknown[]) => {
    const out = await real(sql as never, params as never)
    if (!fired && typeof sql === 'string' && sql.includes(`b.status = 'waitlisted'`) && sql.includes('JOIN users u ON u.id = b.booked_by_user_id') && Array.isArray(out) && out.length) {
      fired = true
      await real(`DELETE FROM bookings WHERE session_id = $1`, [sessionId])
      await real(`DELETE FROM sessions WHERE id = $1`, [sessionId])
    }
    return out
  }) as never)
  return () => fired
}

describe('a waitlist card whose session vanished between the two To do reads', () => {
  it('without the race both waitlist cards render and count', async () => {
    const { coach } = await twoWaitlists()
    const todo = (await as(coach)('todo.list', {})) as Todo
    expect(todo.cards.filter((c) => c.kind === 'waiting').map((c) => c.text.includes('Winter') || c.text.includes('Spring'))).toEqual([true, true])
    expect(todo.badge).toBe(2)
  })

  it('does not throw: only the vanished card is omitted, the still-valid card renders and the badge counts it', async () => {
    const { coach, sessions, bookings } = await twoWaitlists()
    const fired = vanishAfterWaitlistQuery(sessions[0])
    const todo = (await as(coach)('todo.list', {})) as Todo
    expect(fired()).toBe(true)
    expect(todo.cards.map((c) => c.id)).toEqual([`waiting:${bookings[1]}`])
    expect(todo.cards[0].text).toContain('Spring hitting')
    expect(todo.badge).toBe(1)
  })

  it('account.me and the icon count keep working through the same race', async () => {
    const { coach, sessions } = await twoWaitlists()
    const fired = vanishAfterWaitlistQuery(sessions[0])
    const me = (await as(coach)('account.me', {})) as unknown as { iconCount: number; tabs: { key: string; badge: number | null }[] }
    expect(fired()).toBe(true)
    expect(me.tabs.find((t) => t.key === 'calendar')!.badge).toBeNull()
    expect(me.tabs.find((t) => t.key === 'chat')!.badge).toBe(1)
    expect(me.iconCount).toBe(1)
  })

  it('push delivery is not derailed: the recipient still gets the push with the surviving card in the badge', async () => {
    const push = vi.spyOn(channels, 'sendPush').mockResolvedValue('sent')
    vi.spyOn(channels, 'sendEmail').mockResolvedValue()
    const { coach, sessions } = await twoWaitlists()
    await as(coach)('devices.register', { token: 'c'.repeat(64), environment: 'sandbox' })
    await db.query(`DELETE FROM notifications`)
    await enqueue(db, { userId: coach.userId, kind: 'booking.confirmed', title: 'Booked', body: 'x', link: null })
    const fired = vanishAfterWaitlistQuery(sessions[0])
    await deliverPending(db)
    expect(fired()).toBe(true)
    expect(push).toHaveBeenCalledTimes(1)
    expect(push.mock.calls[0][0].badge).toBe(1)
    expect((await db.query<{ push_status: string }>(`SELECT push_status FROM notifications`))[0].push_status).toBe('sent')
  })
})
