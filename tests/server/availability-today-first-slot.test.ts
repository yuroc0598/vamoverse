import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { weekdayOf } from '@/lib/time'
import { readAvailability } from '@/server/modules/availability/derive'
import { openAvailability } from '@/server/modules/availability/open'
import { resetDb } from '../helpers/db'
import { makeProvider } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const LA = 'America/Los_Angeles'
// Monday 2026-12-07, rule 10:00–14:00, 60-min lessons. 18:30Z = 10:30 LA.
const DATE = '2026-12-07'

async function coach() {
  const c = await makeProvider('First Slot Coach', { coaching: true })
  await db.query(`UPDATE providers SET private_minutes = 60, gap_minutes = 0, timezone = $2, rate_private_cents = 9000 WHERE id = $1`, [c.providerId, LA])
  await as(c)('hours.set', { hours: [{ weekday: weekdayOf(DATE), startTime: '10:00', endTime: '14:00' }] })
  await as(c)('courts.save', { name: 'Court 1' })
  const [row] = await db.query<{ slug: string }>(`SELECT slug FROM providers WHERE id = $1`, [c.providerId])
  return row.slug
}

describe('today first slot rounds up to the next half hour (build 77-13)', () => {
  it('at 10:30 local the first fragment and first tappable slot start at 11:00', async () => {
    const slug = await coach()
    const now = new Date(`${DATE}T18:30:00Z`)
    const [c] = await db.query<{ id: string }>(`SELECT id FROM providers WHERE slug = $1`, [slug])
    const [day] = (await readAvailability(db, c.id, { from: DATE, to: DATE }, now)).days
    expect(day.occurrences[0].fragments.map((f) => [f.startTime, f.endTime])).toEqual([['11:00', '14:00']])
    const open = await openAvailability(db, null, { slug, role: 'private', from: DATE, days: 1 }, now)
    expect(open.days[0].slots.map((s) => [s.startsAt, s.endsAt])).toEqual([
      [`${DATE}T19:00:00.000Z`, `${DATE}T20:00:00.000Z`],
      [`${DATE}T20:00:00.000Z`, `${DATE}T21:00:00.000Z`],
      [`${DATE}T21:00:00.000Z`, `${DATE}T22:00:00.000Z`],
    ])
  })

  it('drops today when less than one lesson remains', async () => {
    const slug = await coach()
    const now = new Date(`${DATE}T21:30:00Z`)
    const [c] = await db.query<{ id: string }>(`SELECT id FROM providers WHERE slug = $1`, [slug])
    const [day] = (await readAvailability(db, c.id, { from: DATE, to: DATE }, now)).days
    expect(day.occurrences[0].fragments).toEqual([])
    const open = await openAvailability(db, null, { slug, role: 'private', from: DATE, days: 1 }, now)
    expect(open.days[0].slots).toEqual([])
  })
})
