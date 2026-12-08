import { beforeEach, describe, expect, it } from 'vitest'
import type { OfferingKind } from '@/lib/format'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser, payCheckout } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

type Coach = Awaited<ReturnType<typeof makeProvider>>

async function coachFixture(name = 'Alex') {
  const coach = await makeProvider(name, { hitting: true })
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: `${name.toLowerCase()}-tennis` })
  const slug = (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId]))[0].slug
  return { coach, slug }
}

async function pack(coach: Coach, kinds: OfferingKind[], duration: number | null, opts: { active?: boolean; credits?: number; name?: string } = {}) {
  const id = newId('pkg')
  await db.query(`INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes, active)
    VALUES ($1, $2, $3, $4, 8000, $5, $6, $7)`, [id, coach.providerId, opts.name ?? `Pack ${kinds.join('+')}`, opts.credits ?? 4, kinds, duration, opts.active ?? true])
  return id
}

const publicIds = async (slug: string) => ((await as(null)('packages.public', { slug })) as { id: string }[]).map((p) => p.id).sort()
const buy = (who: Awaited<ReturnType<typeof makeUser>>, packageId: string) => as(who)('packages.buy', { packageId })
const refusal = (p: Promise<unknown>) => p.then(() => 'ok', (e) => `${e.status}:${e.details?.reason ?? e.message}`)
const purchases = (userId: string) => db.query<{ id: string; status: string; kinds: string[]; credits_total: number; duration_minutes: number | null }>(
  `SELECT id, status, kinds, credits_total, duration_minutes FROM package_purchases WHERE owner_user_id = $1 ORDER BY created_at`, [userId])

const fourKinds = [['private', 60], ['semi_private', null], ['group', null], ['hitting', 60]] as const

describe('packages.public and packages.buy list and sell every valid kind selection', () => {
  it.each(fourKinds)('a %s pack is listed publicly, bought, and its purchase snapshots the kinds, length and credits', async (kind, duration) => {
    const { coach, slug } = await coachFixture()
    const id = await pack(coach, [kind], duration)
    expect(await publicIds(slug)).toEqual([id])
    const maya = await makeUser('Maya')
    await payCheckout((await buy(maya, id)).checkoutUrl)
    expect(await purchases(maya.userId)).toEqual([{ id: expect.any(String), status: 'active', kinds: [kind], credits_total: 4, duration_minutes: duration }])
  })

  it('a mixed pack is listed and bought, and a pure group pack carries no length', async () => {
    const { coach, slug } = await coachFixture()
    const mixed = await pack(coach, ['private', 'group', 'hitting'], 60)
    const groups = await pack(coach, ['semi_private', 'group'], null)
    expect(await publicIds(slug)).toEqual([mixed, groups].sort())
    const maya = await makeUser('Maya')
    await payCheckout((await buy(maya, mixed)).checkoutUrl)
    await payCheckout((await buy(maya, groups)).checkoutUrl)
    expect((await purchases(maya.userId)).map((p) => [p.kinds, p.duration_minutes]).sort()).toEqual([[['private', 'group', 'hitting'], 60], [['semi_private', 'group'], null]].sort())
  })

  it('a pack that includes private or hitting but has no sold length is neither listed nor bought', async () => {
    const { coach, slug } = await coachFixture()
    const noLength = [await pack(coach, ['private'], null), await pack(coach, ['hitting'], null), await pack(coach, ['group', 'private'], null)]
    const fine = await pack(coach, ['group'], null)
    expect(await publicIds(slug)).toEqual([fine])
    const maya = await makeUser('Maya')
    for (const id of noLength) expect(await refusal(buy(maya, id))).toBe('409:This prepaid pack is no longer offered.')
    expect(await purchases(maya.userId)).toEqual([])
  })

  it('the legacy private pack with a length behaves exactly as before and the owner list still shows every pack', async () => {
    const { coach, slug } = await coachFixture()
    const legacy = await pack(coach, ['private'], 60)
    const hidden = await pack(coach, ['group'], null, { active: false })
    expect(await publicIds(slug)).toEqual([legacy])
    expect(((await as(coach)('packages.list', {})) as { id: string }[]).map((p) => p.id).sort()).toEqual([legacy, hidden].sort())
    const maya = await makeUser('Maya')
    await payCheckout((await buy(maya, legacy)).checkoutUrl)
    expect((await purchases(maya.userId))[0]).toMatchObject({ status: 'active', kinds: ['private'], duration_minutes: 60 })
  })
})

