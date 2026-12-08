import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import type { OfferingKind } from '@/lib/format'
import { createPurchase, getPackage } from '@/server/modules/packages/packages'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const hex = (c: string) => `pkg_${c.repeat(32)}`
const base = { name: '10 private lessons', credits: 10, priceCents: 80_000, validDays: 180, durationMinutes: 60, kinds: ['private'] as OfferingKind[] }
const rows = async () => db.query<{ id: string; provider_id: string; name: string; kinds: string[]; duration_minutes: number | null; active: boolean }>(
  `SELECT id, provider_id, name, kinds, duration_minutes, active FROM packages ORDER BY created_at, id`)

describe('packages.save: kinds and the sold length', () => {
  it('stores any selected kinds in canonical order and keeps the sold length only where it is sold', async () => {
    const coach = await makeProvider('Alex', { hitting: true })
    const mixed = await as(coach)('packages.save', { ...base, kinds: ['hitting', 'group', 'private'] })
    expect(mixed.kinds).toEqual(['private', 'group', 'hitting'])
    expect(mixed.durationMinutes).toBe(60)
    const both = await as(coach)('packages.save', { ...base, name: 'Both groups', kinds: ['group', 'semi_private'], durationMinutes: undefined })
    expect(both.kinds).toEqual(['semi_private', 'group'])
    expect(both.durationMinutes).toBeNull()
    const hitting = await as(coach)('packages.save', { ...base, name: 'Hitting', kinds: ['hitting'], durationMinutes: 90 })
    expect(hitting).toMatchObject({ kinds: ['hitting'], durationMinutes: 90 })
    const stored = await rows()
    expect(stored.map((r) => r.kinds)).toEqual([['private', 'group', 'hitting'], ['semi_private', 'group'], ['hitting']])
  })

  it('ignores a length sent for a group-only pack and stores null', async () => {
    const coach = await makeProvider('Alex')
    const saved = await as(coach)('packages.save', { ...base, name: '6 group lessons', kinds: ['group'], durationMinutes: 45 })
    expect(saved.durationMinutes).toBeNull()
    expect((await rows())[0].duration_minutes).toBeNull()
    const again = await as(coach)('packages.save', { ...base, id: saved.id, name: '6 group lessons', kinds: ['group'], durationMinutes: null })
    expect(again).toMatchObject({ id: saved.id, durationMinutes: null })
  })

  it('requires a length when private or hitting is selected, with the field named', async () => {
    const coach = await makeProvider('Alex', { hitting: true })
    await expect(as(coach)('packages.save', { ...base, durationMinutes: undefined })).rejects.toMatchObject({ details: { field: 'durationMinutes' }, message: 'Enter the private lesson length.' })
    await expect(as(coach)('packages.save', { ...base, kinds: ['hitting'], durationMinutes: null })).rejects.toMatchObject({ details: { field: 'durationMinutes' }, message: 'Enter the lesson length.' })
    await expect(as(coach)('packages.save', { ...base, kinds: ['group', 'private'], durationMinutes: undefined })).rejects.toMatchObject({ details: { field: 'durationMinutes' } })
    for (const durationMinutes of [14, 481]) await expect(as(coach)('packages.save', { ...base, durationMinutes })).rejects.toMatchObject({ details: { field: 'durationMinutes' } })
    expect(await rows()).toEqual([])
  })

  it('refuses no kinds, a repeated kind, and any kind that is not a lesson kind', async () => {
    const coach = await makeProvider('Alex')
    await expect(as(coach)('packages.save', { ...base, kinds: [] })).rejects.toMatchObject({ details: { field: 'kinds' }, message: 'Select at least one lesson type.' })
    await expect(as(coach)('packages.save', { ...base, kinds: ['private', 'private'] })).rejects.toMatchObject({ details: { field: 'kinds' }, message: 'Pick each lesson type once.' })
    await expect(as(coach)('packages.save', { ...base, kinds: ['camp'] as never })).rejects.toMatchObject({ details: { field: 'kinds.0' } })
    expect(await rows()).toEqual([])
  })

  it('keeps the existing validation for name, lessons, price and expiry', async () => {
    const coach = await makeProvider('Alex')
    await expect(as(coach)('packages.save', { ...base, name: '   ' })).rejects.toMatchObject({ details: { field: 'name' } })
    await expect(as(coach)('packages.save', { ...base, credits: 0 })).rejects.toMatchObject({ details: { field: 'credits' } })
    await expect(as(coach)('packages.save', { ...base, priceCents: 50 })).rejects.toMatchObject({ details: { field: 'priceCents' } })
    await expect(as(coach)('packages.save', { ...base, validDays: 3 })).rejects.toMatchObject({ details: { field: 'validDays' } })
    expect((await as(coach)('packages.save', { ...base, validDays: null })).validDays).toBeNull()
  })
})

