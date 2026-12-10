import { db } from '@/server/db'
import { describe, expect, it, vi } from 'vitest'
import { addDays, daysFromToday, zonedToUtc } from '@/lib/time'
import type { ProviderActor } from '@/server/commands/define'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

vi.stubEnv('NODE_ENV', 'test')
vi.stubEnv('PUSH_MODE', 'off')
vi.stubEnv('LOG_SINK', 'off')
vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')

const LA = 'America/Los_Angeles'
const D = daysFromToday(3)
const iso = (date: string, time: string) => zonedToUtc(date, time, LA).toISOString()
const pastDay = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10)

async function coach(): Promise<ProviderActor> {
  const c = await makeProvider('Past Coach')
  await db.query(`UPDATE providers SET private_minutes = 60, timezone = $2 WHERE id = $1`, [c.providerId, LA])
  await as(c)('courts.save', { name: 'Central Park Courts' })
  return c
}

describe('availability past-date refusal', () => {
  it('refuses a past occurrenceRef distinctly from a missing one', async () => {
    await resetDb()
    const c = await coach()
    const r0 = await as(c)('availability.days', { from: D, to: D })
    await as(c)('availability.add', {
      date: D, startsAt: iso(D, '18:00'), endsAt: iso(D, '19:00'), recurrence: 'weekly',
      court: { mode: 'default' }, revision: r0.revision,
    })
    const [rule] = await db.query<{ id: string }>(`SELECT id FROM provider_hours WHERE provider_id = $1`, [c.providerId])
    const r1 = await as(c)('availability.days', { from: D, to: D })
    const remove = await as(c)('availability.remove', {
      occurrenceRef: `r:${rule.id}@${pastDay}`, revision: r1.revision, scope: 'once',
      visible: { startsAt: iso(D, '18:00'), endsAt: iso(D, '19:00') },
      range: { from: pastDay, to: pastDay },
    }).then(() => 'written', (e: { status?: number; details?: { reason?: string } }) => `${e.status}:${e.details?.reason}`)
    expect(remove).toBe('409:target_past')
  })

  it('remove-once succeeds on a live weekly occurrence that holds a booked lesson', async () => {
    await resetDb()
    const c = await coach()
    const r0 = await as(c)('availability.days', { from: D, to: D })
    await as(c)('availability.add', {
      date: D, startsAt: iso(D, '18:00'), endsAt: iso(D, '20:00'), recurrence: 'weekly',
      court: { mode: 'default' }, revision: r0.revision,
    })
    const { sessionIds: [id] } = await makeSeries(c, { title: 'Evening group', kind: 'group', capacity: 8, startDate: D, methods: ['cash'], priceCents: 5000 })
    await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [id, iso(D, '18:00'), iso(D, '19:00')])
    const player = await makeUser('Lane Player')
    await forceBooking(id, player)
    const r1 = await as(c)('availability.days', { from: D, to: addDays(D, 7) })
    const occ = r1.days[0].occurrences[0]
    const removed = await as(c)('availability.remove', {
      occurrenceRef: occ.key, revision: r1.revision, scope: 'once',
      visible: { startsAt: occ.fragments[0].startsAt, endsAt: occ.fragments[0].endsAt },
      range: { from: D, to: addDays(D, 7) },
    })
    expect(removed.unchanged).toBe(false)
  })

  it('derive returns no occurrences for a past date', async () => {
    await resetDb()
    const c = await coach()
    const r0 = await as(c)('availability.days', { from: D, to: D })
    await as(c)('availability.add', {
      date: D, startsAt: iso(D, '18:00'), endsAt: iso(D, '19:00'), recurrence: 'weekly',
      court: { mode: 'default' }, revision: r0.revision,
    })
    const past = await as(c)('availability.days', { from: pastDay, to: pastDay })
    expect(past.days[0].past).toBe(true)
    expect(past.days[0].occurrences).toEqual([])
  })
})
