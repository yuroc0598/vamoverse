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

let alex: Actor, dave: Actor

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  ;[alex, dave] = await Promise.all(['+14155550101', '+14155550105'].map(byPhone))
}, 120_000)

describe('r4 persona fixtures: Alex owes Dave a manual refund', () => {
  it('Leo’s paid Venmo lesson was cancelled by Alex; the full $90 refund is pending and unsent', async () => {
    const rows = await db.query<{ cents: number; method: string; sent: Date | null; player: string; status: string; pay: string; session: string; hours: number }>(
      `SELECT d.amount_cents AS cents, d.method, d.sent_at AS sent, b.player_name AS player, b.status, b.payment_status AS pay, s.status AS session,
         extract(epoch FROM s.starts_at - now()) / 3600 AS hours
       FROM refunds_due d JOIN bookings b ON b.id = d.booking_id JOIN sessions s ON s.id = b.session_id`)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ cents: 9000, method: 'venmo', sent: null, player: 'Leo Kim', status: 'cancelled', pay: 'paid_external', session: 'cancelled' })
    expect(Number(rows[0].hours)).toBeGreaterThan(24 * 4)
  })

  it('Alex sees exactly one “Refund to Dave” row with I refunded; Dave sees no pending refund but his lesson says Alex owes $90 by Venmo', async () => {
    const pending = (await as(alex)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pending.filter((r) => r.label === 'Refund to Dave')
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ side: 'receive', state: 'due', amountCents: -9000, amountText: '−$90', title: 'Leo’s private lesson · Leo', method: 'venmo' })
    expect(pending[0].actions.map((a) => a.key)).toEqual(['iRefunded'])
    const daveLedger = await as(dave)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
    expect(daveLedger.pending.filter((r) => /refund/i.test(r.label))).toEqual([])
    const [b] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_name = 'Leo Kim' AND status = 'cancelled' AND payment_status = 'paid_external'`)
    const page = await as(dave)('bookings.get', { bookingId: b.id })
    expect(page.headline).toMatchObject({ title: 'Cancelled' })
    expect(page.refundDirect).toMatchObject({ amountCents: 9000, method: 'venmo', payeeName: 'Alex Rivera' })
    expect(page.refundSent).toBeNull()
  })

  it('I refunded moves it to Dave to confirm with Got it', async () => {
    const [b] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE player_name = 'Leo Kim' AND status = 'cancelled' AND payment_status = 'paid_external'`)
    await as(alex)('bookings.refundSent', { bookingId: b.id })
    const mine = (await as(dave)('money.ledger', { timezone: 'America/Los_Angeles', before: null })).pending.filter((r) => r.state === 'sent' && r.amountCents > 0)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ side: 'pay', amountText: '+$90' })
    expect(mine[0].actions.map((a) => a.key)).toEqual(['gotIt'])
  })
})
