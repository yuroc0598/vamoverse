import { beforeEach, describe, expect, it } from 'vitest'
import type { OfferingKind } from '@/lib/format'
import { daysFromToday } from '@/lib/time'
import { db } from '@/server/db'
import { newId } from '@/server/ids'
import { resetDb } from '../helpers/db'
import { inviteCode, joinedJunior, makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

type Coach = Awaited<ReturnType<typeof makeProvider>>
type Holder = Awaited<ReturnType<typeof makeUser>>
type Prepaid = { title: string; rows: { id: string; label: string; kinds: string[]; durationMinutes: number | null; left: number; of: number; text: string; useByText: string | null; expiresAt: string | null }[] } | null

async function coachFixture(name = 'Alex') {
  const coach = await makeProvider(name, { hitting: true })
  await db.query(`UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1`, [coach.providerId])
  return coach
}

async function client(coach: Coach, name = 'Maya') {
  const who = await makeUser(name)
  await as(who)('clients.join', { code: await inviteCode(coach) })
  return who
}

async function sold(coach: Coach, holder: { userId: string }, kinds: OfferingKind[], duration: number | null, opts: {
  total?: number; used?: number; status?: string; expiresAt?: Date | null; createdAt?: string; hide?: boolean
} = {}) {
  const packageId = newId('pkg')
  const purchaseId = newId('pkp')
  const total = opts.total ?? 10
  await db.query(`INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes, active) VALUES ($1, $2, 'Fixture pack', $3, 8000, $4, $5, true)`,
    [packageId, coach.providerId, total, kinds, duration])
  await db.query(`INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, credits_used, status, expires_at, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11::timestamptz, now()))`,
  [purchaseId, packageId, coach.providerId, holder.userId, kinds, total, duration, opts.used ?? 0, opts.status ?? 'active', opts.expiresAt ?? null, opts.createdAt ?? null])
  if (opts.hide) await db.query(`UPDATE packages SET active = false, kinds = ARRAY['hitting']::text[], duration_minutes = 30, credits = 99 WHERE id = $1`, [packageId])
  return purchaseId
}

const playerIdOf = async (userId: string) => (await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1`, [userId]))[0].id
const page = async (coach: Coach, playerId: string) => as(coach)('clients.get', { playerId }) as Promise<{ prepaid: Prepaid }>
const prepaidOf = async (coach: Coach, holder: Holder) => (await page(coach, await playerIdOf(holder.userId))).prepaid
const days = (n: number) => new Date(Date.now() + n * 86_400_000)
const END = new Date(`${daysFromToday(25)}T01:00:00Z`)
const LAST_DAY = new Date(`${daysFromToday(24)}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })

