import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makePaidSeries, makeProvider, makeSeries, makeUser, notificationsFor, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'
import type { Actor } from '@/server/modules/users/accounts'
import type { ProviderActor } from '@/server/commands/define'

beforeEach(resetDb)

const day = (n: number) => addDays(todayIn('America/Los_Angeles'), n)
const addKid = (parent: Actor, name: string, tier = 'green_ball') =>
  as(parent)('family.addJunior', { displayName: name, birthDate: '2015-03-03', guardianConsent: true, level: { tier } } as never)

async function juniorCoach(): Promise<ProviderActor> {
  const coach = await makeProvider('Alex Rivera')
  await verifySafety(coach)
  return coach
}

describe('family orders that don’t fail because of one kid', () => {
  it('asks to book the others when one can’t join, and books only them', async () => {
    const coach = await juniorCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Group', audience: 'juniors', capacity: 6, repeatWeekdays: null })
    const dave = await makeUser('Dave')
    const noah = await addKid(dave, 'Noah')
    const quote = await as(dave)('orders.quote', { sessionId, playerIds: [noah.id, dave.playerId] })
    expect(quote.players.map((p) => [p.name, p.status])).toEqual([['Noah', 'ok'], ['Dave', 'ineligible']])
    expect(quote.ask).toEqual({ text: 'Dave can’t join: this session is for juniors. Book Noah only?', label: 'Book Noah', playerIds: [noah.id], waitlistPlayerIds: [], requestPlayerIds: [] })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: quote.ask!.playerIds })
    expect(booked.bookings.map((b) => b.playerName)).toEqual(['Noah'])
  })

  it('books one kid and waitlists the other in one tap when there’s only one spot', async () => {
    const coach = await juniorCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Group', audience: 'juniors', capacity: 1, repeatWeekdays: null })
    const dave = await makeUser('Dave')
    const [noah, leo] = [await addKid(dave, 'Noah'), await addKid(dave, 'Leo')]
    const quote = await as(dave)('orders.quote', { sessionId, playerIds: [noah.id, leo.id] })
    expect(quote.ask).toEqual({ text: 'No spot for Leo. Book Noah and put Leo on the waitlist?', label: 'Book Noah', playerIds: [noah.id], waitlistPlayerIds: [leo.id], requestPlayerIds: [] })
    expect(quote.lines.map((l) => l.label)).toEqual(['Noah'])
    const result = await as(dave)('bookings.create', { sessionId, playerIds: [noah.id], waitlistPlayerIds: [leo.id] })
    expect(result.bookings.map((b) => [b.playerName, b.status])).toEqual([['Noah', 'confirmed']])
    expect(result).toMatchObject({ message: 'Noah is booked. Leo is on the waitlist.', waitlisted: [{ playerName: 'Leo', status: 'waitlisted' }] })
    await expect(as(dave)('bookings.create', { sessionId, playerIds: [leo.id, noah.id] })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('books the others and sends the kid who needs the coach’s OK as a request, in the same sentence', async () => {
    const coach = await juniorCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Green Group', audience: 'juniors', capacity: 6, levelTiers: ['green_ball'], repeatWeekdays: null, priceCents: 3000, methods: ['cash'] })
    const dave = await makeUser('Dave')
    const [noah, leo] = [await addKid(dave, 'Noah'), await addKid(dave, 'Leo', 'orange_ball')]
    const quote = await as(dave)('orders.quote', { sessionId, playerIds: [noah.id, leo.id], method: 'cash' })
    expect(quote.ask).toEqual({ text: 'Leo needs Alex’s OK. Book Noah and ask Alex about Leo?', label: 'Book', playerIds: [noah.id], waitlistPlayerIds: [], requestPlayerIds: [leo.id] })
    expect(quote.totalCents).toBe(3000)
    await expect(as(dave)('bookings.create', { sessionId, playerIds: [noah.id, leo.id], method: 'cash' })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'needs_approval' } })
    const result = await as(dave)('bookings.create', { sessionId, playerIds: [noah.id], requestPlayerIds: [leo.id], method: 'cash' })
    expect(result.message).toBe('Noah is booked. Leo needs Alex’s OK, so we’ve asked Alex.')
    expect(result.bookings.map((b) => b.playerName)).toEqual(['Noah'])
    expect(result.requested.map((b) => [b.playerName, b.status])).toEqual([['Leo', 'requested']])
  })

  it('is safe to retry with the same requestId', async () => {
    const coach = await juniorCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Group', audience: 'juniors', capacity: 6, repeatWeekdays: null })
    const dave = await makeUser('Dave')
    const [noah, leo] = [await addKid(dave, 'Noah'), await addKid(dave, 'Leo')]
    const input = { sessionId, playerIds: [noah.id, leo.id], requestId: 'retry-request-1' }
    const once = await as(dave)('bookings.create', input)
    const twice = await as(dave)('bookings.create', input)
    expect(twice.bookings.map((b) => b.id).sort()).toEqual(once.bookings.map((b) => b.id).sort())
    expect(await db.query(`SELECT 1 FROM bookings WHERE session_id = $1`, [sessionId])).toHaveLength(2)
  })
})

