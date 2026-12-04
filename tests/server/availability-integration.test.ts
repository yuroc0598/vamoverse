import { db, tx } from '@/server/db'
import { beforeEach, describe, expect, it } from 'vitest'
import { addDays, daysFromToday, weekdayOf, zonedToUtc } from '@/lib/time'
import { readAvailabilitySnapshot } from '@/server/modules/availability/derive'
import { addAvailability } from '@/server/modules/availability/write'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const LA = 'America/Los_Angeles'
const iso = (date: string, time: string) => zonedToUtc(date, time, LA).toISOString()

async function coach() {
  const c = await makeProvider('Coach')
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = $2 WHERE id = $1`, [c.providerId, LA])
  await as(c)('courts.save', { name: 'Acorn Park' })
  return c
}

const counts = async (providerId: string) => ({
  once: (await db.query(`SELECT 1 FROM provider_availability_once WHERE provider_id = $1`, [providerId])).length,
  revision: (await db.query<{ r: string }>(`SELECT availability_revision::text AS r FROM providers WHERE id = $1`, [providerId]))[0].r,
})

function monday(): string {
  let d = daysFromToday(3)
  while (weekdayOf(d) !== 1) d = addDays(d, 1)
  return d
}

const body = (date: string, over: Record<string, unknown> = {}) => ({ date, startsAt: iso(date, '09:00'), endsAt: iso(date, '12:00'), recurrence: 'once', court: { mode: 'default' }, revision: 0, ...over })

describe('the validated day is the requested date, whatever range comes back', () => {
  it('refuses a Wednesday add that hits Wednesday Busy in both request shapes, writing nothing', async () => {
    const c = await coach()
    const mon = monday()
    const wed = addDays(mon, 2)
    await as(c)('timeOff.add', { date: wed, startTime: '10:00', endTime: '11:00', weekly: false })
    const before = await counts(c.providerId)
    for (const range of [undefined, { from: mon, to: addDays(mon, 6) }]) {
      await expect(as(c)('availability.add', body(wed, { range }) as never)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'overlaps_busy', field: 'end', kind: 'busy', date: wed } })
      expect(await counts(c.providerId)).toEqual(before)
    }
  })

  it('writes a clean non-first-day add inside a Week range and returns that Week', async () => {
    const c = await coach()
    const mon = monday()
    const wed = addDays(mon, 2)
    await as(c)('timeOff.add', { date: mon, startTime: '09:00', endTime: '12:00', weekly: false })
    const r = await as(c)('availability.add', body(wed, { range: { from: mon, to: addDays(mon, 6) } }) as never)
    expect(r.days).toHaveLength(7)
    expect(r.days.map((d) => d.occurrences.length)).toEqual([0, 0, 1, 0, 0, 0, 0])
    expect(r.days[2].date).toBe(wed)
  })

  it('rejects a response range that does not include the target day, before any write', async () => {
    const c = await coach()
    const mon = monday()
    const before = await counts(c.providerId)
    await expect(as(c)('availability.add', body(addDays(mon, 2), { range: { from: mon, to: addDays(mon, 1) } }) as never)).rejects.toMatchObject({ code: 'bad_request', details: { reason: 'range_invalid', field: 'none' } })
    expect(await counts(c.providerId)).toEqual(before)
  })
})

describe('snapshot and clock contracts', () => {
  const recorded = () => {
    const log: string[] = []
    const runTx = ((fn: (t: unknown) => Promise<unknown>) => tx((t) => fn({ query: (text: string, params?: unknown[]) => { log.push(text.trim().replace(/\s+/g, ' ').slice(0, 60)); return t.query(text, params as never) } }))) as typeof tx
    return { log, runTx }
  }

  it('reads days on one read-only repeatable-read transaction with a single asOf, every query through its handle', async () => {
    const c = await coach()
    const { log, runTx } = recorded()
    const at = new Date('2026-12-04T10:00:00Z')
    const r = await readAvailabilitySnapshot(c.providerId, { from: daysFromToday(3), to: daysFromToday(4) }, at, runTx)
    expect(log[0]).toBe('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
    expect(log.filter((l) => l.startsWith('SET TRANSACTION'))).toHaveLength(1)
    expect(log.length).toBeGreaterThan(5)
    expect(r.asOf).toBe(at.toISOString())
  })

  it('samples the write clock after the provider lock', async () => {
    const c = await coach()
    const { log, runTx } = recorded()
    const clock = () => { log.push('clock'); return new Date() }
    await addAvailability(db, c.providerId, body(daysFromToday(3)) as never, clock, runTx)
    const lock = log.findIndex((l) => l.includes('pg_advisory_xact_lock'))
    expect(lock).toBeGreaterThanOrEqual(0)
    expect(log.indexOf('clock')).toBeGreaterThan(lock)
  })

  it('uses the injected clock for start_passed and reads the refusal day from a fresh snapshot after the write rolled back', async () => {
    const c = await coach()
    const { log, runTx } = recorded()
    const date = daysFromToday(3)
    const later = new Date(`${addDays(date, 1)}T12:00:00Z`)
    const before = await counts(c.providerId)
    await expect(addAvailability(db, c.providerId, body(date) as never, () => later, runTx)).rejects.toMatchObject({ details: { reason: 'start_passed', field: 'start', asOf: later.toISOString(), days: [expect.any(Object)] } })
    expect(await counts(c.providerId)).toEqual(before)
    expect(log.filter((l) => l.startsWith('SET TRANSACTION'))).toHaveLength(1)
    expect(log.findIndex((l) => l.startsWith('SET TRANSACTION'))).toBeGreaterThan(log.findIndex((l) => l.includes('pg_advisory_xact_lock')))
  })

  it('refreshes a stale revision refusal from a fresh snapshot too', async () => {
    const c = await coach()
    const { log, runTx } = recorded()
    await as(c)('availability.add', body(daysFromToday(3)) as never)
    await expect(addAvailability(db, c.providerId, body(daysFromToday(4), { revision: 0 }) as never, () => new Date(), runTx)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'stale_revision', revision: 1 } })
    expect(log.filter((l) => l.startsWith('SET TRANSACTION'))).toHaveLength(1)
  })
})
