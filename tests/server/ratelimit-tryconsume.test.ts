import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { bump, consume, isLimited, tryConsume } from '@/server/ratelimit'
import { resetDb } from '../helpers/db'

beforeEach(resetDb)
const count = async (key: string) => (await db.query<{ count: number }>(`SELECT count FROM rate_limits WHERE key = $1`, [key]))[0]?.count ?? 0

describe('tryConsume', () => {
  it('increments only while below the limit and never charges a refusal', async () => {
    expect(await tryConsume(db, 'k', 2, 3600)).toBe(true)
    expect(await tryConsume(db, 'k', 2, 3600)).toBe(true)
    expect(await tryConsume(db, 'k', 2, 3600)).toBe(false)
    expect(await tryConsume(db, 'k', 2, 3600)).toBe(false)
    expect(await count('k')).toBe(2)
  })

  it('starts a fresh window once the old one has elapsed', async () => {
    await tryConsume(db, 'k', 1, 3600)
    await db.query(`UPDATE rate_limits SET window_start = now() - interval '2 hours' WHERE key = 'k'`)
    expect(await tryConsume(db, 'k', 1, 3600)).toBe(true)
    expect(await count('k')).toBe(1)
    expect(await tryConsume(db, 'k', 1, 3600)).toBe(false)
  })

  it('the admission order leaves no earlier counter charged when a later one refuses inside a savepoint', async () => {
    await db.query(`INSERT INTO rate_limits (key, window_start, count) VALUES ('b', now(), 1)`)
    const { tx } = await import('@/server/db')
    await tx(async (t) => {
      await t.query('SAVEPOINT s')
      const a = await tryConsume(t, 'a', 1, 3600)
      const b = a && (await tryConsume(t, 'b', 1, 3600))
      if (!(a && b)) await t.query('ROLLBACK TO SAVEPOINT s')
      await t.query('RELEASE SAVEPOINT s')
      expect([a, b]).toEqual([true, false])
    })
    expect(await count('a')).toBe(0)
    expect(await count('b')).toBe(1)
  })

  it('leaves consume, bump and isLimited behaving as before', async () => {
    expect(await consume(db, 'c', 1, 3600)).toBe(true)
    expect(await consume(db, 'c', 1, 3600)).toBe(false)
    expect(await isLimited(db, 'c', 1, 3600)).toBe(true)
    expect(await bump(db, 'd', 3600)).toBe(1)
    expect(await bump(db, 'd', 3600)).toBe(2)
  })
})