describe('every Tue until…', () => {
  it('books every remaining lesson up to the date and waitlists a full date in one tap', async () => {
    const coach = await makeProvider('Alex Rivera')
    const weekday = weekdayOf(day(2))
    const { sessionIds } = await makeSeries(coach, { title: 'Tue Group', capacity: 2, repeatWeekdays: [weekday], endDate: day(30) })
    for (const name of ['Ann', 'Bo']) await as(await makeUser(name))('bookings.create', { sessionId: sessionIds[1] })
    const maya = await makeUser('Maya')
    const repeat = { untilDate: day(16) }
    const quote = await as(maya)('orders.quote', { sessionId: sessionIds[0], playerIds: [maya.playerId], repeat })
    expect(quote.repeatText).toMatch(/^Every [A-Z][a-z]{2} until [A-Z][a-z]{2} \d{1,2} · 3 lessons$/)
    expect(quote.ask).toMatchObject({ text: 'Some dates are full for Maya. Book the rest and put Maya on the waitlist for those?', playerIds: [maya.playerId], waitlistPlayerIds: [maya.playerId] })
    const result = await as(maya)('bookings.create', { sessionId: sessionIds[0], playerIds: [maya.playerId], waitlistPlayerIds: [maya.playerId], repeat })
    expect(result.bookings).toHaveLength(2)
    expect(result.waitlisted).toHaveLength(1)
    expect(result.message).toBe('Maya is booked for 2 lessons. Maya is on the waitlist for 1 of the dates.')
  })

  it('saves the card once for the whole repeat, and confirms what’s left if the coach cancelled one meanwhile', async () => {
    const weekday = weekdayOf(day(3))
    const { coach, sessionIds } = await makePaidSeries({ title: 'Weekly', capacity: 4, repeatWeekdays: [weekday], endDate: day(60), cardTiming: 'at_booking' })
    const maya = await makeUser('Maya')
    const result = await as(maya)('bookings.create', { sessionId: sessionIds[0], playerIds: [maya.playerId], method: 'card', repeat: { untilDate: day(3 + 7 * 7) } })
    expect(result.bookings).toHaveLength(8)
    expect(result.message).toBe('Save a card to confirm. You’ll be charged the day before each lesson.')
    expect(new Set(result.bookings.map((b) => b.cardTiming))).toEqual(new Set(['day_before']))
    await as(coach)('sessions.cancel', { sessionId: sessionIds[4], reason: 'Courts closed' })
    await payCheckout(result.checkoutUrl)
    const statuses = await db.query<{ status: string }>(`SELECT b.status FROM bookings b WHERE b.booked_by_user_id = $1 ORDER BY b.created_at`, [maya.userId])
    expect(statuses.filter((s) => s.status === 'confirmed')).toHaveLength(7)
    expect(await notificationsFor(maya.userId)).toContain('booking.partly_confirmed')
  })
})

