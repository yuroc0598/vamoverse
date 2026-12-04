import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

const LINK = /^\/(b\/bkg|r\/reg)_[0-9a-f]{32}$/

const realKeys = async (userId: string) => (await db.query<{ key: string }>(
  `SELECT key FROM (
     SELECT COALESCE(p.order_id, p.checkout_lead_id, p.id) AS key FROM payments p
     LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN event_registrations r ON r.id = p.registration_id
     WHERE p.payer_user_id = $1 AND p.paid_at IS NOT NULL AND p.purpose <> 'card_setup' AND (b.id IS NOT NULL OR r.id IS NOT NULL)
     UNION
     SELECT COALESCE(b.order_id, r.order_id, x.id) AS key FROM outside_receipts x
     LEFT JOIN bookings b ON b.id = x.booking_id LEFT JOIN event_registrations r ON r.id = x.registration_id
     WHERE COALESCE(b.booked_by_user_id, r.booked_by_user_id) = $1 AND x.reverses_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM outside_receipts rev WHERE rev.reverses_id = x.id)
   ) k ORDER BY key`, [userId])).map((r) => r.key)

describe('Maya’s real seed with her paid package: payments.mine', () => {
  let maya: Actor
  let sarah: Actor

  beforeAll(async () => {
    await resetDb()
    expect(await seed()).toBe(true)
    ;[maya, sarah] = await Promise.all(['+14155550103', '+14155550104'].map(byPhone))
  }, 120_000)

  it('Maya’s seeded package is a paid, targetless payment (purpose package, no booking, no registration)', async () => {
    const rows = await db.query<{ purpose: string; booking: string | null; registration: string | null; status: string; paid: boolean }>(
      `SELECT purpose, booking_id AS booking, registration_id AS registration, status, paid_at IS NOT NULL AS paid FROM payments WHERE payer_user_id = $1 AND purpose = 'package'`, [maya.userId])
    expect(rows).toEqual([{ purpose: 'package', booking: null, registration: null, status: 'succeeded', paid: true }])
  })

  it('answers instead of failing, and the family receipts hold only real lesson and camp targets', async () => {
    const mine = await as(maya)('payments.mine', {})
    expect(mine.receipts.length).toBeGreaterThanOrEqual(1)
    for (const r of mine.receipts) {
      expect(r.link).toMatch(LINK)
      expect(`${r.title} ${r.link} ${r.id}`).not.toMatch(/null|undefined/)
      expect(r.title).toMatch(/ · \S/)
    }
    expect(mine.receipts.map((r) => r.id).sort()).toEqual(await realKeys(maya.userId))
  })

  it('the package keeps its existing representations: the raw payment list and the prepaid purchase', async () => {
    const mine = await as(maya)('payments.mine', {})
    const pack = mine.payments.filter((p) => p.purpose === 'package')
    expect(pack).toHaveLength(1)
    expect(pack[0]).toMatchObject({ status: 'succeeded', bookingId: null, registrationId: null, providerName: 'Alex Rivera' })
    expect(pack[0].amountCents).toBe(80000)
    expect(mine.receipts.some((r) => r.amountCents === pack[0].totalCents)).toBe(false)
    const credits = await as(maya)('credits.mine', {})
    expect(credits).toHaveLength(1)
    expect(credits[0]).toMatchObject({ name: '10 private lessons', creditsTotal: 10, creditsUsed: 0, status: 'active', durationMinutes: 60 })
  })

  it('stays scoped to the viewer: another player never sees Maya’s package or receipts', async () => {
    const theirs = await as(sarah)('payments.mine', {})
    const mayas = await as(maya)('payments.mine', {})
    const mayaIds = new Set([...mayas.receipts.map((r) => r.id), ...mayas.payments.map((p) => p.id)])
    for (const id of [...theirs.receipts.map((r) => r.id), ...theirs.payments.map((p) => p.id)]) expect(mayaIds.has(id)).toBe(false)
    expect(theirs.payments.some((p) => p.purpose === 'package')).toBe(false)
    expect(theirs.receipts.map((r) => r.id).sort()).toEqual(await realKeys(sarah.userId))
  })
})

describe('a paid package lifecycle beside real receipts', () => {
  beforeEach(resetDb)

  async function room() {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    await as(coach)('packages.save', { name: '10 private lessons', credits: 10, priceCents: 80000, validDays: 180, durationMinutes: 60, kinds: ['private'] })
    const [pack] = await as(coach)('packages.list', {})
    const lesson = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card', 'venmo'], cardTiming: 'at_booking', acceptsCredits: true, audience: 'adults', startDate: daysFromToday(4) })
    const other = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card', 'venmo'], cardTiming: 'at_booking', acceptsCredits: true, audience: 'adults', startDate: daysFromToday(5), startTime: '19:30' })
    return { coach, pack, lessonId: lesson.sessionIds[0], otherId: other.sessionIds[0] }
  }

  it('pending purchase, paid purchase, a real card lesson and a prepaid lesson: never an error, never a fabricated receipt, the real receipt keeps its title, person and /b/ link', async () => {
    const { pack, lessonId, otherId } = await room()
    const pat = await makeUser('Pat Lee')
    const bought = await as(pat)('packages.buy', { packageId: pack.id })
    let mine = await as(pat)('payments.mine', {})
    expect(mine.receipts).toEqual([])
    expect(mine.payments).toEqual([])
    await payCheckout(bought.checkoutUrl)
    mine = await as(pat)('payments.mine', {})
    expect(mine.receipts).toEqual([])
    expect(mine.payments.map((p) => [p.purpose, p.status])).toEqual([['package', 'succeeded']])
    const prepaid = await as(pat)('bookings.create', { sessionId: otherId, useCredit: true })
    expect(prepaid.booking).toMatchObject({ status: 'confirmed', paymentStatus: 'credit' })
    mine = await as(pat)('payments.mine', {})
    expect(mine.receipts).toEqual([])
    const lesson = await as(pat)('bookings.create', { sessionId: lessonId, method: 'card' })
    await payCheckout(lesson.checkoutUrl)
    mine = await as(pat)('payments.mine', {})
    expect(mine.receipts).toHaveLength(1)
    expect(mine.receipts[0]).toMatchObject({ title: 'Private lesson · Pat', how: 'Card', providerName: 'Alex Rivera', link: `/b/${lesson.booking.id}` })
    expect(mine.payments.map((p) => p.purpose).sort()).toEqual(['booking', 'package'])
  })

  it('a card payment whose booking was later removed is not a receipt either (no title or person to name, no link)', async () => {
    const { lessonId } = await room()
    const pat = await makeUser('Pat Lee')
    const lesson = await as(pat)('bookings.create', { sessionId: lessonId, method: 'card' })
    await payCheckout(lesson.checkoutUrl)
    expect((await as(pat)('payments.mine', {})).receipts).toHaveLength(1)
    await db.query(`UPDATE payments SET booking_id = NULL WHERE booking_id = $1`, [lesson.booking.id])
    const mine = await as(pat)('payments.mine', {})
    expect(mine.receipts).toEqual([])
    expect(mine.payments).toHaveLength(1)
  })
})
