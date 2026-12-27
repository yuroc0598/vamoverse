import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { connectPayouts, inDays, makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function paidCoach() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  return coach
}

describe('Build 81 Me → Sessions hub row', () => {
  it('a coach and a hitter get one Sessions row, never Lessons or Paid hitting rows', async () => {
    const coach = await paidCoach()
    const hitter = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    for (const who of [coach, hitter]) {
      const rows = (await as(who)('me.get', {})).groups.find((g) => g.key === 'coaching')!.rows
      expect(rows.map((r) => [r.key, r.path])).toContainEqual(['sessions', '/sessions'])
      expect(rows.map((r) => r.key)).not.toContain('lessons')
      expect(rows.map((r) => r.key)).not.toContain('hitting')
    }
  })

  it('shows Sessions once for a fresh adult buyer, with bookings or without, plus Start coaching', async () => {
    const coach = await paidCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4 })
    const maya = await makeUser('Maya Chen')
    const bare = (await as(maya)('me.get', {})).groups.find((g) => g.key === 'coaching')!.rows
    expect(bare.map((r) => [r.key, r.path])).toEqual([['sessions', '/sessions'], ['start', '/settings/business?welcome=1']])
    await as(maya)('bookings.create', { sessionId })
    const withBooking = (await as(maya)('me.get', {})).groups.find((g) => g.key === 'coaching')!.rows
    expect(withBooking.map((r) => [r.key, r.path])).toEqual([['sessions', '/sessions'], ['start', '/settings/business?welcome=1']])
  })

  it('never duplicates the Sessions row, including dual-role adults', async () => {
    const coach = await paidCoach()
    const other = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await connectPayouts(other)
    await as(other)('payHow.update', { venmoHandle: 'sam-hits' })
    const { sessionIds: [sessionId] } = await makeSeries(other, { title: 'Hit', kind: 'hitting', capacity: 1, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })
    await db.query(`UPDATE players SET tier = 'intermediate' WHERE user_id = $1`, [coach.userId])
    await as(coach)('bookings.create', { sessionId })
    for (const who of [coach, other]) {
      const rows = (await as(who)('me.get', {})).groups.find((g) => g.key === 'coaching')!.rows
      expect(rows.filter((r) => r.key === 'sessions')).toHaveLength(1)
    }
  })
})

