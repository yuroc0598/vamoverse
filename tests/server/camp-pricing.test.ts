import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function coach() {
  const c = await makeProvider('Alex Rivera')
  await connectPayouts(c)
  await verifySafety(c)
  await as(c)('payHow.update', { venmoHandle: 'alex-tennis' })
  return c
}

const base = (over: Record<string, unknown> = {}) => {
  const startDate = daysFromToday(10)
  return {
    kind: 'camp', title: 'Winter Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate, endDate: addDays(startDate, 2), startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, ...over,
  } as never
}
const legacyOptions = [{ label: 'Whole camp', priceCents: 24000 }]

const optionsOf = (eventId: string) => db.query<{ id: string; label: string; price_cents: number; days: number }>(`SELECT id, label, price_cents, cardinality(day_ids) AS days FROM event_options WHERE event_id = $1 ORDER BY position`, [eventId])
const columns = async (eventId: string) => (await db.query<{ pricing_mode: string; price_per_day_cents: number | null; bring: string | null }>(`SELECT pricing_mode, price_per_day_cents, bring FROM events WHERE id = $1`, [eventId]))[0]

describe('camp pricing on create: a full-camp price or a per-day price, never an option per day', () => {
  it('full camp: one option over every day at that price', async () => {
    const c = await coach()
    const made = await as(c)('events.create', base({ pricing: { mode: 'full', priceCents: 30000 } }))
    expect(made.event.pricing).toEqual({ mode: 'full', pricePerDayCents: null })
    expect(await optionsOf(made.event.id)).toEqual([expect.objectContaining({ label: 'Whole camp', price_cents: 30000, days: 3 })])
    expect(await columns(made.event.id)).toEqual({ pricing_mode: 'full', price_per_day_cents: null, bring: null })
  })

  it('per-day pricing is refused on create until selected-day pricing exists, and nothing is written', async () => {
    const c = await coach()
    await expect(as(c)('events.create', base({ pricing: { mode: 'per_day', pricePerDayCents: 10000 } }))).rejects.toMatchObject({ details: { reason: 'per_day_unavailable' } })
    expect((await db.query(`SELECT 1 FROM events`)).length).toBe(0)
    expect((await db.query(`SELECT 1 FROM event_options`)).length).toBe(0)
  })

  it('legacy create with options is untouched: mode options, no per-day price, no bring', async () => {
    const c = await coach()
    const made = await as(c)('events.create', base({ options: legacyOptions }))
    expect(made.event.pricing).toEqual({ mode: 'options', pricePerDayCents: null })
    expect(made.event.bring).toBeNull()
    expect(await optionsOf(made.event.id)).toEqual([expect.objectContaining({ label: 'Whole camp', price_cents: 24000, days: 3 })])
  })

  it('refuses options and a camp price together, neither, a camp price on a match, and the same price rules as options', async () => {
    const c = await coach()
    await expect(as(c)('events.create', base({ options: legacyOptions, pricing: { mode: 'full', priceCents: 30000 } }))).rejects.toMatchObject({ details: { reason: 'pricing_invalid' } })
    await expect(as(c)('events.create', base({}))).rejects.toMatchObject({ details: { reason: 'pricing_invalid' } })
    await expect(as(c)('events.create', base({ kind: 'match', audience: 'all', pricing: { mode: 'full', priceCents: 3000 } }))).rejects.toMatchObject({ details: { reason: 'pricing_invalid' } })
    await expect(as(c)('events.create', base({ pricing: { mode: 'full', priceCents: 50 } }))).rejects.toMatchObject({ details: { reason: 'price_invalid' } })
    await expect(as(c)('events.create', base({ methods: [], pricing: { mode: 'full', priceCents: 5000 } }))).rejects.toMatchObject({ details: { reason: 'no_payment_method' } })
    expect((await db.query(`SELECT 1 FROM events`)).length).toBe(0)
  })

  it('the database itself keeps the rules: a per-day mode needs a per-day price, and a match can neither be priced per day nor carry What to bring', async () => {
    const c = await coach()
    const made = await as(c)('events.create', base({ options: legacyOptions }))
    await expect(db.query(`UPDATE events SET pricing_mode = 'per_day' WHERE id = $1`, [made.event.id])).rejects.toThrow(/events_per_day_price_check/)
    await expect(db.query(`UPDATE events SET price_per_day_cents = 100 WHERE id = $1`, [made.event.id])).rejects.toThrow(/events_per_day_price_check/)
    const match = await as(c)('events.create', base({ kind: 'match', audience: 'all', options: [{ label: 'Open singles', priceCents: 3000, capacity: 8, division: { format: 'singles', gender: 'open' } }] }))
    await expect(db.query(`UPDATE events SET pricing_mode = 'full' WHERE id = $1`, [match.event.id])).rejects.toThrow(/events_camp_only_check|events_per_day_price_check/)
    await expect(db.query(`UPDATE events SET bring = 'a racket' WHERE id = $1`, [match.event.id])).rejects.toThrow(/events_camp_only_check/)
  })
})

