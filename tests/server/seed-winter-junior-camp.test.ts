import { beforeAll, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday, weekdayOf } from '@/lib/time'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

const DAY = 86_400_000
let dave: Actor

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  dave = await byPhone('+14155550105')
}, 120_000)

describe('r4 persona fixtures: Winter Junior Camp', () => {
  it('is published and open: Mon–Wed 9 AM–3 PM, ages 8–14, one Whole camp option at $225, with the ordinary waiver and nobody signed up', async () => {
    const [camp] = await db.query<{ id: string; status: string; listed: boolean; capacity: number; ageMin: number; ageMax: number; audience: string; pricingMode: string; first: string; last: string; fullDays: number; latePct: number; hasWaiver: boolean; signups: number; days: number }>(
      `SELECT e.id, e.status, e.listed, e.capacity, e.age_min AS "ageMin", e.age_max AS "ageMax", e.audience, e.pricing_mode AS "pricingMode",
         (SELECT to_char(min(d.starts_at AT TIME ZONE e.timezone), 'YYYY-MM-DD HH24:MI') FROM event_days d WHERE d.event_id = e.id) AS first,
         (SELECT to_char(max(d.ends_at AT TIME ZONE e.timezone), 'YYYY-MM-DD HH24:MI') FROM event_days d WHERE d.event_id = e.id) AS last,
         e.refund_full_days_before AS "fullDays", e.late_refund_pct AS "latePct", EXISTS (SELECT 1 FROM event_waivers w WHERE w.event_id = e.id) AS "hasWaiver",
         (SELECT count(*) FROM event_registrations r WHERE r.event_id = e.id)::int AS signups, (SELECT count(*) FROM event_days d WHERE d.event_id = e.id)::int AS days
       FROM events e WHERE e.title = 'Winter Junior Camp'`)
    expect(camp).toMatchObject({ status: 'published', listed: true, capacity: 20, ageMin: 8, ageMax: 14, audience: 'juniors', pricingMode: 'full', fullDays: 7, latePct: 50, hasWaiver: true, signups: 0, days: 3 })
    const start = camp.first.slice(0, 10)
    expect(weekdayOf(start)).toBe(1)
    expect(camp.first.slice(11)).toBe('09:00')
    expect(camp.last).toBe(`${addDays(start, 2)} 15:00`)
    const lead = (new Date(`${start}T12:00:00Z`).getTime() - new Date(`${daysFromToday(0)}T12:00:00Z`).getTime()) / DAY
    expect(lead).toBeGreaterThanOrEqual(14)
    expect(lead).toBeLessThan(21)
    expect(await db.query(`SELECT 1 FROM events WHERE title = 'Winter Camp' AND status = 'published'`)).toHaveLength(1)
  })

  it('Dave sees one Whole camp option at $225 and can sign up Leo, Mia or Noah (a camp with no level asks Noah for none)', async () => {
    const [camp] = await db.query<{ id: string }>(`SELECT id FROM events WHERE title = 'Winter Junior Camp'`)
    const view = await as(dave)('events.view', { eventId: camp.id })
    expect(view.options).toHaveLength(1)
    expect(view.options[0]).toMatchObject({ label: 'Whole camp', priceCents: 22500, priceText: '$225', seatsLeft: 20, full: false })
    expect(view.options[0].payOptions.map((o) => [o.method, o.totalCents])).toEqual([['card', 23203], ['venmo', 22500]])
    expect(view.waiver).toBeTruthy()
    expect(Object.fromEntries(view.family.map((p) => [p.displayName, p.state]))).toEqual({ 'Leo Kim': 'pick', 'Mia Kim': 'pick', 'Noah Kim': 'pick' })
  })
})
