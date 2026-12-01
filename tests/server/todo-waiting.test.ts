import { beforeEach, describe, expect, it } from 'vitest'
import { admitConfirmText, coachSeatsLabel } from '@/lib/format'
import { outsideMethods } from '@/server/modules/payments/paid-fix'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, startSession } from '../helpers/factories'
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

  it('the admit confirm lists every way the lesson takes', () => {
    const text = admitConfirmText({ group: 'Match Play', capacity: 2, taken: 2, name: 'Sam', count: 3, kids: false, daily: false, payer: 'Sam Okafor', amountCents: 3000, method: 'cash', methods: ['venmo', 'cash'] })
    expect(text).toContain('Sam Okafor will be asked to pay $30 (Venmo or cash)')
  })

  it('All came twice says everyone was already marked', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 2, priceCents: 0, methods: [] })
    await as(await makeUser('Maya Chen'))('bookings.create', { sessionId })
    await startSession(sessionId)
    expect((await as(coach)('attendance.everyoneCame', { sessionId })).message).toBe('Marked 1 as there.')
    expect((await as(coach)('attendance.everyoneCame', { sessionId })).message).toBe('Everyone was already marked.')
  })

  it('with card among the ways, the card amount includes its fee', () => {
    const text = admitConfirmText({ group: 'Match Play', capacity: 2, taken: 2, name: 'Sam', count: 3, kids: false, daily: false, payer: 'Sam Okafor', amountCents: 6000, method: 'venmo', methods: ['venmo', 'card'] })
    expect(text).toContain('Sam Okafor will be asked to pay $60 (Venmo) or $62.')
    expect(text).toMatch(/or \$62\.\d\d by card/)
  })

  it('Mark paid offers only the outside ways the lesson takes', () => {
    expect(outsideMethods(['card', 'venmo'])).toEqual(['venmo'])
    expect(outsideMethods(['venmo', 'zelle', 'cash', 'card'])).toEqual(['venmo', 'zelle', 'cash'])
    expect(outsideMethods(['card'])).toEqual([])
  })
})
