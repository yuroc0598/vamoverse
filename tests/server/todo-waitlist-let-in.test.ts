import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, todayIn } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const day = (n: number) => addDays(todayIn('America/Los_Angeles'), n)
const status = async (bookingId: string) => (await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId]))[0].status
const cards = async (coach: Awaited<ReturnType<typeof makeProvider>>) => (await as(coach)('todo.list', {})).cards

async function fullClinic() {
  const coach = await makeProvider('Alex Rivera')
  const made = await makeSeries(coach, { title: 'Clinic', capacity: 1, priceCents: 3500, methods: ['cash'], startDate: day(3), repeatWeekdays: null })
  const sessionId = made.sessionIds[0]
  const seated = await makeUser('Maya Chen')
  await as(seated)('bookings.create', { sessionId, method: 'cash' })
  const waiter = await makeUser('Ava Patel')
  const waiting = await as(waiter)('bookings.create', { sessionId, method: 'cash' })
  return { coach, sessionId, waiter, bookingId: waiting.booking.id as string }
}

describe('the true waitlist To do card says Let in and changes nothing else', () => {
  it('keeps the waiting-for-a-spot wording, the session as the card’s own detail path, and exactly one action: Let in on the existing bookings.admit', async () => {
    const w = await fullClinic()
    expect(await status(w.bookingId)).toBe('waitlisted')
    const card = (await cards(w.coach)).find((c) => c.kind === 'waiting')!
    expect(card).toMatchObject({ id: `waiting:${w.bookingId}`, badge: true, path: `/sessions/${w.sessionId}`, text: expect.stringMatching(/^Ava Patel is waiting for a spot in Clinic on .+\.$/) })
    expect(card.actions).toEqual([
      { key: 'admit', label: 'Let in', style: 'primary', command: 'bookings.admit', input: { bookingId: w.bookingId }, path: null,
        confirm: { text: expect.stringContaining('Clinic is full (1 of 1). Admit Ava anyway?'), confirmLabel: 'Let in' } },
    ])
    expect(JSON.stringify(card.actions)).not.toMatch(/Decline|decline|cancel|Open|"open"/)
  })

  it('the action still runs the existing admit with its eligibility and confirmation: a full lesson gets one more place, and a repeat or another coach is refused', async () => {
    const w = await fullClinic()
    const stranger = await makeProvider('Sam Other')
    await expect(as(stranger)('bookings.admit', { bookingId: w.bookingId })).rejects.toMatchObject({ code: 'not_found' })
    expect(await status(w.bookingId)).toBe('waitlisted')
    const done = await as(w.coach)('bookings.admit', { bookingId: w.bookingId })
    expect(done.message).toEqual(expect.any(String))
    expect(await status(w.bookingId)).not.toBe('waitlisted')
    expect((await cards(w.coach)).filter((c) => c.kind === 'waiting')).toEqual([])
    await expect(as(w.coach)('bookings.admit', { bookingId: w.bookingId })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'not_waiting' } })
    expect((await as(w.coach)('sessions.get', { sessionId: w.sessionId })).seatsText).toBe('2 of 2 booked')
  })

  it('a lesson at its kind maximum still refuses Let in, and the waiting booking stays waitlisted', async () => {
    const coach = await makeProvider('Alex Rivera')
    const made = await makeSeries(coach, { kind: 'semi_private', title: 'Small group', capacity: 4, priceCents: 5000, methods: ['cash'], startDate: day(3), repeatWeekdays: null })
    const sessionId = made.sessionIds[0]
    for (const n of ['Maya Chen', 'Olive Quinn', 'Dana Cruz', 'Rae Park']) await as(await makeUser(n))('bookings.create', { sessionId, method: 'cash' })
    const waiting = await as(await makeUser('Ava Patel'))('bookings.create', { sessionId, method: 'cash' })
    expect(await status(waiting.booking.id)).toBe('waitlisted')
    const card = (await cards(coach)).find((c) => c.kind === 'waiting')!
    expect(card.actions).toHaveLength(1)
    expect(card.actions[0]).toMatchObject({ label: 'Let in', command: 'bookings.admit' })
    await expect(as(coach)('bookings.admit', card.actions[0].input as never)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'capacity_max' } })
    expect(await status(waiting.booking.id)).toBe('waitlisted')
  })

  it('a waitlisted booking has no decline: bookings.decline still refuses it, and the card offers no cancel either', async () => {
    const w = await fullClinic()
    await expect(as(w.coach)('bookings.decline', { bookingId: w.bookingId })).rejects.toMatchObject({ code: 'conflict' })
    expect(await status(w.bookingId)).toBe('waitlisted')
    const card = (await cards(w.coach)).find((c) => c.kind === 'waiting')!
    expect(card.actions.map((a) => a.command)).toEqual(['bookings.admit'])
  })

  it('a true request keeps its asked-to-join wording and the genuine Let in / Decline on approve and decline, with Turn down confirmation, and is not the waiting card', async () => {
    const coach = await makeProvider('Alex Rivera')
    const made = await makeSeries(coach, { title: 'Advanced', capacity: 6, startDate: day(3), repeatWeekdays: null, levelSystem: 'ntrp', levelMin: 4, levelMax: 5 })
    const maya = await makeUser('Maya Chen')
    const asked = await as(maya)('bookings.create', { sessionId: made.sessionIds[0] })
    expect(asked.booking.status).toBe('requested')
    const list = await cards(coach)
    expect(list.filter((c) => c.kind === 'waiting')).toEqual([])
    const request = list.find((c) => c.kind === 'join_request')!
    expect(request.text).toMatch(/^Maya Chen asked to join Advanced on .+\.$/)
    expect(request.actions.map((a) => [a.key, a.label, a.command, a.style])).toEqual([
      ['approve', 'Let in', 'bookings.approve', 'primary'],
      ['decline', 'Decline', 'bookings.decline', 'secondary'],
    ])
    expect(request.actions[1].confirm).toEqual({ text: 'Turn down Maya?', confirmLabel: 'Decline' })
    await as(coach)('bookings.decline', request.actions[1].input as never)
    expect(await status(asked.booking.id)).toBe('declined')
  })
})
