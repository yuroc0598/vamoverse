import { beforeEach, describe, expect, it } from 'vitest'
import { db, tx, type Db } from '@/server/db'
import { GROUP_ALIAS_LOCK_CLASS } from '@/server/modules/messaging/aliases'
import { acquireStripes, ADULT_GROUP_STRIPE_CLASS, ADULT_GROUP_STRIPES, isBusy, isRolledBack, stripesOf } from '@/server/modules/messaging/adult-group-lifecycle'
import { resetDb } from '../helpers/db'

beforeEach(resetDb)

const recording = (t: Db, log: { text: string; params?: unknown[] }[]): Db => ({
  async query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]> {
    log.push({ text, params })
    return t.query<T>(text, params)
  },
})

const spread = async (): Promise<string[]> => {
  const picked: string[] = []
  const seen = new Set<number>()
  for (let i = 0; picked.length < 4 && i < 400; i++) {
    const id = `usr_stripe_${i}`
    const [s] = await stripesOf(db, [id])
    if (!seen.has(s)) {
      seen.add(s)
      picked.push(id)
    }
  }
  return picked
}

describe('the lifecycle stripe key space and stripe formula', () => {
  it('uses a class constant different from the alias class and a stripe in 0..255 for any hashtext, negative included', async () => {
    expect(ADULT_GROUP_STRIPE_CLASS).not.toBe(GROUP_ALIAS_LOCK_CLASS)
    const negatives = await db.query<{ id: string; raw: number }>(`SELECT 'usr_neg_' || g AS id, hashtext('usr_neg_' || g) AS raw FROM generate_series(1, 200) g WHERE hashtext('usr_neg_' || g) < 0 LIMIT 5`)
    expect(negatives.length).toBeGreaterThan(0)
    const stripes = await stripesOf(db, negatives.map((n) => n.id))
    for (const s of stripes) {
      expect(s).toBeGreaterThanOrEqual(0)
      expect(s).toBeLessThan(ADULT_GROUP_STRIPES)
    }
    const expected = [...new Set(negatives.map((n) => ((n.raw % 256) + 256) % 256))].sort((a, b) => a - b)
    expect(stripes).toEqual(expected)
  })

  it('returns distinct stripes in ascending order for a duplicated, unordered id list', async () => {
    const ids = await spread()
    const mixed = [...ids, ...ids].reverse()
    const stripes = await stripesOf(db, mixed)
    expect(stripes).toEqual([...new Set(stripes)].sort((a, b) => a - b))
    expect(stripes.length).toBe(ids.length)
  })
})

describe('the bounded stripe wait can never become unlimited', () => {
  it('fails before issuing any statement when less than one whole millisecond remains, and never sets a zero timeout', async () => {
    const ids = await spread()
    const log: { text: string; params?: unknown[] }[] = []
    const clock = [0, 50, 99.6]
    let calls = 0
    await expect(tx(async (t) => acquireStripes(recording(t, log), ids, 'shared', { budgetMs: 100, reason: 'adult_groups_busy', now: () => clock[Math.min(calls++, clock.length - 1)] })))
      .rejects.toMatchObject({ code: 'unavailable', details: { reason: 'adult_groups_busy' } })
    const timeouts = log.filter((l) => /set_config\('lock_timeout'/.test(l.text)).map((l) => l.params![0])
    expect(timeouts).toEqual(['50ms'])
    expect(timeouts).not.toContain('0ms')
    expect(log.filter((l) => /pg_advisory_xact_lock_shared/.test(l.text))).toHaveLength(1)
  })

  it('rounds a fractional remainder up to a whole millisecond of at least one and never above the budget', async () => {
    const ids = (await spread()).slice(0, 2)
    const log: { text: string; params?: unknown[] }[] = []
    const clock = [0, 10.2, 20.7]
    let calls = 0
    await tx(async (t) => {
      await acquireStripes(recording(t, log), ids, 'shared', { budgetMs: 100, reason: 'adult_groups_busy', now: () => clock[Math.min(calls++, clock.length - 1)] })
    })
    const timeouts = log.filter((l) => /set_config\('lock_timeout'/.test(l.text)).map((l) => String(l.params![0]))
    expect(timeouts.slice(0, 2)).toEqual(['90ms', '80ms'])
    for (const v of timeouts.slice(0, 2)) {
      const n = Number(v.replace('ms', ''))
      expect(Number.isInteger(n)).toBe(true)
      expect(n).toBeGreaterThanOrEqual(1)
      expect(n).toBeLessThanOrEqual(100)
    }
  })

  it('restores the exact original lock_timeout after the last stripe, inside the transaction and on the pooled connection afterwards', async () => {
    const ids = await spread()
    const seenBefore = (await db.query<{ v: string }>(`SELECT current_setting('lock_timeout') AS v`))[0].v
    const inside = await tx(async (t) => {
      const before = (await t.query<{ v: string }>(`SELECT current_setting('lock_timeout') AS v`))[0].v
      await acquireStripes(t, ids, 'exclusive', { budgetMs: 5000, reason: 'deletion_busy' })
      const after = (await t.query<{ v: string }>(`SELECT current_setting('lock_timeout') AS v`))[0].v
      return { before, after }
    })
    expect(inside.after).toBe(inside.before)
    expect((await db.query<{ v: string }>(`SELECT current_setting('lock_timeout') AS v`))[0].v).toBe(seenBefore)
  })
})

describe('error classes', () => {
  it('treats only deadlock and serialization failures as verified rollbacks and a lock timeout code as neither', () => {
    expect(isRolledBack({ code: '40P01' })).toBe(true)
    expect(isRolledBack({ code: '40001' })).toBe(true)
    expect(isRolledBack({ code: '55P03' })).toBe(false)
    expect(isRolledBack(new Error('network'))).toBe(false)
    expect(isBusy(new Error('timeout'))).toBe(false)
  })
})

describe('lock-timeout errors are mapped by call site', () => {
  const lockTimeout = Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' })
  const fake = (failOn: RegExp): Db => ({
    async query<T = Record<string, unknown>>(text: string): Promise<T[]> {
      if (failOn.test(text)) throw lockTimeout
      if (/hashtext/.test(text)) return [{ s: 7 }] as T[]
      if (/current_setting/.test(text)) return [{ v: '200ms' }] as T[]
      return [] as T[]
    },
  })

  it('maps a lock timeout raised by a stripe statement to the dedicated busy reason', async () => {
    await expect(acquireStripes(fake(/pg_advisory_xact_lock_shared/), ['u1'], 'shared', { budgetMs: 1000, reason: 'adult_groups_busy' }))
      .rejects.toMatchObject({ code: 'unavailable', details: { reason: 'adult_groups_busy' } })
    await expect(acquireStripes(fake(/pg_advisory_xact_lock\(/), ['u1'], 'exclusive', { budgetMs: 1000, reason: 'deletion_busy' }))
      .rejects.toMatchObject({ code: 'unavailable', details: { reason: 'deletion_busy' } })
  })

  it('leaves a lock timeout raised by any other statement unmapped, so it stays a generic failure', async () => {
    const error = await acquireStripes(fake(/current_setting/), ['u1'], 'shared', { budgetMs: 1000, reason: 'adult_groups_busy' }).catch((e: unknown) => e)
    expect(error).toBe(lockTimeout)
    expect(isBusy(error)).toBe(false)
  })
})
