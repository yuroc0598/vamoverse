import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { weekdayOf } from '@/lib/time'
import { readAvailability } from '@/server/modules/availability/derive'
import type { ProviderActor } from '@/server/commands/define'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const LA = 'America/Los_Angeles'
// Monday 2026-12-07, rule 15:00–20:00, 60-min lessons.
const DATE = '2026-12-07'

async function coach(): Promise<ProviderActor> {
  const c = await makeProvider('Snap Coach', { coaching: true })
  await db.query(`UPDATE providers SET private_minutes = 60, gap_minutes = 0, timezone = $2 WHERE id = $1`, [c.providerId, LA])
  await as(c)('hours.set', { hours: [{ weekday: weekdayOf(DATE), startTime: '15:00', endTime: '20:00' }] })
  return c
}

const read = (c: ProviderActor, nowUtc: string) =>
  readAvailability(db, c.providerId, { from: DATE, to: DATE }, new Date(nowUtc))

describe('today past-cut snaps to the next half hour (build 74-11)', () => {
  it('3:09 shows 3:30–8 PM', async () => {
    const c = await coach()
    const [day] = (await read(c, `${DATE}T23:09:00Z`)).days
    expect(day.occurrences).toHaveLength(1)
    expect(day.occurrences[0].fragments.map((f) => [f.startTime, f.endTime])).toEqual([['15:30', '20:00']])
  })

  it('hides the block once less than one lesson remains', async () => {
    const c = await coach()
    // 19:05 LA: snap would be 19:30, only 30 of the 60-min lesson left.
    const evening = (await read(c, '2026-12-08T03:05:00Z')).days[0]
    expect(evening.occurrences[0].fragments).toEqual([])
    const enough = (await read(c, '2026-12-08T02:50:00Z')).days[0]
    expect(enough.occurrences[0].fragments.map((f) => [f.startTime, f.endTime])).toEqual([['19:00', '20:00']])
  })
})
