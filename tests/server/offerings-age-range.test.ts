import { beforeEach, describe, expect, it } from 'vitest'
import type { PayMethod } from '@/lib/pay-methods'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import { weekdayOf } from '@/lib/time'

beforeEach(resetDb)

const lesson = (overrides: Record<string, unknown> = {}) => ({
  kind: 'group' as const, title: 'Saturday Clinic', capacity: 8, priceCents: 4000, methods: ['cash'] as PayMethod[],
  startDate: inDays(1), startTime: '18:00', durationMinutes: 90, repeatWeekdays: [weekdayOf(inDays(1))],
  allowOverlap: true, holidays: 'keep' as const, ...overrides,
})

describe('offerings age range', () => {
  it('derives a juniors audience from a kids-only range and persists the bounds', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { offering } = await as(coach)('offerings.create', lesson({ ageMin: 6, ageMax: 9 }))
    expect(offering).toMatchObject({ audience: 'juniors', ageMin: 6, ageMax: 9 })
    const [row] = await db.query<{ age_min: number; age_max: number }>(
      `SELECT age_min, age_max FROM offerings WHERE id = $1`, [offering.id])
    expect(row).toEqual({ age_min: 6, age_max: 9 })
  })

  it('maps 18..18 to adults and 5..18 to all ages', async () => {
    const coach = await makeProvider()
    const adults = await as(coach)('offerings.create', lesson({ ageMin: 18, ageMax: 18 }))
    expect(adults.offering).toMatchObject({ audience: 'adults', ageMin: 18, ageMax: 18 })
    await verifySafety(coach)
    const all = await as(coach)('offerings.create', lesson({ ageMin: 5, ageMax: 18 }))
    expect(all.offering).toMatchObject({ audience: 'all', ageMin: 5, ageMax: 18 })
  })

  it('keeps the sent audience when no range is given', async () => {
    const coach = await makeProvider()
    const created = await as(coach)('offerings.create', lesson({}))
    expect(created.offering).toMatchObject({ audience: 'adults', ageMin: null, ageMax: null })
  })

  it('runs the safety check against the derived audience, not the sent one', async () => {
    const coach = await makeProvider()
    await expect(as(coach)('offerings.create', lesson({ audience: 'adults', ageMin: 6, ageMax: 9 })))
      .rejects.toThrow('safety check')
    await verifySafety(coach)
    await expect(as(coach)('offerings.create', lesson({ audience: 'adults', ageMin: 6, ageMax: 9 })))
      .resolves.toBeTruthy()
  })

  it('rejects inverted and out-of-bounds ranges', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    await expect(as(coach)('offerings.create', lesson({ ageMin: 12, ageMax: 8 }))).rejects.toThrow('Minimum age')
    await expect(as(coach)('offerings.create', lesson({ ageMin: 4, ageMax: 8 }))).rejects.toThrow()
    await expect(as(coach)('offerings.create', lesson({ ageMin: 8, ageMax: 19 }))).rejects.toThrow()
  })

  it('updates the range and re-derives the audience', async () => {
    const coach = await makeProvider()
    const { offering } = await as(coach)('offerings.create', lesson({}))
    expect(offering).toMatchObject({ audience: 'adults', ageMin: null, ageMax: null })
    await verifySafety(coach)
    const updated = await as(coach)('offerings.update', { offeringId: offering.id, ageMin: 10, ageMax: 14 })
    expect(updated.offering).toMatchObject({ audience: 'juniors', ageMin: 10, ageMax: 14 })
    const widened = await as(coach)('offerings.update', { offeringId: offering.id, ageMin: 10, ageMax: 18 })
    expect(widened.offering).toMatchObject({ audience: 'all', ageMin: 10, ageMax: 18 })
  })

  it('keeps Find working off the derived audience', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    await as(coach)('offerings.create', lesson({ ageMin: 6, ageMax: 9 }))
    const kids = await as(null)('find.search', { what: ['group'], audience: 'kids' })
    expect(kids.sessions.some((s) => s.title === 'Saturday Clinic')).toBe(true)
    const adults = await as(null)('find.search', { what: ['group'], audience: 'adults' })
    expect(adults.sessions.some((s) => s.title === 'Saturday Clinic')).toBe(false)
  })
})