describe('What to bring is its own camp field', () => {
  it('is stored and shown separately from the public description, can be changed and cleared, and is camp-only', async () => {
    const c = await coach()
    const made = await as(c)('events.create', base({ options: legacyOptions, description: 'Three days of drills.', bring: 'Racket, water bottle, sunscreen.' }))
    expect(made.event).toMatchObject({ description: 'Three days of drills.', bring: 'Racket, water bottle, sunscreen.' })
    const read = await as(c)('events.get', { eventId: made.event.id })
    expect(read.event).toMatchObject({ description: 'Three days of drills.', bring: 'Racket, water bottle, sunscreen.' })
    await as(c)('events.publish', { eventId: made.event.id })
    const dave = await makeUser('Dave Kim')
    const participant = await as(dave)('events.view', { eventId: made.event.id })
    expect(participant.event).toMatchObject({ description: 'Three days of drills.', bring: 'Racket, water bottle, sunscreen.' })
    const changed = await as(c)('events.update', { eventId: made.event.id, bring: 'Racket and a hat.' })
    expect(changed.event).toMatchObject({ description: 'Three days of drills.', bring: 'Racket and a hat.' })
    const cleared = await as(c)('events.update', { eventId: made.event.id, bring: '' })
    expect(cleared.event.bring).toBeNull()
    expect(cleared.event.description).toBe('Three days of drills.')
    await expect(as(c)('events.create', base({ kind: 'match', audience: 'all', bring: 'A racket', options: [{ label: 'Open singles', priceCents: 3000, capacity: 8, division: { format: 'singles', gender: 'open' } }] }))).rejects.toMatchObject({ details: { reason: 'bring_invalid' } })
    await expect(as(c)('events.create', base({ options: legacyOptions, bring: 'x'.repeat(1001) }))).rejects.toBeTruthy()
  })
})