describe('clients.get prepaid', () => {
  it('is null when the client has nothing usable: no purchase, used up, expired, pending, refunded or canceled', async () => {
    const coach = await coachFixture()
    const maya = await client(coach)
    expect(await prepaidOf(coach, maya)).toBeNull()
    await sold(coach, maya, ['private'], 60, { total: 4, used: 4 })
    await sold(coach, maya, ['private'], 60, { expiresAt: days(-1) })
    await sold(coach, maya, ['private'], 60, { status: 'pending' })
    await sold(coach, maya, ['private'], 60, { status: 'refunded' })
    await sold(coach, maya, ['private'], 60, { status: 'canceled' })
    expect(await prepaidOf(coach, maya)).toBeNull()
  })

  it('shows real pack semantics per purchase: kinds, sold length, left of total, and use-by in the coach zone', async () => {
    const coach = await coachFixture()
    const maya = await client(coach)
    const privateId = await sold(coach, maya, ['private'], 60, { total: 10, used: 4, expiresAt: END })
    const groupId = await sold(coach, maya, ['semi_private', 'group'], null, { total: 5, used: 0 })
    const mixedId = await sold(coach, maya, ['private', 'group', 'hitting'], 45, { total: 3, used: 1 })
    const hittingId = await sold(coach, maya, ['hitting'], 90, { total: 2, used: 1 })
    const prepaid = (await prepaidOf(coach, maya))!
    expect(prepaid.title).toBe('Prepaid')
    const byId = new Map(prepaid.rows.map((r) => [r.id, r]))
    expect(byId.get(privateId)).toMatchObject({ label: 'Private lessons · 60 min', kinds: ['private'], durationMinutes: 60, left: 6, of: 10, text: '6 of 10 left', useByText: `Use by ${LAST_DAY}`, expiresAt: END })
    expect(byId.get(groupId)).toMatchObject({ label: 'Group lessons', durationMinutes: null, left: 5, of: 5, text: '5 of 5 left', useByText: null, expiresAt: null })
    expect(byId.get(mixedId)).toMatchObject({ label: 'Private lessons, group lessons, paid hitting · 45 min', left: 2, of: 3 })
    expect(byId.get(hittingId)).toMatchObject({ label: 'Paid hitting · 90 min', left: 1, of: 2 })
  })

  it('orders rows the way credits will be spent: soonest expiry first, then no expiry by purchase age', async () => {
    const coach = await coachFixture()
    const maya = await client(coach)
    const later = await sold(coach, maya, ['private'], 60, { expiresAt: days(40) })
    const never = await sold(coach, maya, ['group'], null, { createdAt: new Date(Date.now() - 5 * 86_400_000).toISOString() })
    const soon = await sold(coach, maya, ['hitting'], 60, { expiresAt: days(3) })
    const newer = await sold(coach, maya, ['group'], null)
    expect((await prepaidOf(coach, maya))!.rows.map((r) => r.id)).toEqual([soon, later, never, newer])
  })

  it('uses the purchase snapshot, not the pack as it is edited or hidden afterwards', async () => {
    const coach = await coachFixture()
    const maya = await client(coach)
    const id = await sold(coach, maya, ['group'], null, { total: 7, used: 2, hide: true })
    expect((await prepaidOf(coach, maya))!.rows).toEqual([expect.objectContaining({ id, label: 'Group lessons', durationMinutes: null, left: 5, of: 7 })])
  })

  it('shows only this coach\'s sales, only the client\'s own purchases, and never owner ids', async () => {
    const alex = await coachFixture('Alex')
    const sam = await coachFixture('Sam')
    const maya = await client(alex)
    await as(maya)('clients.join', { code: await inviteCode(sam) })
    const other = await client(alex, 'Jordan')
    const mine = await sold(alex, maya, ['private'], 60)
    await sold(sam, maya, ['group'], null, { total: 20 })
    await sold(alex, other, ['private'], 60, { total: 30 })
    const alexPage = (await prepaidOf(alex, maya))!
    expect(alexPage.rows.map((r) => r.id)).toEqual([mine])
    const samPage = (await prepaidOf(sam, maya))!
    expect(samPage.rows).toEqual([expect.objectContaining({ of: 20, label: 'Group lessons' })])
    const json = JSON.stringify(alexPage)
    for (const id of [maya.userId, other.userId, sam.userId]) expect(json).not.toContain(id)
    expect(json).not.toContain('ownerUserId')
    expect((await prepaidOf(alex, other))!.rows[0]).toMatchObject({ of: 30 })
  })

  it('a child shows the current guardian\'s pool for this coach, without sibling names or the holder, and not another family\'s', async () => {
    const coach = await coachFixture()
    const { dave, leo } = await joinedJunior(coach)
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 9}-05-05`, guardianConsent: true, level: { tier: 'red_ball' } }))!
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: mia.id })
    const stranger = await makeUser('Stranger')
    const pool = await sold(coach, dave, ['private'], 60, { total: 6, used: 1 })
    await sold(coach, stranger, ['private'], 60, { total: 40 })
    const forLeo = await page(coach, leo.id)
    const forMia = await page(coach, mia.id)
    expect(forLeo.prepaid!.rows).toEqual([expect.objectContaining({ id: pool, left: 5, of: 6, text: '5 of 6 left' })])
    expect(forMia.prepaid!.rows.map((r) => r.id)).toEqual([pool])
    const json = JSON.stringify(forLeo.prepaid)
    for (const leak of ['Mia', 'Kim', dave.userId, stranger.userId, 'ownerUserId']) expect(json).not.toContain(leak)
  })

  it('a child the parent removed shows nothing, and another coach cannot read the page at all', async () => {
    const coach = await coachFixture()
    const { dave, leo } = await joinedJunior(coach)
    await sold(coach, dave, ['private'], 60)
    expect((await page(coach, leo.id)).prepaid).not.toBeNull()
    await db.query(`UPDATE players SET removed_at = now() WHERE id = $1`, [leo.id])
    expect((await page(coach, leo.id)).prepaid).toBeNull()
    await db.query(`UPDATE players SET removed_at = NULL WHERE id = $1`, [leo.id])
    const outsider = await coachFixture('Outsider')
    await expect(as(outsider)('clients.get', { playerId: leo.id })).rejects.toMatchObject({ status: 404 })
  })
})