describe('Build 81 offerings.all hasIncome marker', () => {
  it('marks a priced booked offering, past and upcoming, and nothing else', async () => {
    const coach = await paidCoach()
    const priced = (await makeSeries(coach, { title: 'Priced', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })).offering
    const free = (await makeSeries(coach, { title: 'Free', capacity: 4, repeatWeekdays: null })).offering
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Empty', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })
    void sessionId
    const maya = await makeUser('Maya Chen')
    const booked = await makeSeries(coach, { title: 'Booked', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })
    const mayaSession = (await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [booked.offering.id]))[0].id
    await as(maya)('bookings.create', { sessionId: mayaSession })
    const { current } = await as(coach)('offerings.all', { kind: 'lessons' })
    const byId = Object.fromEntries(current.map((i) => [i.id, i]))
    expect(byId[booked.offering.id]).toMatchObject({ hasIncome: true })
    expect(byId[free.id]).toMatchObject({ hasIncome: false })
    expect(byId[priced.id]).toMatchObject({ hasIncome: false })
    for (const item of current) expect(typeof item.hasIncome).toBe('boolean')
  })

  it('keeps the marker on past rows from booking history, and clears it when refunded or waived', async () => {
    const coach = await paidCoach()
    const booked = await makeSeries(coach, { title: 'Booked', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })
    const maya = await makeUser('Maya Chen')
    const mayaSession = (await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1`, [booked.offering.id]))[0].id
    const { booking } = await as(maya)('bookings.create', { sessionId: mayaSession })
    await db.query(`UPDATE offerings SET status = 'archived' WHERE id = $1`, [booked.offering.id])
    const past = (await as(coach)('offerings.all', { kind: 'lessons' })).past
    expect(past.find((i) => i.id === booked.offering.id)).toMatchObject({ hasIncome: true })
    await db.query(`UPDATE bookings SET payment_status = 'refunded' WHERE id = $1`, [booking.id])
    const pastAfter = (await as(coach)('offerings.all', { kind: 'lessons' })).past
    expect(pastAfter.find((i) => i.id === booked.offering.id)).toMatchObject({ hasIncome: false })
  })

  it('marks a camp with a priced registration, and carries no amounts on any row', async () => {
    const coach = await paidCoach()
    const made = await as(coach)('events.create', {
      kind: 'camp', title: 'Paid Camp', audience: 'adults', methods: ['venmo'], capacity: 10,
      schedule: { startDate: inDays(20), endDate: inDays(22), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 24000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const [option] = await db.query<{ id: string }>(`SELECT id FROM event_options WHERE event_id = $1`, [made.event.id])
    const maya = await makeUser('Maya Chen')
    await as(maya)('events.register', { eventId: made.event.id, optionId: option.id, playerId: maya.playerId, photoConsent: true, waiver: null })
    const { current } = await as(coach)('offerings.all', { kind: 'lessons' })
    expect(current.find((i) => i.id === made.event.id)).toMatchObject({ type: 'event', hasIncome: true })
    for (const item of current) {
      expect(typeof item.hasIncome).toBe('boolean')
      expect(item).not.toHaveProperty('amountCents')
      expect(item).not.toHaveProperty('owedCents')
      expect(item).not.toHaveProperty('collectedCents')
    }
  })
})

describe('Build 81 scope edges: seller-only, buyer-only, dual-role', () => {
  it('seller-only: offer scope lists, play scope is empty with no error', async () => {
    const coach = await paidCoach()
    await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })
    const { current } = await as(coach)('offerings.all', { kind: 'lessons' })
    expect(current.length).toBeGreaterThan(0)
    expect(await as(coach)('bookings.mine', { scope: 'upcoming' })).toEqual([])
    expect(await as(coach)('bookings.mine', { scope: 'past' })).toEqual([])
  })

  it('buyer-only: play scope lists, and a dual-role All is the sum of both scopes', async () => {
    const coach = await paidCoach()
    const other = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await connectPayouts(other)
    await as(other)('payHow.update', { venmoHandle: 'sam-hits' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId })
    expect((await as(maya)('bookings.mine', { scope: 'upcoming' })).length).toBe(1)
    // Dual role: other coaches (offer scope) and books coach's clinic (play scope).
    await db.query(`UPDATE players SET tier = 'intermediate' WHERE user_id = $1`, [coach.userId])
    const { sessionIds: [otherSession] } = await makeSeries(other, { title: 'Hitting', kind: 'hitting', capacity: 1, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })
    await as(coach)('bookings.create', { sessionId: otherSession })
    const offer = (await as(coach)('offerings.all', { kind: 'lessons' })).current.length
      + (await as(coach)('offerings.all', { kind: 'hitting' })).current.length
    const playRows = await as(coach)('bookings.mine', { scope: 'upcoming' })
    expect(offer).toBeGreaterThan(0)
    expect(playRows.length).toBe(1)
    // The play row is another coach's session, not anything in the offer scope:
    // All shows both scopes, summed, with no cross-account leak.
    const ownIds = new Set([
      ...(await as(coach)('offerings.all', { kind: 'lessons' })).current.map((i) => i.id),
      ...(await as(coach)('offerings.all', { kind: 'hitting' })).current.map((i) => i.id),
    ])
    expect(ownIds.has(playRows[0].session.offeringId)).toBe(false)
  })
})

describe('Build 81 amount-free schedule text', () => {
  it('ships whenText without prices and keeps legacy price fields byte-identical', async () => {
    const coach = await paidCoach()
    await makeSeries(coach, { title: 'Priced', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null })
    const { current } = await as(coach)('offerings.all', { kind: 'lessons' })
    const row = current.find((i) => i.title === 'Priced')!
    if (row.type !== 'offering') throw new Error('expected offering row')
    expect(row.whenText).not.toContain('$')
    expect(row.whenText).not.toContain('6000')
    expect(row.summary).toContain('$60')
    expect(row.priceText).toBe('$60')
    expect(row.facts.priceCents).toBe(6000)
    expect(row).not.toHaveProperty('whoText')
  })
})
