import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

// #21 Dec-28 count (evidence-first): the server item list for one date with
// a confirmed booking, an invited booking, and a cancelled booking — the
// matched IDs, kinds, statuses, pay tags and pages the client count must
// reconcile against. Cancelled bookings never appear; invited ones do.
describe('calendar.list item identity for a mixed date', () => {
  it('lists confirmed + invited once each with id/kind/status/path, omits cancelled', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const base = { title: 'Clinic', kind: 'group', capacity: 4, audience: 'all', methods: ['venmo'], priceCents: 6000, startDate: '2026-12-28', startTime: '18:00' } as const
    const { sessionIds: [s1] } = await makeSeries(coach, { ...base })
    const { sessionIds: [s2] } = await makeSeries(coach, { ...base, startTime: '19:00' })
    const maya = await makeUser('Maya Chen')
    const sam = await makeUser('Sam Park')
    const { booking: kept } = await as(maya)('bookings.create', { sessionId: s1, method: 'venmo' }) as unknown as { booking: { id: string } }
    const { booking: dropped } = await as(sam)('bookings.create', { sessionId: s1, method: 'venmo' }) as unknown as { booking: { id: string } }
    await as(sam)('bookings.cancel', { bookingId: dropped.id })
    await db.query(
      `INSERT INTO bookings (id, session_id, offering_id, provider_id, player_id, player_name, booked_by_user_id, status, pay_method, price_cents)
       SELECT $1, s.id, s.offering_id, s.provider_id, $3, $4, $5, 'invited', 'venmo', s.price_cents
       FROM sessions s WHERE s.id = $2`,
      [`bkg_invited21`, s2, maya.playerId, maya.displayName, maya.userId])
    const list = await as(maya)('calendar.list', { from: '2026-12-28', to: '2026-12-28', timezone: 'America/Los_Angeles' }) as unknown as {
      items: { id: string; kind: string; status: { key: string } | null; payTag: string | null; path: string }[]
    }
    const slim = list.items.map((i) => ({ id: i.id, kind: i.kind, status: i.status?.key ?? null, payTag: i.payTag, path: i.path }))
    expect(slim).toHaveLength(2)
    expect(slim.map((i) => i.id).sort()).toEqual([`booking:${kept.id}`, 'booking:bkg_invited21'].sort())
    expect(slim.find((i) => i.id === `booking:${kept.id}`)).toMatchObject({ kind: 'group', status: null, path: `/b/${kept.id}` })
    expect(slim.find((i) => i.id === 'booking:bkg_invited21')).toMatchObject({ kind: 'group', status: 'invited', path: '/b/bkg_invited21' })
    expect(slim.some((i) => i.id === `booking:${dropped.id}`)).toBe(false)
  })
})
