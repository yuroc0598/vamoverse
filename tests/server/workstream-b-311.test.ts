import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { resetDb } from '../helpers/db'
import { forceBooking, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const status = async (id: string) => {
  const [b] = await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [id])
  return b.status
}

describe('workstream B change 11: group moves are coach-only, same class identity', () => {
  it('refuses a family move of a group booking with group_coach_only', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [g] } = await makeSeries(coach, { kind: 'group', capacity: 4, priceCents: 0, repeatWeekdays: [3, 4] })
    const maya = await makeUser('Maya Chen')
    const made = await as(maya)('bookings.create', { sessionId: g }) as unknown as { booking: { id: string } }
    const ids = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = (SELECT offering_id FROM sessions WHERE id = $1) ORDER BY starts_at`, [g])
    const err = await as(maya)('bookings.move', { bookingId: made.booking.id, sessionId: ids[1].id }).then(() => null, (e) => e as { status: number; code: string; details: { reason: string } })
    expect(err).toMatchObject({ status: 403, code: 'forbidden', details: { reason: 'group_coach_only' } })
  })

  it('lists only same-offering dates as move targets', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const a = await makeSeries(coach, { title: 'Private A', kind: 'private', capacity: 1, methods: ['cash'], priceCents: 9000, startTime: '18:00', repeatWeekdays: [3, 4] })
    const other = await makeSeries(coach, { title: 'Private B', kind: 'private', capacity: 1, methods: ['cash'], priceCents: 9000, startTime: '19:30' })
    const maya = await makeUser('Maya Chen')
    const aIds = a.sessionIds as string[]
    const made = await as(maya)('bookings.create', { sessionId: aIds[0], method: 'cash' }) as unknown as { booking: { id: string } }
    const targets = await as(maya)('bookings.moveTargets', { bookingId: made.booking.id }) as unknown as { allowed: boolean; times: { sessionId: string }[] }
    expect(targets.allowed).toBe(true)
    expect(targets.times.length).toBeGreaterThan(0)
    const offeringOf = async (id: string) => (await db.query<{ o: string }>(`SELECT offering_id AS o FROM sessions WHERE id = $1`, [id]))[0].o
    const home = await offeringOf(aIds[0])
    for (const t of targets.times) expect(await offeringOf(t.sessionId)).toBe(home)
    expect(targets.times.some((t) => t.sessionId === (other.sessionIds as string[])[0])).toBe(false)
  })
})

describe('workstream B change 10: conflicts check active bookings only', () => {
  async function clashWorld() {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    // Two overlapping 1:1 sessions: blocker (repeating, so the holder can
    // move away through the real path) + level-gated target (requests).
    const blockerSeries = await makeSeries(coach, { kind: 'private', capacity: 1, priceCents: 0, startTime: '18:00', repeatWeekdays: [3, 4] })
    const blockerIds = blockerSeries.sessionIds as string[]
    const blocker = blockerIds[0]
    const { sessionIds: [target] } = await makeSeries(coach, { kind: 'private', capacity: 1, priceCents: 0, startTime: '18:00', levelSystem: 'ntrp', levelMin: 3.5, levelMax: 4.5, repeatWeekdays: [3, 4] })
    const holder = await makeUser('Holder')
    const asker = await makeUser('Asker')
    const blockId = await forceBooking(blocker, holder)
    const req = await as(asker)('bookings.create', { sessionId: target }) as unknown as { booking: { id: string; status: string } }
    expect(req.booking.status).toBe('requested')
    return { coach, holder, blockerIds, target, blockId, reqId: req.booking.id }
  }

  it('keeps one conflict example: approve is refused while an active booking holds the time', async () => {
    const { coach, reqId } = await clashWorld()
    const err = await as(coach)('bookings.approve', { bookingId: reqId }).then(() => null, (e) => e as { details: { reason: string } })
    expect(err).toBeTruthy()
  })

  it('cancelled bookings do not block approval', async () => {
    const { coach, blockId, reqId } = await clashWorld()
    await db.query(`UPDATE bookings SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [blockId])
    await as(coach)('bookings.approve', { bookingId: reqId })
    expect(await status(reqId)).toBe('confirmed')
  })

  it('moving the blocker away clears the conflict', async () => {
    const { holder, blockerIds, blockId, coach, reqId } = await clashWorld()
    await as(holder)('bookings.move', { bookingId: blockId, sessionId: blockerIds[1] })
    await as(coach)('bookings.approve', { bookingId: reqId })
    expect(await status(reqId)).toBe('confirmed')
  })
})

