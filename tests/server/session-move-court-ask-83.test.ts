import { beforeEach, describe, expect, it } from 'vitest'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

async function world() {
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const north = await as(coach)('courts.save', { name: 'North Courts' }) as unknown as { id: string }
  const south = await as(coach)('courts.save', { name: 'South Courts' }) as unknown as { id: string }
  const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000 })
  return { coach, sid, north: north.id, south: south.id }
}

describe('C14 follow-up: no stale time text after a court-only revision', () => {
  it('combined time+court revision names BOTH changes (no omission)', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const south = await as(coach)('courts.save', { name: 'South Courts' }) as unknown as { id: string }
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' }) as unknown as { booking: { id: string } }
    await as(coach)('sessions.move', { sessionId: sid, startTime: '20:30', courtId: south.id })
    const detail = await as(maya)('bookings.get', { bookingId: booking.id }) as unknown as { moveAsk: { text: string } | null; change: { state: string } }
    expect(detail.change.state).toBe('pending')
    expect(detail.moveAsk!.text).toMatch(/from .* to /)
    expect(detail.moveAsk!.text).toMatch(/New court: South Courts/)
    const cards = await as(maya)('todo.list', {}) as unknown as { cards: { id: string; text: string }[] }
    expect(cards.cards.find((c) => c.id === `move:${booking.id}`)!.text).toMatch(/New court: South Courts/)
  })

  it('time-only revisions carry no court sentence (regression)', async () => {
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sid] } = await makeSeries(coach, { title: 'Private', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId: sid, method: 'venmo' }) as unknown as { booking: { id: string } }
    await as(coach)('sessions.move', { sessionId: sid, startTime: '20:30' })
    const detail = await as(maya)('bookings.get', { bookingId: booking.id }) as unknown as { moveAsk: { text: string } | null }
    expect(detail.moveAsk!.text).toMatch(/from .* to /)
    expect(detail.moveAsk!.text).not.toMatch(/court/i)
  })

  it('group juniors (UX-2 report): place-only terms per learner, no from/to delta', async () => {
    const w = await world()
    const { sessionIds: [sid] } = await makeSeries(w.coach, { title: 'Kim Group', kind: 'group', capacity: 4, audience: 'all', methods: ['venmo'], priceCents: 6000 })
    const dave = await makeUser('Dave Kim')
    const noah = (await as(dave)('family.addJunior', { displayName: 'Noah Kim', birthDate: '2016-05-01', guardianConsent: true, level: { tier: 'green_ball' } } as never))!.id
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: '2014-02-01', guardianConsent: true, level: { tier: 'green_ball' } } as never))!.id
    const b1 = await as(dave)('bookings.create', { sessionId: sid, method: 'venmo', playerIds: [noah] }) as unknown as { bookings: { id: string }[] }
    const b2 = await as(dave)('bookings.create', { sessionId: sid, method: 'venmo', playerIds: [leo] }) as unknown as { bookings: { id: string }[] }
    await as(w.coach)('sessions.move', { sessionId: sid, startTime: '20:30' })
    await as(dave)('bookings.acceptChange', { bookingId: b1.bookings[0].id })
    await as(dave)('bookings.acceptChange', { bookingId: b2.bookings[0].id })
    await as(w.coach)('sessions.move', { sessionId: sid, courtId: w.south })
    for (const id of [b1.bookings[0].id, b2.bookings[0].id]) {
      const detail = await as(dave)('bookings.get', { bookingId: id }) as unknown as { moveAsk: { text: string } | null }
      expect(detail.moveAsk!.text).toMatch(/South Courts/)
      expect(detail.moveAsk!.text).not.toMatch(/from /)
    }
  })

  it.each([['adult self-book', false], ['junior via parent', true]])('%s: pending prompt names the court, history preserved', async (_label, junior) => {
    const w = await world()
    const dave = await makeUser('Dave Kim')
    const playerId = junior
      ? ((await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: '2015-03-01', guardianConsent: true, level: { tier: 'green_ball' } } as never))!.id)
      : dave.playerId
    const { booking } = await as(dave)('bookings.create', { sessionId: w.sid, method: 'venmo', ...(junior ? { playerIds: [playerId] } : {}) }) as unknown as { booking: { id: string } }
    await as(w.coach)('sessions.move', { sessionId: w.sid, startTime: '20:30' })
    await as(dave)('bookings.acceptChange', { bookingId: booking.id })
    const history = await as(dave)('bookings.get', { bookingId: booking.id }) as unknown as { rescheduledFrom: string | null }
    expect(history.rescheduledFrom).not.toBeNull()
    await as(w.coach)('sessions.move', { sessionId: w.sid, courtId: w.south })
    const detail = await as(dave)('bookings.get', { bookingId: booking.id }) as unknown as {
      change: { rev: string | null; state: string }; moveAsk: { text: string } | null; rescheduledFrom: string | null }
    expect(detail.change.state).toBe('pending')
    // Prompt names the changed location, with no time-delta wording.
    expect(detail.moveAsk!.text).toMatch(/South Courts/)
    expect(detail.moveAsk!.text).not.toMatch(/from .* to /)
    // History times preserved through the court revision.
    expect(detail.rescheduledFrom).toBe(history.rescheduledFrom)
    // To-do card agrees: court text, no stale delta.
    const cards = await as(dave)('todo.list', {}) as unknown as { cards: { id: string; text: string }[] }
    const card = cards.cards.find((c) => c.id === `move:${booking.id}`)!
    expect(card.text).toMatch(/South Courts/)
    expect(card.text).not.toMatch(/from .* to /)
  })
})
