import { db } from '@/server/db'
import { beforeEach, describe, expect, it } from 'vitest'
import { daysFromToday, todayIn } from '@/lib/time'
import { commands } from '@/server/commands/registry'
import type { ProviderActor } from '@/server/commands/define'
import { setAvailabilityGap } from '@/server/modules/availability/write'
import { resetDb } from '../helpers/db'
import { makeProvider, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const LA = 'America/Los_Angeles'
const HOURS = [{ weekday: 1, startTime: '09:00', endTime: '12:00' }, { weekday: 3, startTime: '13:00', endTime: '17:00' }]

async function coach(name = 'Coach') {
  const c = await makeProvider(name)
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = $2 WHERE id = $1`, [c.providerId, LA])
  await as(c)('hours.set', { hours: HOURS, gapMinutes: 0 })
  return c
}

const days = (c: ProviderActor, from = daysFromToday(2), to = from) => as(c)('availability.days', { from, to })
const setGap = (c: ProviderActor, gapMinutes: number, revision: number, extra: Record<string, unknown> = {}) => as(c)('availability.setGap', { gapMinutes, revision, ...extra } as never)

const state = async (c: ProviderActor) => JSON.stringify({
  provider: await db.query(`SELECT gap_minutes, availability_revision::text AS revision FROM providers WHERE id = $1`, [c.providerId]),
  hours: await db.query(`SELECT weekday, start_time, end_time, court_id, court_explicit, starts_on FROM provider_hours WHERE provider_id = $1 ORDER BY weekday, start_time`, [c.providerId]),
  once: await db.query(`SELECT on_date, start_time, end_time FROM provider_availability_once WHERE provider_id = $1 ORDER BY on_date, start_time`, [c.providerId]),
  skips: await db.query(`SELECT weekday, rule_start_time, on_date FROM provider_availability_skips WHERE provider_id = $1 ORDER BY on_date`, [c.providerId]),
  off: await db.query(`SELECT id FROM provider_time_off WHERE provider_id = $1`, [c.providerId]),
})
const gapRow = async (c: ProviderActor) => (await db.query<{ gap: number; revision: string }>(`SELECT gap_minutes AS gap, availability_revision::text AS revision FROM providers WHERE id = $1`, [c.providerId]))[0]

describe('availability.setGap: only the gap and the normal revision change', () => {
  it('saves 0, 15 and 30 with one revision bump each, leaving hours, availability, skips and time off byte-identical', async () => {
    const c = await coach()
    for (const gap of [15, 30, 0, 30]) {
      const before = JSON.parse(await state(c))
      const read = await days(c)
      const out = await setGap(c, gap, read.revision)
      expect(out).toMatchObject({ unchanged: false, gapMinutes: gap, revision: read.revision + 1 })
      const after = JSON.parse(await state(c))
      expect({ ...after, provider: undefined }).toEqual({ ...before, provider: undefined })
      expect(after.provider).toEqual([{ gap_minutes: gap, revision: String(read.revision + 1) }])
      const fresh = await days(c)
      expect(fresh).toMatchObject({ gapMinutes: gap, revision: read.revision + 1 })
    }
  })

  it('returns the full read of availability.days with the confirmed gap and the new revision from one snapshot', async () => {
    const c = await coach()
    const read = await days(c)
    const out = await setGap(c, 15, read.revision, { range: { from: daysFromToday(2), to: daysFromToday(4) } })
    expect(Object.keys(out).sort()).toEqual(['unchanged', ...Object.keys(read)].sort())
    expect(out).toMatchObject({ timezone: LA, gapMinutes: 15, revision: read.revision + 1 })
    expect(out.days.map((d) => d.date)).toEqual([daysFromToday(2), daysFromToday(3), daysFromToday(4)])
    expect(new Date(out.asOf).getTime()).toBeGreaterThan(0)
  })

  it('refreshes today in the provider time zone when range is omitted, and a range that does not contain today is fine', async () => {
    const c = await coach()
    const read = await days(c)
    const noRange = await setGap(c, 15, read.revision)
    expect(noRange.days.map((d) => d.date)).toEqual([todayIn(LA)])
    const far = await setGap(c, 30, noRange.revision, { range: { from: daysFromToday(20), to: daysFromToday(20) } })
    expect(far.days.map((d) => d.date)).toEqual([daysFromToday(20)])
    expect(far.gapMinutes).toBe(30)
  })

  it('projects the refresh for a role without changing the provider-wide gap', async () => {
    const c = await coach()
    await db.query(`UPDATE providers SET offers_hitting = true, hitting_minutes = 45 WHERE id = $1`, [c.providerId])
    const read = await as(c)('availability.days', { from: daysFromToday(2), to: daysFromToday(2), role: 'hitting' })
    const out = await setGap(c, 15, read.revision, { role: 'hitting' })
    expect(out.role).toBe('hitting')
    expect((await gapRow(c)).gap).toBe(15)
  })
})

describe('availability.setGap: revision first, then the no-op', () => {
  it('a current revision with the value already set is unchanged: no write, no revision bump, still a fresh read', async () => {
    const c = await coach()
    const read = await days(c)
    const before = await state(c)
    const out = await setGap(c, 0, read.revision)
    expect(out).toMatchObject({ unchanged: true, gapMinutes: 0, revision: read.revision })
    expect(await state(c)).toBe(before)
    expect(out.days).toHaveLength(1)
  })

  it('a stale revision is a conflict even when the requested value now matches, and changes nothing', async () => {
    const c = await coach()
    const r0 = await days(c)
    await setGap(c, 15, r0.revision)
    const before = await state(c)
    await expect(setGap(c, 15, r0.revision)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'stale_revision', field: 'none', gapMinutes: 15, revision: r0.revision + 1 } })
    expect(await state(c)).toBe(before)
  })

  it('carries the current full read in the stale conflict, never the requested value', async () => {
    const c = await coach()
    const r0 = await days(c)
    await setGap(c, 15, r0.revision)
    const before = await state(c)
    const error = await setGap(c, 30, r0.revision, { range: { from: daysFromToday(2), to: daysFromToday(3) } }).catch((e) => e)
    expect(error).toMatchObject({ code: 'conflict', message: 'Your calendar changed. Try again.', details: { reason: 'stale_revision', gapMinutes: 15, revision: r0.revision + 1, timezone: LA, days: [expect.any(Object), expect.any(Object)] } })
    expect(error.details.asOf).toEqual(expect.any(String))
    expect(await state(c)).toBe(before)
  })

  it('a real hours.set change invalidates the old gap revision and the refusal leaves the new hours as they were', async () => {
    const c = await coach()
    const r0 = await days(c)
    await as(c)('hours.set', { hours: [{ weekday: 2, startTime: '08:00', endTime: '10:00' }] })
    const afterHours = await state(c)
    expect(JSON.parse(afterHours).hours).toHaveLength(1)
    await expect(setGap(c, 30, r0.revision)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'stale_revision' } })
    expect(await state(c)).toBe(afterHours)
    const fresh = await days(c)
    expect((await setGap(c, 30, fresh.revision)).gapMinutes).toBe(30)
    expect(JSON.parse(await state(c)).hours).toEqual(JSON.parse(afterHours).hours)
  })

  it('two writers with the same revision: exactly one saves, the other gets stale_revision, and the revision moved once', async () => {
    const c = await coach()
    const read = await days(c)
    const results = await Promise.allSettled([setGap(c, 15, read.revision), setGap(c, 30, read.revision)])
    const won = results.filter((r) => r.status === 'fulfilled')
    const lost = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]
    expect(won).toHaveLength(1)
    expect(lost).toHaveLength(1)
    expect(lost[0].reason).toMatchObject({ code: 'conflict', details: { reason: 'stale_revision' } })
    const row = await gapRow(c)
    expect(row.revision).toBe(String(read.revision + 1))
    expect([15, 30]).toContain(row.gap)
    expect(row.gap).toBe((won[0] as PromiseFulfilledResult<{ gapMinutes: number }>).value.gapMinutes)
    expect(lost[0].reason.details.gapMinutes).toBe(row.gap)
  })

  it('a writer racing an hours.set on the same revision: the gap lands only if it went first, otherwise it is refused as stale and the gap stays', async () => {
    const c = await coach()
    const read = await days(c)
    const [gap, hoursSet] = await Promise.allSettled([setGap(c, 15, read.revision), as(c)('hours.set', { hours: [{ weekday: 4, startTime: '10:00', endTime: '11:00' }] })])
    expect(hoursSet.status).toBe('fulfilled')
    const row = await gapRow(c)
    if (gap.status === 'fulfilled') {
      expect(row.gap).toBe(15)
    } else {
      expect(gap.reason).toMatchObject({ code: 'conflict', details: { reason: 'stale_revision' } })
      expect(row.gap).toBe(0)
    }
    expect(JSON.parse(await state(c)).hours).toEqual([expect.objectContaining({ weekday: 4 })])
  })
})

describe('availability.setGap: scope and input', () => {
  it('derives the provider from the actor: another provider’s gap, revision and hours are never touched', async () => {
    const a = await coach('Alex Rivera')
    const b = await coach('Blake Stone')
    const read = await days(a)
    const beforeB = await state(b)
    await setGap(a, 30, read.revision)
    expect(await state(b)).toBe(beforeB)
    await expect(as(b)('availability.setGap', { gapMinutes: 15, revision: read.revision, providerId: a.providerId } as never)).rejects.toMatchObject({ code: 'bad_request' })
    expect((await gapRow(a)).gap).toBe(30)
    expect(await state(b)).toBe(beforeB)
  })

  it('is for providers only: players and visitors are denied and nothing changes', async () => {
    const c = await coach()
    const player = await makeUser('Maya Chen')
    const before = await state(c)
    await expect(as(player)('availability.setGap', { gapMinutes: 15, revision: 0 } as never)).rejects.toMatchObject({ code: expect.stringMatching(/forbidden|unauthorized/) })
    await expect(as(null)('availability.setGap', { gapMinutes: 15, revision: 0 } as never)).rejects.toMatchObject({ code: expect.stringMatching(/forbidden|unauthorized/) })
    expect(commands['availability.setGap']).toMatchObject({ access: 'provider', mutates: true })
    expect(await state(c)).toBe(before)
  })

  it('accepts only 0, 15 or 30 and a required whole revision, with no extra keys, and refuses before any write', async () => {
    const c = await coach()
    const read = await days(c)
    const before = await state(c)
    for (const input of [
      { gapMinutes: 10, revision: read.revision }, { gapMinutes: 45, revision: read.revision }, { gapMinutes: -15, revision: read.revision }, { gapMinutes: '15', revision: read.revision },
      { gapMinutes: null, revision: read.revision }, { revision: read.revision }, { gapMinutes: 15 }, { gapMinutes: 15, revision: -1 }, { gapMinutes: 15, revision: 1.5 }, { gapMinutes: 15, revision: '1' },
      { gapMinutes: 15, revision: read.revision, hours: [] }, { gapMinutes: 15, revision: read.revision, providerId: c.providerId }, { gapMinutes: 15, revision: read.revision, role: 'doubles' },
    ]) {
      await expect(as(c)('availability.setGap', input as never), JSON.stringify(input)).rejects.toMatchObject({ code: 'bad_request' })
      expect(await state(c)).toBe(before)
    }
  })

  it('validates the refresh range before mutating: an inverted or over-long range changes nothing', async () => {
    const c = await coach()
    const read = await days(c)
    const before = await state(c)
    for (const range of [{ from: daysFromToday(5), to: daysFromToday(2) }, { from: daysFromToday(2), to: daysFromToday(60) }]) {
      await expect(setGap(c, 15, read.revision, { range })).rejects.toMatchObject({ code: 'bad_request', details: { reason: 'range_invalid' } })
      expect(await state(c)).toBe(before)
    }
  })

  it('leaves hours.set and its gapMinutes behavior exactly as they were', async () => {
    const c = await coach()
    const r = await as(c)('hours.set', { hours: HOURS, gapMinutes: 15 })
    expect(r).toMatchObject({ gapMinutes: 15 })
    expect(r.hours).toHaveLength(HOURS.length)
    const noGap = await as(c)('hours.set', { hours: HOURS })
    expect(noGap.gapMinutes).toBe(15)
    expect(await setAvailabilityGap(db, c.providerId, { gapMinutes: 30, revision: (await days(c)).revision })).toMatchObject({ gapMinutes: 30 })
    expect((await as(c)('hours.get', {})).gapMinutes).toBe(30)
  })
})
