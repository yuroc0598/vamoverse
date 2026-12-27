import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, zonedToUtc } from '@/lib/time'
import { slotQuote } from '@/server/modules/availability/slot-quote'
import { signSlot } from '@/server/modules/availability/slot-token'
import { resetDb } from '../helpers/db'
import { as } from '../helpers/run'
import { makeProvider, makeUser } from '../helpers/factories'

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

async function world() {
  const coach = await makeProvider('Quote Coach')
  await as(coach)('payHow.update', { takesCash: true })
  const family = await makeUser('Quote Fan')
  const token = (s: string, e: string) => signSlot({ p: coach.providerId, r: 'private', s, e, c: null, $: 9000, m: 60 })
  return { coach, family, token }
}

describe('availability.slotQuote (#63)', () => {
  it('quotes the coach-enabled methods with totals, suggested default, zero credits, and clock-guarded bookable', async () => {
    const { family, token } = await world()
    const at = (time: string) => zonedToUtc(daysFromToday(15), time, 'America/Los_Angeles').toISOString()
    const future = token(at('10:00'), at('11:00'))
    const seen = await as(family)('availability.slotQuote', { slotToken: future }) as unknown as {
      priceCents: number; payOptions: { method: string; priceCents: number; processingFeeCents: number; totalCents: number }[];
      suggestedMethod: string | null; credits: number; bookable: boolean }
    expect(seen.priceCents).toBe(9000)
    expect(seen.payOptions).toEqual([{ method: 'cash', priceCents: 9000, processingFeeCents: 0, totalCents: 9000, cardTiming: null }])
    expect(seen.suggestedMethod).toBe('cash')
    expect(seen.credits).toBe(0)
    expect(seen.bookable).toBe(true)
    const past = token('2026-12-05T18:00:00Z', '2026-12-05T19:00:00Z')
    const wall = await slotQuote(db, family, past)
    expect(wall.bookable).toBe(false)
    const fixed = await slotQuote(db, family, past, new Date('2026-12-01T00:25:00Z'))
    expect(fixed.bookable).toBe(true)
    expect(fixed.payOptions).toEqual(seen.payOptions)
    const anon = await slotQuote(db, null, future)
    expect(anon).toMatchObject({ suggestedMethod: null, credits: 0, bookable: true })
    await expect(as(family)('availability.slotQuote', { slotToken: 'broken.token.bad-signature-here' })).rejects.toMatchObject({ code: 'conflict' })
  })
})
