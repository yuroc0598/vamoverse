import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday, formatDateTime } from '@/lib/time'
import { confirmedLineOf, mergeRows, type Confirmed } from '@/lib/todo-confirm'
import type { TodoCard } from '@/server/modules/calendar/todo-list'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

type Coach = Awaited<ReturnType<typeof makeProvider>>

async function room(opts: { price?: number; methods?: string[]; capacity?: number; cardTiming?: string } = {}) {
  const coach = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { takesCash: true })
  const date = daysFromToday(9)
  const { sessionIds: [sessionId] } = await makeSeries(coach, {
    kind: 'hitting', title: 'Winter hitting', capacity: opts.capacity ?? 1, priceCents: opts.price ?? 4000, methods: opts.methods ?? ['cash'], cardTiming: opts.cardTiming,
    levelSystem: 'ntrp', levelMin: 3, levelMax: 4, startDate: date, startTime: '09:00', allowOverlap: true,
  })
  return { coach, sessionId, date }
}

const cards = async (coach: Coach) => ((await as(coach)('todo.list', {})) as unknown as { cards: TodoCard[] }).cards
const days = async (coach: Coach, from: string, to = from) =>
  ((await as(coach)('calendar.days', { from, to } as never)) as unknown as { days: { date: string; items: { who: string; alerts: string[] }[] }[] }).days
const requestCard = (list: TodoCard[], bookingId: string) => list.find((c) => c.kind === 'join_request' && c.actions.some((a) => a.command === 'bookings.approve' && (a.input as { bookingId: string }).bookingId === bookingId))!
const letIn = async (coach: Coach, card: TodoCard) => {
  const action = card.actions.find((a) => a.key === 'approve')!
  return as(coach)(action.command as never, action.input as never) as Promise<unknown>
}
const dayText = (date: string) => formatDateTime(`${date}T12:00:00Z`, 'UTC', { hour: undefined, minute: undefined }).replace(', ', ' ')

describe('Let in through the real To do row', () => {
  it('confirmed: the row’s own action returns the line, the row is retained after the request leaves the list, and the seat is on the session date', async () => {
    const { coach, sessionId, date } = await room({ price: 6000 })
    const kai = await makeUser('Kai Ito')
    const placed = await as(kai)('bookings.create', { sessionId, method: 'cash' })
    const before = await cards(coach)
    const card = requestCard(before, placed.booking.id)
    expect(card).toBeTruthy()
    expect(card.actions.map((a) => a.label)).toContain('Let in')
    const result = await letIn(coach, card)
    const line = confirmedLineOf(result)
    expect(line).toBe(`Kai is in · ${dayText(date)}, 9:00 AM`)
    expect(line).not.toMatch(/, [A-Z][a-z]{2} [A-Z][a-z]{2} /)
    const after = await cards(coach)
    expect(after.find((c) => c.id === card.id)).toBeUndefined()
    const kept: Confirmed = { line: line!, href: card.path, index: before.indexOf(card), refocus: false }
    const rows = mergeRows(after, { [card.id]: kept })
    expect(rows.filter((r) => r.kind === 'confirmed').map((r) => (r.kind === 'confirmed' ? r.confirmed.line : ''))).toEqual([line])
    expect(rows.filter((r) => r.kind === 'card')).toHaveLength(after.length)
    const onDate = await days(coach, date)
    expect(onDate[0].items.map((i) => [i.who, i.alerts])).toEqual([['Kai Ito', []]])
    for (const d of await days(coach, addDays(date, -3), addDays(date, -1))) expect(d.items).toEqual([])
    for (const d of await days(coach, addDays(date, 1), addDays(date, 3))) expect(d.items).toEqual([])
  })

  it('waitlisted: no confirmation line, and the Calendar shows no confirmed seat for the waiting player', async () => {
    const { coach, sessionId, date } = await room({ capacity: 1 })
    const holder = await makeUser('Holder One')
    await as(holder)('players.update', { playerId: holder.playerId, ntrp: 3.5 })
    expect((await as(holder)('bookings.create', { sessionId, method: 'cash' })).booking.status).toBe('confirmed')
    const kai = await makeUser('Kai Ito')
    const placed = await as(kai)('bookings.create', { sessionId, method: 'cash' })
    const card = requestCard(await cards(coach), placed.booking.id)
    const result = (await letIn(coach, card)) as { outcome: string; message: string }
    expect(result.outcome).toBe('waitlisted')
    expect(confirmedLineOf(result)).toBeNull()
    const rows = mergeRows(await cards(coach), {})
    expect(rows.filter((r) => r.kind === 'confirmed')).toEqual([])
    expect((await days(coach, date))[0].items.map((i) => i.who)).toEqual(['Holder One'])
  })

  it('offered: no confirmation line even though the legacy message says is in, and the booking is not a confirmed seat', async () => {
    const { coach, sessionId } = await room({ price: 6000, methods: ['card'], cardTiming: 'at_booking', capacity: 1 })
    const lee = await makeUser('Lee Park')
    const placed = await as(lee)('bookings.create', { sessionId, method: 'card' })
    const card = requestCard(await cards(coach), placed.booking.id)
    const result = (await letIn(coach, card)) as { outcome: string; message: string }
    expect(result.message).toBe('Lee is in. Lee Park was told.')
    expect(result.outcome).toBe('offered')
    expect(confirmedLineOf(result)).toBeNull()
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [placed.booking.id]))[0].status).toBe('offered')
    expect(mergeRows(await cards(coach), {}).filter((r) => r.kind === 'confirmed')).toEqual([])
  })

  it('a result without an outcome (an older server) is never treated as a confirmation', () => {
    expect(confirmedLineOf({ id: 'bkg_1', status: 'confirmed', message: 'Kai is in. Kai Ito was told.' })).toBeNull()
  })
})
