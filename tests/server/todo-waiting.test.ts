import { beforeEach, describe, expect, it } from 'vitest'
import { coachSeatsLabel } from '@/lib/format'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('someone waiting for a spot is one tap on the coach’s To do', () => {
  it('Admit runs bookings.admit with its confirm text; then the card is gone and the lesson reads 2 of 2', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 1, priceCents: 3500, methods: ['cash'] })
    await as(await makeUser('Maya Chen'))('bookings.create', { sessionId, method: 'cash' })
    const waiting = await as(await makeUser('Ava Patel'))('bookings.create', { sessionId, method: 'cash' })
    const card = (await as(coach)('todo.list', {})).cards.find((c) => c.kind === 'waiting')!
    expect(card).toMatchObject({ badge: true, path: `/sessions/${sessionId}`, text: expect.stringMatching(/^Ava Patel is waiting for a spot in Clinic on .+\.$/) })
    expect(card.actions.map((a) => [a.label, a.command, a.input, a.path])).toEqual([
      ['Admit', 'bookings.admit', { bookingId: waiting.booking.id }, null],
      ['Open', null, null, `/sessions/${sessionId}`],
    ])
    expect(card.actions[0].confirm).toMatchObject({ text: expect.stringContaining('Admit Ava'), confirmLabel: 'Admit' })
    await as(coach)(card.actions[0].command as 'bookings.admit', card.actions[0].input as never)
    expect((await as(coach)('todo.list', {})).cards.filter((c) => c.kind === 'waiting')).toEqual([])
    expect((await as(coach)('sessions.get', { sessionId })).seatsText).toBe('2 of 2 booked')
  })

  it('a lesson over its limit reads as full, not over', () => {
    expect(coachSeatsLabel(3, 2)).toBe('3 of 3 booked')
    expect(coachSeatsLabel(3, 2, 1)).toBe('3 of 3 booked · 1 waiting')
    expect(coachSeatsLabel(2, 2)).toBe('2 of 2 booked')
  })
})