describe('changing a camp price', () => {
  it('a full-camp price can change and keeps its one option and existing registration prices; per-day, legacy conversion and option edits are refused', async () => {
    const c = await coach()
    const made = await as(c)('events.create', base({ pricing: { mode: 'full', priceCents: 30000 } }))
    await as(c)('events.publish', { eventId: made.event.id })
    const dave = await makeUser('Dave Kim')
    const kid = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const [anchor] = await optionsOf(made.event.id)
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-camp-pricing-1', entries: [{ playerId: kid, optionId: anchor.id }] })
    await as(c)('events.update', { eventId: made.event.id, pricing: { mode: 'full', priceCents: 32000 } })
    expect(await optionsOf(made.event.id)).toEqual([expect.objectContaining({ id: anchor.id, price_cents: 32000, days: 3 })])
    expect((await db.query<{ price_cents: number }>(`SELECT price_cents FROM event_registrations WHERE id = $1`, [signed.registrations[0].id]))[0].price_cents).toBe(30000)
    await expect(as(c)('events.update', { eventId: made.event.id, pricing: { mode: 'per_day', pricePerDayCents: 10000 } })).rejects.toMatchObject({ details: { reason: 'per_day_unavailable' } })
    await expect(as(c)('events.update', { eventId: made.event.id, options: [{ id: anchor.id, label: 'Whole camp', priceCents: 1000 }, { label: 'Extra', priceCents: 2000 }] })).rejects.toMatchObject({ details: { reason: 'pricing_managed' } })
    expect(await optionsOf(made.event.id)).toHaveLength(1)
    expect((await columns(made.event.id)).pricing_mode).toBe('full')
    const legacy = await as(c)('events.create', base({ options: legacyOptions }))
    await expect(as(c)('events.update', { eventId: legacy.event.id, pricing: { mode: 'full', priceCents: 30000 } })).rejects.toMatchObject({ details: { reason: 'pricing_unsupported' } })
    const [legacyOption] = await optionsOf(legacy.event.id)
    await as(c)('events.update', { eventId: legacy.event.id, options: [{ id: legacyOption.id, label: 'Whole camp', priceCents: 26000 }, { label: 'Day pass', priceCents: 9000 }] })
    expect(await optionsOf(legacy.event.id)).toHaveLength(2)
    expect((await columns(legacy.event.id)).pricing_mode).toBe('options')
  })

  it('the full-camp total is the selectable total: one registration at that price, the card checkout for exactly that amount, and the quote agrees', async () => {
    const c = await coach()
    const made = await as(c)('events.create', base({ methods: ['card', 'venmo'], pricing: { mode: 'full', priceCents: 30000 } }))
    await as(c)('events.publish', { eventId: made.event.id })
    const dave = await makeUser('Dave Kim')
    const kid = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
    const optionId = (await optionsOf(made.event.id))[0].id
    const quote = await as(dave)('orders.quote', { eventId: made.event.id, entries: [{ playerId: kid, optionId }], method: 'card' })
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'card', requestId: 'req-camp-pricing-card', entries: [{ playerId: kid, optionId }] })
    expect(signed.registrations[0]).toMatchObject({ status: 'held' })
    const payment = (await db.query<{ amount_cents: number; processing_fee_cents: number }>(`SELECT amount_cents, processing_fee_cents FROM payments WHERE registration_id = $1 AND status = 'pending'`, [signed.registrations[0].id]))[0]
    expect(payment.amount_cents).toBe(30000)
    expect(payment.amount_cents + payment.processing_fee_cents).toBe(quote.totalCents)
    expect((await db.query<{ price_cents: number }>(`SELECT price_cents FROM event_registrations WHERE id = $1`, [signed.registrations[0].id]))[0].price_cents).toBe(30000)
  })
})

describe('a camp row that is somehow per-day is still not accepted by the legacy publish, quote or registration paths', () => {
  it('refuses publish, quote, single and multi-player registration with one typed reason and writes nothing', async () => {
    const c = await coach()
    const made = await as(c)('events.create', base({ pricing: { mode: 'full', priceCents: 30000 } }))
    await db.query(`UPDATE events SET pricing_mode = 'per_day', price_per_day_cents = 10000 WHERE id = $1`, [made.event.id])
    await expect(as(c)('events.publish', { eventId: made.event.id })).rejects.toMatchObject({ details: { reason: 'per_day_unavailable' } })
    expect((await db.query<{ status: string }>(`SELECT status FROM events WHERE id = $1`, [made.event.id]))[0].status).toBe('draft')
    await db.query(`UPDATE events SET status = 'published', published_at = now() WHERE id = $1`, [made.event.id])
    const dave = await makeUser('Dave Kim')
    const kids = await Promise.all(['Noah Kim', 'Leo Kim'].map(async (name) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id))
    const optionId = (await optionsOf(made.event.id))[0].id
    await expect(as(dave)('orders.quote', { eventId: made.event.id, entries: [{ playerId: kids[0], optionId }] })).rejects.toMatchObject({ details: { reason: 'per_day_unavailable' } })
    await expect(as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', entries: [{ playerId: kids[0], optionId }] })).rejects.toMatchObject({ details: { reason: 'per_day_unavailable' } })
    await expect(as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-per-day-guard', entries: kids.map((playerId) => ({ playerId, optionId })) })).rejects.toMatchObject({ details: { reason: 'per_day_unavailable' } })
    expect((await db.query(`SELECT 1 FROM event_registrations`)).length).toBe(0)
    expect((await db.query(`SELECT 1 FROM orders`)).length).toBe(0)
    expect((await db.query(`SELECT 1 FROM payments`)).length).toBe(0)
  })

  it('full camp and legacy option camps are untouched by the guard', async () => {
    const c = await coach()
    const full = await as(c)('events.create', base({ pricing: { mode: 'full', priceCents: 30000 } }))
    await as(c)('events.publish', { eventId: full.event.id })
    const legacy = await as(c)('events.create', base({ options: legacyOptions }))
    await as(c)('events.publish', { eventId: legacy.event.id })
  })
})