describe('family waitlist', () => {
  it('tells the family once when two spots open, and plainly when only one does', async () => {
    const coach = await juniorCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Group', audience: 'juniors', capacity: 2, repeatWeekdays: null })
    const others = [await makeUser('Ann'), await makeUser('Bo')]
    const kids = await Promise.all(others.map((o, i) => addKid(o, `Kid ${i}`)))
    const first = await as(others[0])('bookings.create', { sessionId, playerIds: [kids[0].id] })
    const second = await as(others[1])('bookings.create', { sessionId, playerIds: [kids[1].id] })
    const dave = await makeUser('Dave')
    const [noah, leo] = [await addKid(dave, 'Noah'), await addKid(dave, 'Leo')]
    expect((await as(dave)('orders.quote', { sessionId, playerIds: [noah.id, leo.id] })).ask).toMatchObject({ text: 'It’s full. Put Noah and Leo on the waitlist?', label: 'Join waitlist' })
    const joined = await as(dave)('bookings.create', { sessionId, waitlistPlayerIds: [noah.id, leo.id] })
    expect(joined.message).toBe('Noah and Leo are on the waitlist.')
    await as(others[0])('bookings.cancel', { bookingId: first.booking.id })
    const [one] = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind LIKE 'waitlist.%'`, [dave.userId])
    expect(one.title).toBe('A spot opened in Junior Group for Noah')
    expect(one.body).toMatch(/You’re in\. Leo is still on the waitlist\.$/)
    await as(others[1])('bookings.cancel', { bookingId: second.booking.id })
    const notes = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind LIKE 'waitlist.%' ORDER BY created_at`, [dave.userId])
    expect(notes.map((n) => n.title)).toEqual(['A spot opened in Junior Group for Noah', 'A spot opened: you’re in Junior Group'])
  })

  it('offers two spots to the family in one notice', async () => {
    const coach = await juniorCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Junior Group', audience: 'juniors', capacity: 2, repeatWeekdays: null })
    const ann = await makeUser('Ann')
    await as(ann)('bookings.create', { sessionId, playerIds: [(await addKid(ann, 'Ava')).id, (await addKid(ann, 'Ben')).id] })
    const dave = await makeUser('Dave')
    const [noah, leo] = [await addKid(dave, 'Noah'), await addKid(dave, 'Leo')]
    await as(dave)('bookings.create', { sessionId, waitlistPlayerIds: [noah.id, leo.id] })
    await as(coach)('sessions.update', { sessionId, capacity: 4 })
    const notes = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind LIKE 'waitlist.%'`, [dave.userId])
    expect(notes.map((n) => n.title)).toEqual(['Spots opened in Junior Group for Noah and Leo'])
  })
})

describe('review fixes', () => {
  it('leaves already-booked dates out of a family repeat and says so', async () => {
    const coach = await juniorCoach()
    const weekday = weekdayOf(day(2))
    const { sessionIds } = await makeSeries(coach, { title: 'Tue Juniors', audience: 'juniors', capacity: 6, repeatWeekdays: [weekday], endDate: day(30) })
    const dave = await makeUser('Dave')
    const [mia, leo] = [await addKid(dave, 'Mia'), await addKid(dave, 'Leo')]
    await as(dave)('bookings.create', { sessionId: sessionIds[1], playerIds: [mia.id] })
    const repeat = { untilDate: day(16) }
    const quote = await as(dave)('orders.quote', { sessionId: sessionIds[0], playerIds: [mia.id, leo.id], repeat })
    expect(quote.notes).toEqual([expect.stringMatching(/^Mia is already booked on [A-Z][a-z]{2} \d{1,2}\.$/)])
    expect(quote.players.map((p) => [p.name, p.lessons])).toEqual([['Mia', 2], ['Leo', 3]])
    const result = await as(dave)('bookings.create', { sessionId: sessionIds[0], playerIds: [mia.id, leo.id], repeat })
    expect(result.bookings).toHaveLength(6)
    expect(await db.query(`SELECT 1 FROM bookings WHERE booked_by_user_id = $1`, [dave.userId])).toHaveLength(6)
  })

  it('doesn’t count waitlisted dates as failures when the card for a repeat is saved', async () => {
    const weekday = weekdayOf(day(3))
    const { sessionIds } = await makePaidSeries({ title: 'Weekly', capacity: 1, repeatWeekdays: [weekday], endDate: day(40), cardTiming: 'at_booking' })
    await as(await makeUser('Ann'))('bookings.create', { sessionId: sessionIds[1], method: 'card' })
    const maya = await makeUser('Maya')
    const result = await as(maya)('bookings.create', { sessionId: sessionIds[0], playerIds: [maya.playerId], waitlistPlayerIds: [maya.playerId], method: 'card', repeat: { untilDate: day(3 + 14) } })
    expect(result.waitlisted).toHaveLength(1)
    await payCheckout(result.checkoutUrl)
    expect(await notificationsFor(maya.userId)).not.toContain('booking.partly_confirmed')
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE booked_by_user_id = $1 AND status = 'confirmed'`, [maya.userId]))).toHaveLength(2)
  })
})
