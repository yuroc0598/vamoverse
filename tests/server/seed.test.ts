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

const sessionOf = (title: string, n = 0) => db.query<{ id: string; startsAt: Date }>(
  `SELECT s.id, s.starts_at AS "startsAt" FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title = $1 ORDER BY s.starts_at OFFSET $2 LIMIT 1`, [title, n]).then((r) => r[0])

const bookingsIn = (sessionId: string) => db.query<{ player: string; status: string; bookedBy: string; orderId: string | null; sent: string | null }>(
  `SELECT player_name AS player, status, booked_by_user_id AS "bookedBy", order_id AS "orderId", sent_method AS sent FROM bookings WHERE session_id = $1 ORDER BY created_at, player_name`, [sessionId])

let alex: Actor, dave: Actor, ken: Actor

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[alex, dave, ken] = await Promise.all(['+14155550101', '+14155550105', '+14155550107'].map(byPhone))
}, 120_000)

describe('the seed gives the test accounts ready-made scenarios', () => {
  it('runs once', async () => {
    expect(await seed()).toBe(false)
  })

  it('Dave: Noah’s private lesson is about 20 hours away and paid, so a late cancel is testable', async () => {
    const lesson = await db.query<{ startsAt: Date; status: string; paymentStatus: string }>(
      `SELECT s.starts_at AS "startsAt", b.status, b.payment_status AS "paymentStatus" FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_name = 'Noah Kim' AND b.status = 'confirmed'`)
    expect(lesson).toHaveLength(1)
    const hours = (new Date(lesson[0].startsAt).getTime() - Date.now()) / 3_600_000
    expect(hours).toBeGreaterThan(19)
    expect(hours).toBeLessThan(21)
    expect(lesson[0].paymentStatus).toBe('paid')
  })

  it('Dave: Leo’s group lesson was moved and waits for an answer; Mia owes a Venmo lesson due in 2 days', async () => {
    const todo = await as(dave)('todo.list', {})
    expect(todo.cards.filter((c) => c.kind === 'move_ok')).toEqual([expect.objectContaining({ text: expect.stringMatching(/^Alex moved Leo’s Junior Development \(10–14\) from .+ to 4:30 PM\. Can you make it\?$/) })])
    expect(await db.query(`SELECT 1 FROM bookings WHERE player_name = 'Leo Kim' AND moved_from IS NOT NULL AND moved_at IS NOT NULL`)).toHaveLength(1)
    const mia = (await as(dave)('payments.toPay', {}))!.items.find((i) => i.playerName === 'Mia Kim' && i.bookingId !== null)!
    const due = await db.query<{ dueDay: string; inTwo: string }>(
      `SELECT to_char((s.starts_at - interval '24 hours') AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS "dueDay", to_char((now() + interval '2 days') AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD') AS "inTwo"
       FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = $1`, [mia.bookingId])
    expect(due[0].dueDay).toBe(due[0].inTwo)
    expect(mia.dueText).toMatch(/^Pay by /)
  })

  it('a semi-private with two families, and a sibling pair in another', async () => {
    const two = await bookingsIn((await sessionOf('Semi-private lesson')).id)
    expect(two.map((b) => b.player)).toEqual(['Maya Chen', 'Sarah Patel'])
    expect(new Set(two.map((b) => b.bookedBy)).size).toBe(2)
    const pair = await bookingsIn((await sessionOf('Junior semi-private')).id)
    expect(pair.map((b) => [b.player, b.status, b.bookedBy])).toEqual([['Kai Ito', 'confirmed', ken.userId], ['Ren Ito', 'confirmed', ken.userId]])
  })

  it('a weekly group with one spot left, and a full one with a waitlist', async () => {
    const cardio = await db.query<{ capacity: number; weekly: boolean }>(`SELECT capacity, repeat_weekdays IS NOT NULL AS weekly FROM offerings WHERE title = 'Cardio Tennis'`)
    expect(cardio).toEqual([{ capacity: 3, weekly: true }])
    expect((await bookingsIn((await sessionOf('Cardio Tennis')).id)).map((b) => b.status)).toEqual(['confirmed', 'confirmed'])
    expect(await db.query(`SELECT 1 FROM offerings WHERE title = 'Saturday Match Play' AND repeat_weekdays IS NOT NULL`)).toHaveLength(1)
    expect((await bookingsIn((await sessionOf('Saturday Match Play')).id)).map((b) => [b.player, b.status]))
      .toEqual([['Maya Chen', 'confirmed'], ['Sarah Patel', 'confirmed'], ['Sam Okafor', 'waitlisted']])
  })

  it('a camp with a held card sign-up, and a junior camp one of Dave’s kids is too young for', async () => {
    const held = await db.query<{ until: Date }>(`SELECT r.hold_expires_at AS until FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE p.display_name = 'Ren Ito' AND r.status = 'held'`)
    expect(held).toHaveLength(1)
    expect(new Date(held[0].until).getTime() - Date.now()).toBeGreaterThan(3 * 3_600_000)
    const [winter] = await db.query<{ id: string }>(`SELECT id FROM events WHERE title = 'Winter Camp' AND status = 'published'`)
    const view = await as(dave)('events.view', { eventId: winter.id })
    const states = Object.fromEntries(view.family.map((p) => [p.displayName, p.state]))
    expect(states).toEqual({ 'Mia Kim': 'not_eligible', 'Noah Kim': 'pick', 'Leo Kim': 'pick' })
  })

  it('Alex: one join request, one Venmo to confirm, one finished lesson without attendance', async () => {
    const kinds = (await as(alex)('todo.list', {})).cards.map((c) => c.kind)
    expect(kinds.filter((k) => k === 'join_request')).toHaveLength(1)
    expect(kinds.filter((k) => k === 'claim')).toHaveLength(1)
    expect(kinds.filter((k) => k === 'attendance')).toHaveLength(1)
  })

  it('no two kids share a name', async () => {
    expect(await db.query(`SELECT display_name FROM players WHERE guardian_user_id IS NOT NULL GROUP BY display_name HAVING count(*) > 1`)).toEqual([])
  })
})