describe('packages.save: one idempotent new-pack intent per form', () => {
  it('creates a pack for the client-generated id and edits it on every later save with the same id', async () => {
    const coach = await makeProvider('Alex')
    const id = hex('a')
    const first = await as(coach)('packages.save', { ...base, id })
    expect(first.id).toBe(id)
    const second = await as(coach)('packages.save', { ...base, id, name: 'Renamed', credits: 12 })
    expect(second).toMatchObject({ id, name: 'Renamed', credits: 12 })
    const stored = await rows()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ id, provider_id: coach.providerId, name: 'Renamed' })
  })

  it('cannot create duplicates when saves arrive together', async () => {
    const coach = await makeProvider('Alex')
    const id = hex('b')
    const results = await Promise.all([1, 2, 3, 4, 5].map((n) => as(coach)('packages.save', { ...base, id, credits: n })))
    expect(new Set(results.map((r) => r.id))).toEqual(new Set([id]))
    expect(await rows()).toHaveLength(1)
  })

  it('never lets a client choose ownership: another coach’s id is a 404 and leaves that pack alone', async () => {
    const alex = await makeProvider('Alex')
    const sam = await makeProvider('Sam')
    const id = hex('c')
    await as(alex)('packages.save', { ...base, id, name: 'Alex pack' })
    await expect(as(sam)('packages.save', { ...base, id, name: 'Stolen' })).rejects.toMatchObject({ code: 'not_found' })
    const stored = await rows()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ provider_id: alex.providerId, name: 'Alex pack' })
  })

  it('ignores a provider id in the body and always saves for the caller', async () => {
    const alex = await makeProvider('Alex')
    const sam = await makeProvider('Sam')
    await as(alex)('packages.save', { ...base, id: hex('d'), providerId: sam.providerId } as never)
    expect((await rows())[0].provider_id).toBe(alex.providerId)
  })

  it('keeps today’s update-only behaviour for an id that is not a client-generated one', async () => {
    const coach = await makeProvider('Alex')
    for (const id of ['pkg_abc', `pkg_${'A'.repeat(32)}`, 'whatever', `pkg_${'a'.repeat(33)}`]) {
      await expect(as(coach)('packages.save', { ...base, id })).rejects.toMatchObject({ code: 'not_found' })
    }
    expect(await rows()).toEqual([])
  })

  it('edits a pack made before with its server id, and no other coach can', async () => {
    const alex = await makeProvider('Alex')
    const sam = await makeProvider('Sam')
    const made = await as(alex)('packages.save', base)
    expect((await as(alex)('packages.save', { ...base, id: made.id, name: 'Edited' })).name).toBe('Edited')
    await expect(as(sam)('packages.save', { ...base, id: made.id })).rejects.toMatchObject({ code: 'not_found' })
    expect(await rows()).toHaveLength(1)
  })

  it('is for providers only', async () => {
    const player = await makeUser('Maya')
    await expect(as(player)('packages.save', { ...base, id: hex('e') })).rejects.toMatchObject({ code: 'forbidden' })
  })
})

describe('packages.save: hiding and bought credits', () => {
  it('hiding is an active=false save: the owner list keeps the pack as hidden and buying it is a 404', async () => {
    const coach = await makeProvider('Alex')
    const buyer = await makeUser('Maya')
    const pack = await as(coach)('packages.save', { ...base, id: hex('f') })
    await as(coach)('packages.save', { ...base, id: pack.id, active: false })
    expect((await as(coach)('packages.list', {})).map((p) => [p.id, p.active])).toEqual([[pack.id, false]])
    expect(await as(coach)('packages.public', { slug: (await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [coach.providerId]))[0].slug })).toEqual([])
    await expect(as(buyer)('packages.buy', { packageId: pack.id })).rejects.toMatchObject({ code: 'not_found' })
    await as(coach)('packages.save', { ...base, id: pack.id, active: true })
    expect((await as(coach)('packages.list', {}))[0].active).toBe(true)
  })

  it('editing or hiding a pack never changes credits already sold from it', async () => {
    const coach = await makeProvider('Alex')
    const buyer = await makeUser('Maya')
    const pack = await as(coach)('packages.save', { ...base, id: hex('1') })
    const purchaseId = await createPurchase(db, (await getPackage(db, pack.id))!, buyer.userId)
    const snapshot = async () => (await db.query(`SELECT credits_total, kinds, duration_minutes FROM package_purchases WHERE id = $1`, [purchaseId]))[0]
    const before = await snapshot()
    await as(coach)('packages.save', { ...base, id: pack.id, credits: 3, kinds: ['group'], durationMinutes: null, name: 'Different', active: false })
    expect(await snapshot()).toEqual(before)
  })
})
