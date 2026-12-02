import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const stamp = async (providerId: string) => (await db.query<{ at: Date | null }>(`SELECT pay_setup_at AS at FROM providers WHERE id = $1`, [providerId]))[0].at
const bookable = async (coach: Awaited<ReturnType<typeof makeProvider>>) => (await as(coach)('coach.setupSteps', {})).canTakeBookings

describe('pay setup is stamped only when a method is explicitly chosen', () => {
  it.each([
    ['an empty save', {}],
    ['a blank Venmo handle', { venmoHandle: '' }],
    ['a cleared Venmo handle', { venmoHandle: null }],
    ['a blank Zelle contact', { zelleContact: '   ' }],
    ['a cleared Zelle contact', { zelleContact: null }],
    ['cash turned off', { takesCash: false }],
  ])('%s leaves a fresh provider unbookable', async (_label, input) => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    await as(coach)('payHow.update', input as never).catch(() => undefined)
    expect(await stamp(coach.providerId)).toBeNull()
    expect(await bookable(coach)).toBe(false)
  })

  it.each([
    ['explicit cash', { takesCash: true }],
    ['a valid Venmo handle', { venmoHandle: 'alex-tennis' }],
    ['a valid Zelle contact', { zelleContact: 'alex@example.com' }],
  ])('%s sets it up', async (_label, input) => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    await as(coach)('payHow.update', input as never)
    expect(await stamp(coach.providerId)).toBeInstanceOf(Date)
    expect(await bookable(coach)).toBe(true)
  })

  it('keeps the original timestamp when a set-up provider saves again, clears one method or saves blank', async () => {
    const coach = await makeProvider('Alex Rivera', { paySetUp: false })
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const first = await stamp(coach.providerId)
    await db.query(`UPDATE providers SET pay_setup_at = pay_setup_at - interval '3 days' WHERE id = $1`, [coach.providerId])
    const aged = await stamp(coach.providerId)
    expect(aged!.getTime()).toBeLessThan(first!.getTime())
    await as(coach)('payHow.update', { takesCash: true })
    await as(coach)('payHow.update', { venmoHandle: null })
    await as(coach)('payHow.update', {})
    expect((await stamp(coach.providerId))!.getTime()).toBe(aged!.getTime())
    expect(await bookable(coach)).toBe(true)
  })
})
