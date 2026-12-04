import { beforeAll, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

let sam: Actor, olivia: Actor, alex: Actor, maya: Actor

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[sam, olivia, alex, maya] = await Promise.all(['+14155550102', '+14155550109', '+14155550101', '+14155550103'].map(byPhone))
}, 120_000)

describe('r4 persona fixtures: Sam’s pending paid-hitting request', () => {
  it('Olivia, an adult Fremont player rated 3.5, asked for a 4.5+ paid hitting slot; Sam can Approve, Decline or Message', async () => {
    const rows = await db.query<{ id: string; status: string; price: number; by: string; level: number; starts: Date; offering: string; hours: number }>(
      `SELECT b.id, b.status, b.price_cents AS price, b.booked_by_user_id AS by, o.level_min AS level, s.starts_at AS starts, o.title AS offering, extract(epoch FROM s.starts_at - now()) / 3600 AS hours
       FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = s.offering_id WHERE o.kind = 'hitting' AND b.status = 'requested'`)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'requested', price: 6000, by: olivia.userId, level: 4.5, offering: 'Paid hitting' })
    expect(Number(rows[0].hours)).toBeGreaterThan(24 * 5)
    const card = (await as(sam)('todo.list', {})).cards.filter((c) => c.kind === 'join_request')
    expect(card).toHaveLength(1)
    expect(card[0].text).toMatch(/^Olivia Martinez asked to join Paid hitting on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, 9:30 AM\.$/)
    expect(card[0].actions.map((a) => a.key)).toEqual(['approve', 'decline', 'message'])
  })

  it('Message opens only the 1:1 with Olivia, for Sam alone', async () => {
    const [r] = await db.query<{ id: string }>(`SELECT b.id FROM bookings b WHERE b.status = 'requested' AND b.player_name = 'Olivia Martinez'`)
    const { threadId } = await as(sam)('messages.start', { bookingId: r.id })
    const members = await db.query<{ userId: string }>(`SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id = $1 AND left_at IS NULL ORDER BY user_id`, [threadId])
    expect(members.map((m) => m.userId).sort()).toEqual([sam.userId, olivia.userId].sort())
    expect((await db.query(`SELECT kind, direct_user_id AS "directUserId" FROM conversations WHERE id = $1`, [threadId]))[0]).toEqual({ kind: 'direct', directUserId: olivia.userId })
    await expect(as(alex)('messages.start', { bookingId: r.id })).rejects.toMatchObject({ code: 'not_found' })
    await expect(as(maya)('messages.start', { bookingId: r.id })).rejects.toMatchObject({ code: 'forbidden' })
  })
})
