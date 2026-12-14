import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import type { ProviderActor } from '@/server/commands/define'
import type { Actor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function privateBooked(coach: ProviderActor, maya: Actor, title: string, startTime: string) {
  const { sessionIds: [id] } = await makeSeries(coach, { kind: 'private', title, capacity: 1, startTime, methods: ['cash'], priceCents: 9000 })
  const booking = await as(maya)('bookings.create', { sessionId: id, method: 'cash' })
  return { sessionId: id, bookingId: (booking.booking as { id: string }).id }
}

const dayItems = async (coach: ProviderActor, date: string) => {
  const read = (await as(coach)('calendar.days', { from: date, to: date })) as unknown as {
    days: { date: string; items: { title: string; payTag: unknown; photoUrl: unknown; notPaid: unknown }[] }[]
  }
  return read.days.find((d) => d.date === date)!.items
}

describe('coach calendar payTag + photoUrl', () => {
  it('tags a paid private Paid, a credit booking Prepaid, and leaves an unpaid row to the notPaid cue', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const paid = await privateBooked(coach, maya, 'Paid private', '09:00')
    await as(coach)('bookings.markPaid', { bookingId: paid.bookingId, method: 'cash' })
    const credit = await privateBooked(coach, maya, 'Credit private', '11:00')
    await db.query(`UPDATE bookings SET payment_status = 'credit' WHERE id = $1`, [credit.bookingId])
    const due = await privateBooked(coach, maya, 'Due private', '14:00')
    await db.query(`UPDATE sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' WHERE id = $1`, [due.sessionId])
    const dayOf = async (sessionId: string) => (await db.query<{ d: string }>(
      `SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS d FROM sessions s WHERE s.id = $1`, [sessionId]))[0].d
    expect((await dayItems(coach, await dayOf(paid.sessionId))).find((i) => i.title === 'Paid private')).toMatchObject({
      payTag: { kind: 'paid', text: 'Paid' },
    })
    expect((await dayItems(coach, await dayOf(credit.sessionId))).find((i) => i.title === 'Credit private')).toMatchObject({
      payTag: { kind: 'prepaid', text: 'Prepaid' },
    })
    const dueRow = (await dayItems(coach, await dayOf(due.sessionId))).find((i) => i.title === 'Due private')!
    expect(dueRow.payTag).toBeNull()
    expect(dueRow.notPaid).toContain('paid')
  })

  it('returns the player photo on history rows once set, null before', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const { sessionIds: [id] } = await makeSeries(coach, { kind: 'private', title: 'Old private', capacity: 1, startTime: '09:00' })
    await as(maya)('bookings.create', { sessionId: id, method: 'cash' })
    await db.query(`UPDATE sessions SET starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour' WHERE id = $1`, [id])
    const [player] = await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [maya.userId])
    const before = (await as(maya)('lessons.history', { playerId: player.id })) as unknown as {
      history: { photoUrl: unknown }[]
    }
    expect(before.history).toHaveLength(1)
    expect(before.history[0].photoUrl).toBeNull()
    await db.query(`UPDATE users SET avatar_url = 'https://example.com/maya.jpg' WHERE id = $1`, [maya.userId])
    const after = (await as(maya)('lessons.history', { playerId: player.id })) as unknown as {
      history: { photoUrl: unknown }[]
    }
    expect(after.history[0].photoUrl).toBe('https://example.com/maya.jpg')
  })

  it('carries the booked player photo on single-player sessions and passes tags through calendar.list', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    await db.query(`UPDATE users SET avatar_url = 'https://example.com/maya.jpg' WHERE id = $1`, [maya.userId])
    const solo = await privateBooked(coach, maya, 'Solo private', '09:00')
    await as(coach)('bookings.markPaid', { bookingId: solo.bookingId, method: 'cash' })
    const day = await db.query<{ d: string }>(
      `SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS d FROM sessions s WHERE s.id = $1`, [solo.sessionId])
    const item = (await dayItems(coach, day[0].d)).find((i) => i.title === 'Solo private')!
    expect(item.photoUrl).toBe('https://example.com/maya.jpg')
    expect(item.payTag).toEqual({ kind: 'paid', text: 'Paid' })
    const list = (await as(coach)('calendar.list', { from: day[0].d, to: day[0].d, timezone: 'America/Los_Angeles' })) as unknown as {
      items: { title: string; payTag: unknown; photoUrl: unknown }[]
    }
    expect(list.items.find((i) => i.title === 'Solo private')).toMatchObject({
      payTag: { kind: 'paid', text: 'Paid' }, photoUrl: 'https://example.com/maya.jpg',
    })
  })

  it('hides Paid on settled group clinics but keeps the notPaid cue when someone owes', async () => {
    const coach = await makeProvider('Alex Rivera')
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Park')
    const group = { kind: 'group', capacity: 4, methods: ['cash'], priceCents: 5000 } as const
    const { sessionIds: [settledId] } = await makeSeries(coach, { ...group, title: 'Settled clinic' })
    const { sessionIds: [owingId] } = await makeSeries(coach, { ...group, title: 'Owing clinic' })
    for (const user of [maya, sam]) {
      const booking = await as(user)('bookings.create', { sessionId: settledId, method: 'cash' })
      await as(coach)('bookings.markPaid', { bookingId: (booking.booking as { id: string }).id, method: 'cash' })
    }
    await as(maya)('bookings.create', { sessionId: owingId, method: 'cash' })
    // Cash owed surfaces once the session has started (same as the Due private row above).
    await db.query(`UPDATE sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' WHERE id = $1`, [owingId])
    const dayOf = async (sessionId: string) => (await db.query<{ d: string }>(
      `SELECT to_char(s.starts_at AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS d FROM sessions s WHERE s.id = $1`, [sessionId]))[0].d
    const settledRow = (await dayItems(coach, await dayOf(settledId))).find((i) => i.title === 'Settled clinic')!
    expect(settledRow.payTag).toBeNull()
    expect(settledRow.notPaid).toBeNull()
    const owingRow = (await dayItems(coach, await dayOf(owingId))).find((i) => i.title === 'Owing clinic')!
    expect(owingRow.payTag).toBeNull()
    expect(owingRow.notPaid).toContain('paid')
  })
})
