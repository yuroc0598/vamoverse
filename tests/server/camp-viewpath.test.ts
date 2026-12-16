import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Camp 'View camp' deep link: the organizer's Money destinations resolve to
// the camp day page (/events/<id>/days/<day>); the payer always goes to
// their own sign-up (/r/<id>).

beforeEach(resetDb)

const y = new Date().getUTCFullYear()

async function camp(method: 'card' | 'venmo' = 'venmo', kind: 'camp' | 'match' = 'camp') {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const made = await as(coach)('events.create', {
    title: kind === 'camp' ? 'Winter Junior Camp' : 'Saturday Showdown',
    kind, audience: kind === 'camp' ? 'juniors' : 'all',
    methods: ['card', 'venmo'], capacity: 10,
    ...(kind === 'camp' ? { ageMin: 8, ageMax: 14 } : {}),
    schedule: { startDate: daysFromToday(10), endDate: daysFromToday(12), startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
    options: kind === 'camp'
      ? [{ label: 'All three days', priceCents: 24000 }]
      : [{ label: 'Open singles', priceCents: 3000, capacity: 8, division: { format: 'singles', gender: 'open' } }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  const optionId = ((await as(coach)('events.get', { eventId: made.event.id })) as unknown as { options: { id: string }[] }).options[0].id
  let playerId: string
  if (kind === 'camp') {
    playerId = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' as const } }) as unknown as { id: string }).id
  } else {
    [playerId] = (await db.query<{ id: string }>(`SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL`, [dave.userId])).map((r) => r.id)
  }
  const signed = await as(dave)('events.register', {
    eventId: made.event.id, optionId, playerId, photoConsent: true, method, requestId: `req-${kind}-${method}`,
  } as never)
  return { coach, dave, eventId: made.event.id as string }
}

import type { Actor } from '@/server/modules/users/accounts'
const eventDests = async (actor: Actor) => {
  const page = await as(actor)('money.ledger', { timezone: 'America/Los_Angeles' }) as unknown as {
    pending: { destination: { kind: string; path: string } | null }[]
  }
  return page.pending.map((r) => r.destination).filter((d) => d?.kind === 'event')
}

describe('camp viewPath', () => {
  it('the organizer lands on the camp day page, the family on their sign-up', async () => {
    const f = await camp()
    const [day] = await db.query<{ id: string }>(
      `SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1`, [f.eventId])
    const coachDests = await eventDests(f.coach)
    expect(coachDests.length).toBeGreaterThan(0)
    for (const d of coachDests) expect(d!.path).toBe(`/events/${f.eventId}/days/${day.id}`)
    const daveDests = await eventDests(f.dave)
    expect(daveDests.length).toBeGreaterThan(0)
    for (const d of daveDests) expect(d!.path).toMatch(/^\/r\//)
  })

  it('to-pay keeps the signed pay link (pay flow intact)', async () => {
    const f = await camp()
    const topay = await as(f.dave)('payments.toPay', {}) as unknown as { items: { link: string }[] }
    expect(topay.items.length).toBeGreaterThan(0)
    for (const item of topay.items) expect(item.link).toMatch(/^\/r\//)
  })

  it('non-camp events keep /events/ and /r/ links', async () => {
    const f = await camp('venmo', 'match')
    const coachDests = await eventDests(f.coach)
    expect(coachDests.length).toBeGreaterThan(0)
    for (const d of coachDests) expect(d!.path).toBe(`/events/${f.eventId}`)
    const daveDests = await eventDests(f.dave)
    expect(daveDests.length).toBeGreaterThan(0)
    for (const d of daveDests) {
      expect(d!.path.startsWith('/sessions/')).toBe(false)
      expect(d!.path.startsWith('/r/')).toBe(true)
    }
  })

  it('day-less camps fall back to /events/', async () => {
    const f = await camp()
    await db.query(`DELETE FROM event_days WHERE event_id = $1`, [f.eventId])
    const dests = await eventDests(f.coach)
    expect(dests.length).toBeGreaterThan(0)
    for (const d of dests) expect(d!.path).toBe(`/events/${f.eventId}`)
  })
})