describe('a hidden pack stops new sales and nothing else', () => {
  it('hiding removes it from the public list and from Buy, but a purchase already made keeps its snapshot and still redeems', async () => {
    const { coach, slug } = await coachFixture()
    const id = await pack(coach, ['group'], null, { credits: 2 })
    const maya = await makeUser('Maya')
    await payCheckout((await buy(maya, id)).checkoutUrl)
    await db.query(`UPDATE packages SET active = false WHERE id = $1`, [id])
    expect(await publicIds(slug)).toEqual([])
    expect(await refusal(buy(await makeUser('Sam'), id))).toBe('404:Package not found.')
    await db.query(`UPDATE packages SET kinds = ARRAY['hitting']::text[], duration_minutes = 45, credits = 50 WHERE id = $1`, [id])
    const [owned] = await purchases(maya.userId)
    expect(owned).toMatchObject({ status: 'active', kinds: ['group'], credits_total: 2, duration_minutes: null })
    const { sessionIds: [session] } = await makeSeries(coach, { kind: 'group', capacity: 4, priceCents: 4000, methods: ['venmo'], acceptsCredits: true, startDate: inDays(4) })
    const booked = await as(maya)('bookings.create', { sessionId: session, useCredit: true }) as { booking: { paymentStatus: string; packagePurchaseId: string } }
    expect(booked.booking).toMatchObject({ paymentStatus: 'credit', packagePurchaseId: owned.id })
    expect((await as(maya)('credits.mine', {}) as { creditsUsed: number }[])[0].creditsUsed).toBe(1)
  })

  it('hiding a pack while its checkout is still open does not strand the buyer: paying activates the purchase and it redeems', async () => {
    const { coach, slug } = await coachFixture()
    const id = await pack(coach, ['semi_private', 'group'], null, { credits: 1 })
    const maya = await makeUser('Maya')
    const { checkoutUrl } = await buy(maya, id)
    expect((await purchases(maya.userId))[0].status).toBe('pending')
    await db.query(`UPDATE packages SET active = false WHERE id = $1`, [id])
    expect(await publicIds(slug)).toEqual([])
    await payCheckout(checkoutUrl)
    expect((await purchases(maya.userId))[0]).toMatchObject({ status: 'active', kinds: ['semi_private', 'group'] })
    const { sessionIds: [session] } = await makeSeries(coach, { kind: 'semi_private', capacity: 3, priceCents: 4000, methods: ['venmo'], acceptsCredits: true, startDate: inDays(4) })
    expect(((await as(maya)('bookings.create', { sessionId: session, useCredit: true })) as { booking: { paymentStatus: string } }).booking.paymentStatus).toBe('credit')
  })

  it('a pack that was hidden and is shown again sells again', async () => {
    const { coach, slug } = await coachFixture()
    const id = await pack(coach, ['hitting'], 60)
    await db.query(`UPDATE packages SET active = false WHERE id = $1`, [id])
    expect(await publicIds(slug)).toEqual([])
    await db.query(`UPDATE packages SET active = true WHERE id = $1`, [id])
    expect(await publicIds(slug)).toEqual([id])
    const maya = await makeUser('Maya')
    await payCheckout((await buy(maya, id)).checkoutUrl)
    expect((await purchases(maya.userId))).toHaveLength(1)
  })

  it('a missing pack is a 404 and nothing is bought', async () => {
    await coachFixture('Alex')
    const maya = await makeUser('Maya')
    expect(await refusal(buy(maya, 'pkg_does_not_exist'))).toBe('404:Package not found.')
    expect(await purchases(maya.userId)).toEqual([])
  })
})
