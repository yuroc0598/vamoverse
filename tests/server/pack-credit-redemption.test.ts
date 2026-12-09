import { beforeEach, describe, expect, it } from 'vitest'
import type { OfferingKind } from '@/lib/format'
import { db, tx } from '@/server/db'
import { newId } from '@/server/ids'
import { takePrepaidLesson } from '@/server/modules/bookings/prepaid'
import { requireSession } from '@/server/modules/schedule/sessions'
import { resetDb } from '../helpers/db'
import { inDays, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

type Coach = Awaited<ReturnType<typeof makeProvider>>
type Holder = Awaited<ReturnType<typeof makeUser>>

async function coachFixture(name = 'Alex') {
  const coach = await makeProvider(name, { hitting: true })
  await as(coach)('payHow.update', { venmoHandle: `${name.toLowerCase()}-tennis` })
  await as(coach)('provider.update', { cancelWindowHours: 24 })
  return coach
}

async function lesson(coach: Coach, kind: OfferingKind, startTime = '10:00', overrides: Record<string, unknown> = {}) {
  const { sessionIds: [id] } = await makeSeries(coach, {
    kind, capacity: kind === 'private' || kind === 'hitting' ? 1 : 4, priceCents: 4000, methods: ['venmo'],
    acceptsCredits: true, startDate: inDays(4), startTime, ...overrides,
  })
  return id
}

async function soldPack(coach: Coach, holder: Holder, kinds: OfferingKind[], duration: number | null, opts: {
  credits?: number; used?: number; status?: 'pending' | 'active' | 'refunded' | 'canceled'; expiresAt?: Date
} = {}) {
  const packageId = newId('pkg')
  const purchaseId = newId('pkp')
  const credits = opts.credits ?? 1
  await db.query(`INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes)
    VALUES ($1, $2, 'Fixture pack', $3, 4000, $4, $5)`, [packageId, coach.providerId, credits, kinds, duration])
  await db.query(`INSERT INTO package_purchases
    (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, credits_used, status, expires_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
  [purchaseId, packageId, coach.providerId, holder.userId, kinds, credits, duration, opts.used ?? 0, opts.status ?? 'active', opts.expiresAt ?? null])
  return { packageId, purchaseId }
}

const balance = async (viewer: Holder | null, sessionId: string) => (await as(viewer)('sessions.view', { sessionId })).credits
const book = (holder: Holder, sessionId: string) => as(holder)('bookings.create', { sessionId, useCredit: true })
const used = async (id: string) => (await db.query<{ credits_used: number }>('SELECT credits_used FROM package_purchases WHERE id = $1', [id]))[0].credits_used
const noCredit = { details: { reason: 'prepaid_unavailable' } }
const notEligible = { details: { reason: 'prepaid_not_eligible' } }

const fourKinds = [
  ['private', 60], ['semi_private', null], ['group', null], ['hitting', 60],
] as const

describe('pack credit redemption', () => {
  it.each(fourKinds)('spends one sold %s credit and not a second on retry', async (kind, duration) => {
    const coach = await coachFixture()
    const holder = await makeUser('Maya')
    const { purchaseId } = await soldPack(coach, holder, [kind], duration)
    const id = await lesson(coach, kind, '10:00', kind === 'hitting' ? { capacity: 2 } : {})
    expect(await balance(holder, id)).toBe(1)
    const result = await book(holder, id)
    expect(result).toMatchObject({ booking: { status: 'confirmed', paymentStatus: 'credit', packagePurchaseId: purchaseId, payMethod: null }, checkoutUrl: null })
    expect((await book(holder, id)).booking.id).toBe(result.booking.id)
    expect(await balance(holder, id)).toBe(0)
    expect(await used(purchaseId)).toBe(1)
    expect(await db.query('SELECT id FROM payments')).toEqual([])
  })

  it('shares one mixed balance after the pack is hidden and its kinds, length, count and validity are edited', async () => {
    const coach = await coachFixture()
    const holder = await makeUser('Maya')
    const { packageId, purchaseId } = await soldPack(coach, holder, ['private', 'group', 'hitting'], 60,
      { credits: 3, expiresAt: new Date(Date.now() + 86_400_000) })
    await db.query(`UPDATE package_purchases SET created_at = now() - interval '30 days' WHERE id = $1`, [purchaseId])
    await db.query(`UPDATE packages SET active = false, kinds = ARRAY['semi_private', 'hitting']::text[],
      duration_minutes = 45, credits = 10, valid_days = 7 WHERE id = $1`, [packageId])
    const group = await lesson(coach, 'group', '08:00', { durationMinutes: 90 })
    const privateLesson = await lesson(coach, 'private', '10:00')
    const hitting = await lesson(coach, 'hitting', '12:00')
    const unsold = await lesson(coach, 'semi_private', '14:00')
    const editedPrivate = await lesson(coach, 'private', '16:00', { durationMinutes: 45 })
    const editedHitting = await lesson(coach, 'hitting', '18:00', { durationMinutes: 45 })
    for (const mismatch of [unsold, editedPrivate, editedHitting]) {
      expect(await balance(holder, mismatch)).toBe(0)
      await expect(book(holder, mismatch)).rejects.toMatchObject(noCredit)
    }
    expect(await balance(holder, group)).toBe(3)
    expect((await book(holder, group)).booking.packagePurchaseId).toBe(purchaseId)
    expect(await balance(holder, privateLesson)).toBe(2)
    expect((await book(holder, privateLesson)).booking.packagePurchaseId).toBe(purchaseId)
    expect(await balance(holder, hitting)).toBe(1)
    expect((await book(holder, hitting)).booking.packagePurchaseId).toBe(purchaseId)
    expect(await used(purchaseId)).toBe(3)
    expect(await balance(holder, group)).toBe(0)
    expect(await db.query('SELECT session_id FROM bookings WHERE session_id = ANY($1::text[])', [[unsold, editedPrivate, editedHitting]])).toEqual([])
  })

  it('scopes balance and spend to the holder and provider, excludes unusable rows and spends the earliest expiry first', async () => {
    const coach = await coachFixture()
    const otherCoach = await coachFixture('Sam')
    const holder = await makeUser('Maya')
    const otherHolder = await makeUser('Dave')
    const target = await lesson(coach, 'group')
    const otherTarget = await lesson(otherCoach, 'group')
    const seed = (opts: Parameters<typeof soldPack>[4]) => soldPack(coach, holder, ['group'], null, opts)
    const stale = await Promise.all([
      seed({ expiresAt: new Date(Date.now() - 86_400_000) }), seed({ status: 'pending' }), seed({ status: 'refunded' }),
      seed({ status: 'canceled' }), seed({ used: 1 }),
    ])
    expect(await balance(holder, target)).toBe(0)
    await expect(book(holder, target)).rejects.toMatchObject(noCredit)
    const open = await seed({ credits: 2 })
    const soon = await seed({ expiresAt: new Date(Date.now() + 86_400_000) })
    expect(await balance(null, target)).toBe(0)
    expect(await balance(otherHolder, target)).toBe(0)
    expect(await balance(holder, otherTarget)).toBe(0)
    await expect(book(otherHolder, target)).rejects.toMatchObject(noCredit)
    await expect(book(holder, otherTarget)).rejects.toMatchObject(noCredit)
    expect(await balance(holder, target)).toBe(3)
    expect((await book(holder, target)).booking.packagePurchaseId).toBe(soon.purchaseId)
    expect(await balance(holder, target)).toBe(2)
    expect(await used(open.purchaseId)).toBe(0)
    expect(await Promise.all(stale.map(({ purchaseId }) => used(purchaseId)))).toEqual([0, 0, 0, 0, 1])
  })

  it('uses the booker’s pack for one managed junior, not another household, and spends a returned credit on a different purchased kind', async () => {
    const coach = await coachFixture()
    await verifySafety(coach)
    const holder = await makeUser('Dave')
    const stranger = await makeUser('Maya')
    const birthDate = `${new Date().getUTCFullYear() - 10}-03-01`
    const junior = (displayName: string) => as(holder)('family.addJunior', { displayName, birthDate, guardianConsent: true, level: { tier: 'green_ball' } })
    const child = await junior('Leo')
    const otherChild = await junior('Noah')
    const { purchaseId } = await soldPack(coach, holder, ['semi_private', 'group'], null)
    const familyGroup = await lesson(coach, 'group', '08:00', { audience: 'juniors' })
    const grouped = await as(holder)('bookings.create', { sessionId: familyGroup, playerIds: [child.id, otherChild.id], method: 'venmo' })
    expect(grouped.bookings).toHaveLength(2)
    expect(grouped.bookings.every((booking) => booking.orderId !== null)).toBe(true)
    for (const { id: bookingId } of grouped.bookings) {
      expect((await as(holder)('bookings.get', { bookingId })).prepaidLessonsLeft).toBe(0)
      await expect(as(holder)('bookings.usePrepaid', { bookingId })).rejects.toMatchObject(notEligible)
    }
    const group = await lesson(coach, 'group', '10:00', { audience: 'juniors' })
    const semi = await lesson(coach, 'semi_private', '12:00', { audience: 'juniors', durationMinutes: 75 })
    const childBooking = { sessionId: group, playerIds: [child.id], useCredit: true }
    await expect(as(stranger)('bookings.create', childBooking)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(holder)('bookings.create', { ...childBooking, playerIds: [child.id, otherChild.id] })).rejects.toMatchObject(notEligible)
    const booked = await as(holder)('bookings.create', childBooking)
    expect(booked.booking).toMatchObject({ bookedByUserId: holder.userId, playerId: child.id, packagePurchaseId: purchaseId })
    expect(await balance(holder, semi)).toBe(0)
    await as(holder)('bookings.cancel', { bookingId: booked.booking.id })
    expect(await used(purchaseId)).toBe(0)
    expect(await balance(holder, semi)).toBe(1)
    const reused = await as(holder)('bookings.create', { ...childBooking, sessionId: semi, playerIds: [otherChild.id] })
    expect(reused.booking).toMatchObject({ playerId: otherChild.id, paymentStatus: 'credit', packagePurchaseId: purchaseId })
    expect(await used(purchaseId)).toBe(1)
  })

  it('keeps no-credit, free, tender, series, full and approval behaviors', async () => {
    const coach = await coachFixture()
    const holder = await makeUser('Maya')
    const otherHolder = await makeUser('Dave')
    const { purchaseId } = await soldPack(coach, holder, ['group'], null)
    const declined = await lesson(coach, 'group', '08:00', { acceptsCredits: false })
    const free = await lesson(coach, 'group', '10:00')
    await db.query('UPDATE sessions SET price_cents = 0 WHERE id = $1', [free])
    const regular = await lesson(coach, 'group', '12:00')
    const full = await lesson(coach, 'group', '14:00', { capacity: 1 })
    const approval = await lesson(coach, 'group', '16:00', { levelSystem: 'ntrp', levelMin: 4 })
    expect(await balance(holder, declined)).toBe(0)
    expect(await balance(holder, free)).toBe(0)
    await expect(book(holder, declined)).rejects.toMatchObject(notEligible)
    expect((await book(holder, free)).booking.paymentStatus).toBe('none')
    await expect(as(holder)('bookings.create', { sessionId: regular, useCredit: true, method: 'venmo' }))
      .rejects.toMatchObject({ details: { reason: 'prepaid_with_method' } })
    await expect(as(holder)('bookings.create', { sessionId: regular, useCredit: true, repeat: { untilDate: inDays(15) } }))
      .rejects.toMatchObject(notEligible)
    await as(otherHolder)('bookings.create', { sessionId: full, method: 'venmo' })
    await expect(book(holder, full)).rejects.toMatchObject(notEligible)
    await expect(book(holder, approval)).rejects.toMatchObject(notEligible)
    expect(await used(purchaseId)).toBe(0)
    expect(await db.query('SELECT session_id FROM bookings WHERE booked_by_user_id = $1', [holder.userId])).toEqual([{ session_id: free }])
    const fallback = await as(holder)('bookings.create', { sessionId: declined, useCredit: true, method: 'venmo' })
    expect(fallback.booking).toMatchObject({ paymentStatus: 'due', packagePurchaseId: null, payMethod: 'venmo' })
    expect(await used(purchaseId)).toBe(0)
  })

  it('applies credit to an existing individual unpaid booking, without exposing it to the provider or a non-booker', async () => {
    const coach = await coachFixture()
    const holder = await makeUser('Maya')
    const stranger = await makeUser('Dave')
    const { purchaseId } = await soldPack(coach, holder, ['group'], null)
    const sessionId = await lesson(coach, 'group')
    const { booking: { id: bookingId } } = await as(holder)('bookings.create', { sessionId, method: 'venmo' })
    const claimedSession = await lesson(coach, 'group', '12:00')
    const { booking: { id: claimedId } } = await as(holder)('bookings.create', { sessionId: claimedSession, method: 'venmo' })
    await as(holder)('bookings.markSent', { bookingId: claimedId, method: 'venmo' })
    expect((await as(holder)('bookings.get', { bookingId: claimedId })).prepaidLessonsLeft).toBe(0)
    await expect(as(holder)('bookings.usePrepaid', { bookingId: claimedId })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
    const input = { bookingId }
    expect((await as(coach)('bookings.get', input)).prepaidLessonsLeft).toBe(0)
    await expect(as(coach)('bookings.usePrepaid', input)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(as(stranger)('bookings.usePrepaid', input)).rejects.toMatchObject({ code: 'not_found' })
    expect((await as(holder)('bookings.get', input)).prepaidLessonsLeft).toBe(1)
    expect(await as(holder)('bookings.usePrepaid', input)).toMatchObject({
      booking: { paymentStatus: 'credit', packagePurchaseId: purchaseId, payMethod: null }, prepaidLessonsLeft: 0, balanceDueCents: 0,
    })
    await as(holder)('bookings.usePrepaid', input)
    expect(await used(purchaseId)).toBe(1)
    expect(await db.query('SELECT id FROM payments')).toEqual([])
  })

  it('rolls back the locked spend if its booking transaction aborts', async () => {
    const coach = await coachFixture()
    const holder = await makeUser('Maya')
    const { purchaseId } = await soldPack(coach, holder, ['group'], null)
    const sessionId = await lesson(coach, 'group')
    const aborted = new Error('Fixture transaction abort')
    await expect(tx(async (t) => {
      expect(await takePrepaidLesson(t, holder.userId, await requireSession(t, sessionId))).toBe(purchaseId)
      throw aborted
    })).rejects.toBe(aborted)
    expect(await used(purchaseId)).toBe(0)
    expect(await balance(holder, sessionId)).toBe(1)
    expect((await book(holder, sessionId)).booking.packagePurchaseId).toBe(purchaseId)
  })

  it.each(['private', 'hitting'] as const)('does not redeem a legacy %s purchase without a sold duration', async (kind) => {
    const coach = await coachFixture()
    const holder = await makeUser('Maya')
    const { purchaseId } = await soldPack(coach, holder, [kind], null)
    const id = await lesson(coach, kind)
    expect(await balance(holder, id)).toBe(0)
    await expect(book(holder, id)).rejects.toMatchObject(noCredit)
    expect(await used(purchaseId)).toBe(0)
  })

  it('keeps the capacity-one guard on private credit redemption', async () => {
    const coach = await coachFixture()
    const holder = await makeUser('Maya')
    const { purchaseId } = await soldPack(coach, holder, ['private'], 60)
    const id = await lesson(coach, 'private')
    await db.query('UPDATE sessions SET capacity = 2 WHERE id = $1', [id])
    expect(await balance(holder, id)).toBe(0)
    await expect(book(holder, id)).rejects.toMatchObject(notEligible)
    expect(await used(purchaseId)).toBe(0)
  })
})