describe('workstream B change 3: eligibility per player and occurrence', () => {
  it('one child plus one spot books (not waitlists)', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [juniors] } = await makeSeries(coach, { audience: 'juniors', capacity: 1, startTime: '15:00' })
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo', birthDate: '2016-05-01', guardianConsent: true, level: { tier: 'green_ball' } })) as unknown as { id: string }
    const made = await as(dave)('bookings.create', { sessionId: juniors, playerIds: [leo.id] }) as unknown as { booking: { status: string } }
    expect(made.booking.status).toBe('confirmed')
  })

  it('a party bigger than the open seats is refused with spotsLeft', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [g] } = await makeSeries(coach, { kind: 'group', capacity: 1, priceCents: 0, audience: 'juniors' })
    const dave = await makeUser('Dave Kim')
    const noah = (await as(dave)('family.addJunior', { displayName: 'Noah', birthDate: '2015-04-01', guardianConsent: true, level: { tier: 'green_ball' } })) as unknown as { id: string }
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo', birthDate: '2016-05-01', guardianConsent: true, level: { tier: 'green_ball' } })) as unknown as { id: string }
    await as(dave)('bookings.create', { sessionId: g, playerIds: [noah.id] })
    const err = await as(dave)('bookings.create', { sessionId: g, playerIds: [noah.id, leo.id] }).then(() => null, (e) => e as { details: { reason: string; spotsLeft: number } })
    expect(err?.details.reason).toBe('not_enough_spots')
  })

  it('names the ineligible player instead of failing the whole party silently', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [adults] } = await makeSeries(coach, { audience: 'adults' })
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo', birthDate: '2016-05-01', guardianConsent: true, level: { tier: 'green_ball' } })) as unknown as { id: string }
    const err = await as(dave)('bookings.create', { sessionId: adults, playerIds: [leo.id, dave.playerId] }).then(() => null, (e) => e as { details: { reason: string; playerId: string } })
    expect(err?.details).toMatchObject({ reason: 'not_eligible', playerId: leo.id })
  })

  it('rebooking an already-booked player returns the existing booking', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    const { sessionIds: [g] } = await makeSeries(coach, { kind: 'group', capacity: 4, priceCents: 0, audience: 'juniors' })
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo', birthDate: '2016-05-01', guardianConsent: true, level: { tier: 'green_ball' } })) as unknown as { id: string }
    const first = await as(dave)('bookings.create', { sessionId: g, playerIds: [leo.id] }) as unknown as { booking: { id: string } }
    const second = await as(dave)('bookings.create', { sessionId: g, playerIds: [leo.id] }) as unknown as { booking: { id: string } }
    expect(second.booking.id).toBe(first.booking.id)
  })

  it('an empty move picker returns no times instead of throwing', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [only] } = await makeSeries(coach, { kind: 'private', capacity: 1, methods: ['cash'], priceCents: 9000, startTime: '18:00' })
    const maya = await makeUser('Maya Chen')
    const made = await as(maya)('bookings.create', { sessionId: only, method: 'cash' }) as unknown as { booking: { id: string } }
    const targets = await as(maya)('bookings.moveTargets', { bookingId: made.booking.id }) as unknown as { allowed: boolean; times: unknown[] }
    expect(targets.allowed).toBe(true)
    expect(targets.times).toEqual([])
  })

  it('move targets carry the enrollment line and skip booked and cancelled dates', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const series = await makeSeries(coach, { title: 'Clinic', kind: 'group', capacity: 4, priceCents: 0, startTime: '18:00', repeatWeekdays: [3, 4, 5] })
    const ids = series.sessionIds as string[]
    expect(ids.length).toBeGreaterThanOrEqual(3)
    const maya = await makeUser('Maya Chen')
    const made = await as(maya)('bookings.create', { sessionId: ids[0] }) as unknown as { booking: { id: string } }
    // Book Maya into the second date too, and cancel the third.
    await as(maya)('bookings.create', { sessionId: ids[1] })
    await db.query(`UPDATE sessions SET status = 'cancelled' WHERE id = $1`, [ids[2]])
    const targets = await as(maya)('bookings.moveTargets', { bookingId: made.booking.id }) as unknown as { allowed: boolean; times: { sessionId: string; spotsText: string | null }[] }
    expect(targets.allowed).toBe(true)
    const listed = targets.times.map((t) => t.sessionId)
    expect(listed).not.toContain(ids[1])
    expect(listed).not.toContain(ids[2])
    for (const t of targets.times) expect(t.spotsText).toMatch(/spot/)
  })
})
