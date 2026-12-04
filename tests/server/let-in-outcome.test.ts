import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday, formatDateTime, formatTime } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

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

const approve = (coach: Awaited<ReturnType<typeof makeProvider>>, bookingId: string) => as(coach)('bookings.approve', { bookingId }) as Promise<Record<string, unknown>>

const localDay = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${date}T12:00:00Z`)).replace(', ', ' ')
const startOf = async (sessionId: string) => (await db.query<{ startsAt: Date; timezone: string }>(`SELECT s.starts_at AS "startsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1`, [sessionId]))[0]
const coachItems = async (coach: Awaited<ReturnType<typeof makeProvider>>, from: string, to = from) =>
  ((await as(coach)('calendar.days', { from, to } as never)) as unknown as { days: { items: { who: string; alerts: string[] }[] }[] }).days.flatMap((d) => d.items)
const familyItems = async (viewer: Parameters<typeof as>[0], from: string, to = from) =>
  ((await as(viewer)('calendar.list', { from, to } as never)) as unknown as { items: { link: { bookingId: string | null }; status: { key: string; label: string } | null; date: string }[] }).items
const statusOf = async (id: string) => (await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [id]))[0].status

describe('Let in returns a server-authoritative outcome', () => {
  it('confirmed: outcome, session time and the in line come from the committed booking, and the confirmed session shows on the right Calendar date for both sides', async () => {
    const { coach, sessionId, date } = await room({ price: 6000 })
    const kai = await makeUser('Kai Ito')
    const placed = await as(kai)('bookings.create', { sessionId, method: 'cash' })
    expect(placed.booking.status).toBe('requested')
    expect((await coachItems(coach, date)).map((i) => i.alerts)).toEqual([['1 asking to join']])
    expect(await familyItems(kai, date)).toHaveLength(1)
    const res = await approve(coach, placed.booking.id)
    const { startsAt, timezone } = await startOf(sessionId)
    const whenText = `${formatDateTime(startsAt, timezone, { hour: undefined, minute: undefined }).replace(', ', ' ')}, ${formatTime(startsAt, timezone)}`
    expect(whenText).toBe(`${localDay(date)}, 9:00 AM`)
    expect(res).toMatchObject({ id: placed.booking.id, status: 'confirmed', outcome: 'confirmed', whenText, confirmedLine: `Kai is in · ${whenText}`, message: 'Kai is in. Kai Ito was told.' })
    expect(await statusOf(placed.booking.id)).toBe('confirmed')
    expect((await coachItems(coach, date)).map((i) => [i.who, i.alerts])).toEqual([['Kai Ito', []]])
    const mine = await familyItems(kai, date)
    expect(mine.map((i) => [i.link.bookingId, i.status?.key ?? null, i.date])).toEqual([[placed.booking.id, null, date]])
    expect(await coachItems(coach, addDays(date, -3), addDays(date, -1))).toEqual([])
    expect(await familyItems(kai, addDays(date, -3), addDays(date, -1))).toEqual([])
    expect(await familyItems(kai, addDays(date, 1), addDays(date, 3))).toEqual([])
  })

  it('waitlisted: the session is full, so there is no in line and the Calendar shows the waitlist, not a confirmed seat', async () => {
    const { coach, sessionId, date } = await room({ capacity: 1 })
    const holder = await makeUser('Holder One')
    await as(holder)('players.update', { playerId: holder.playerId, ntrp: 3.5 })
    expect((await as(holder)('bookings.create', { sessionId, method: 'cash' })).booking.status).toBe('confirmed')
    const kai = await makeUser('Kai Ito')
    const placed = await as(kai)('bookings.create', { sessionId, method: 'cash' })
    const res = await approve(coach, placed.booking.id)
    expect(res).toMatchObject({ status: 'waitlisted', outcome: 'waitlisted', confirmedLine: null, message: 'Kai is first on the waitlist. Kai Ito was told.' })
    expect(await statusOf(placed.booking.id)).toBe('waitlisted')
    expect((await coachItems(coach, date)).map((i) => [i.who, i.alerts])).toEqual([['Holder One', []]])
    expect((await familyItems(kai, date)).map((i) => i.status?.key)).toEqual(['waitlisted'])
  })

  it('offered: the payer must still act, so there is no in line; the legacy message text is unchanged and the Calendar shows the offer', async () => {
    const { coach, sessionId, date } = await room({ price: 6000, methods: ['card'], cardTiming: 'at_booking', capacity: 1 })
    const lee = await makeUser('Lee Park')
    const placed = await as(lee)('bookings.create', { sessionId, method: 'card' })
    expect(placed.booking.status).toBe('requested')
    const res = await approve(coach, placed.booking.id)
    expect(res).toMatchObject({ status: 'offered', outcome: 'offered', confirmedLine: null, message: 'Lee is in. Lee Park was told.' })
    expect(res.offerExpiresAt).not.toBeNull()
    expect(await statusOf(placed.booking.id)).toBe('offered')
    expect((await familyItems(lee, date)).map((i) => i.status?.key)).toEqual(['offered'])
  })

  it('a repeated Let in is refused as already handled and a stranger provider cannot approve it, both without any change', async () => {
    const { coach, sessionId } = await room({ price: 6000 })
    const kai = await makeUser('Kai Ito')
    const placed = await as(kai)('bookings.create', { sessionId, method: 'cash' })
    const stranger = await makeProvider('Zed Coach')
    await expect(approve(stranger, placed.booking.id)).rejects.toMatchObject({ code: 'not_found' })
    expect(await statusOf(placed.booking.id)).toBe('requested')
    await approve(coach, placed.booking.id)
    const before = JSON.stringify(await db.query(`SELECT status, updated_at FROM bookings WHERE id = $1`, [placed.booking.id]))
    await expect(approve(coach, placed.booking.id)).rejects.toMatchObject({ code: 'conflict' })
    expect(JSON.stringify(await db.query(`SELECT status, updated_at FROM bookings WHERE id = $1`, [placed.booking.id]))).toBe(before)
  })
})

describe('the in line inserts the player name as literal text in one template pass', () => {
  it('a first name containing $& or {when} is not expanded and the time stays intact', async () => {
    const { coach, sessionId, date } = await room({ price: 6000 })
    const kai = await makeUser('$&{when} Ito')
    const placed = await as(kai)('bookings.create', { sessionId, method: 'cash' })
    const res = await approve(coach, placed.booking.id)
    expect(res).toMatchObject({ outcome: 'confirmed', whenText: `${localDay(date)}, 9:00 AM`, confirmedLine: `$&{when} is in · ${localDay(date)}, 9:00 AM` })
  })
})
