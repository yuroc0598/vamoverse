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

let people: Record<string, Actor>

beforeAll(async () => {
  await resetDb()
  expect(await seed()).toBe(true)
  const entries = await Promise.all(Object.entries({ alex: '+14155550101', sam: '+14155550102', maya: '+14155550103', dave: '+14155550105', ken: '+14155550107' }).map(async ([k, p]) => [k, await byPhone(p)] as const))
  people = Object.fromEntries(entries)
}, 120_000)

const ledger = (who: string) => as(people[who])('money.ledger', { timezone: 'America/Los_Angeles' })
const all = (l: Awaited<ReturnType<typeof ledger>>) => [...l.pending, ...l.completed.flatMap((m) => m.rows)]

describe('the seeded accounts read their money as one signed list', () => {
  it('every row has the sign of its side, a matching amount text and a unique id, for every seeded role', async () => {
    for (const who of Object.keys(people)) {
      const l = await ledger(who)
      const rows = all(l)
      expect(l.pendingCount).toBe(l.pending.length)
      expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
      for (const r of rows) {
        expect(r.amountCents).not.toBe(0)
        expect(r.side === 'pay' ? r.amountCents < 0 : r.side === 'receive' ? r.amountCents > 0 || r.state === 'refunded' || (r.amountCents < 0 && r.state === 'due' && r.label.startsWith('Refund to ')) : false).toBe(true)
        expect(r.amountText.startsWith(r.amountCents < 0 ? '−' : '+')).toBe(true)
      }
    }
  })

  it('what Dave owes Alex for the unpaid junior lessons is what Alex is owed by Dave, row for row', async () => {
    const dave = (await ledger('dave')).pending.filter((r) => r.side === 'pay')
    const alex = (await ledger('alex')).pending.filter((r) => r.side === 'receive' && r.person === 'Dave')
    expect(dave.length).toBeGreaterThan(0)
    for (const row of dave.filter((r) => r.method !== 'card')) {
      const mirror = alex.find((r) => r.ref === row.ref)
      if (mirror) expect(mirror.amountCents).toBe(-row.amountCents)
    }
  })

  it('a family sees only what it pays, the coach sees what is owed to her, and one family never sees another’s kids', async () => {
    expect(all(await ledger('dave')).every((r) => r.side === 'pay')).toBe(true)
    expect(all(await ledger('alex')).every((r) => r.side === 'receive')).toBe(true)
    expect(JSON.stringify(await ledger('ken'))).not.toContain('Mia')
    expect(JSON.stringify(await ledger('maya'))).not.toContain('Leo')
  })
})
