import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const calendarBadge = async (who: Parameters<typeof as>[0]) => (await as(who)('account.me', {}))!.tabs.find((t) => t.key === 'calendar')!.badge
const payCards = async (who: Parameters<typeof as>[0]) => (await as(who)('todo.list', {})).cards.filter((c) => c.kind === 'pay')

async function venmoCoach() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  return coach
}

describe('To do holds only what the person must act on now', () => {
  it('a cash lesson that has not started is not a To do, stays in To pay, and appears once the lesson has started and is still unpaid', async () => {
    const coach = await venmoCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['cash', 'venmo'], repeatWeekdays: null, startDate: daysFromToday(5) })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    const bill = (await as(maya)('payments.toPay', {}))!.items.find((i) => i.bookingId === booking.id)!
    expect(bill).toMatchObject({ atCourt: true, whose: '' })
    expect(bill.dueText).toMatch(/^Bring \$60 cash/)
    expect(await payCards(maya)).toEqual([])
    expect(await as(maya)('todo.list', {})).toMatchObject({ badge: 0, cards: [] })
    expect(await calendarBadge(maya)).toBeNull()
    await startSession(sessionId, 1)
    const owed = (await as(maya)('payments.toPay', {}))!.items.find((i) => i.bookingId === booking.id)!
    expect(owed.atCourt).toBe(false)
    expect(await payCards(maya)).toHaveLength(1)
  })

  it('a Venmo or card payment is a To do; a cash lesson on the same account is not', async () => {
    const coach = await venmoCoach()
    const a = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['cash', 'venmo'], repeatWeekdays: null, startDate: daysFromToday(5) })
    const b = await makeSeries(coach, { title: 'Cardio', capacity: 4, priceCents: 2500, methods: ['cash', 'venmo'], repeatWeekdays: null, startDate: daysFromToday(6) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: a.sessionIds[0], method: 'cash' })
    await as(maya)('bookings.create', { sessionId: b.sessionIds[0], method: 'venmo' })
    const cards = await payCards(maya)
    expect(cards.map((c) => c.text)).toEqual(['I need to pay $25 for Cardio.'])
  })

  it('never puts the viewer’s own name in their own item, but keeps a kid’s name for the parent', async () => {
    const coach = await venmoCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Juniors', audience: 'juniors', capacity: 4, priceCents: 3000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(5), levelTiers: ['green_ball'] })
    const dave = await makeUser('Dave Kim')
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-03`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('bookings.create', { sessionId, playerIds: [mia.id], method: 'venmo' })
    const [card] = await payCards(dave)
    expect(card.text).toMatch(/^I need to pay \$30 for Mia’s Juniors\.$/)
    expect(card.text).not.toContain('Dave')

    const own = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(6) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: own.sessionIds[0], method: 'venmo' })
    const mine = (await payCards(maya)).map((c) => c.text)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatch(/^I need to pay \$60 for Clinic\.$/)
    expect(mine[0]).not.toMatch(/Maya|\(/)
  })

  it('puts a single managed child’s possessive before the real offering title, never twice, and leaves a two-child order as it was', async () => {
    const coach = await venmoCoach()
    const dave = await makeUser('Dave Kim')
    const junior = async (displayName: string) => (await as(dave)('family.addJunior', { displayName, birthDate: `${new Date().getUTCFullYear() - 10}-03-03`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    const mia = await junior('Mia Kim')
    const leo = await junior('Leo Kim')
    const series = (title: string, priceCents: number, day: number) => makeSeries(coach, { title, audience: 'juniors', capacity: 6, priceCents, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(day) })
    const development = await series('Junior Development (10–14)', 3500, 5)
    const owned = await series('Mia’s Clinic', 3000, 6)
    const camp = await series('Camp Day', 2500, 7)
    await as(dave)('bookings.create', { sessionId: development.sessionIds[0], playerIds: [leo.id], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: owned.sessionIds[0], playerIds: [mia.id], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: camp.sessionIds[0], playerIds: [mia.id, leo.id], method: 'venmo' })
    const texts = (await payCards(dave)).map((c) => c.text)
    expect(texts).toContain('I need to pay $35 for Leo’s Junior Development (10–14).')
    expect(texts).toContain('I need to pay $30 for Mia’s Clinic.')
    expect(texts.filter((t) => t.includes('Camp Day'))).toEqual([expect.stringMatching(/^I need to pay \$50 for Camp Day \((Mia and Leo|Leo and Mia)\)\.$/)])
    expect(texts.some((t) => /Mia’s Mia’s|Leo’s Leo’s/.test(t))).toBe(false)
  })

  it('decides a single managed child from the relationship and player id, never from names: twins, a child with the viewer, and an adult booked by the viewer', async () => {
    const coach = await venmoCoach()
    const dave = await makeUser('Dave Kim')
    const junior = async (displayName: string) => (await as(dave)('family.addJunior', { displayName, birthDate: `${new Date().getUTCFullYear() - 10}-03-03`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    const first = await junior('Mia Kim')
    const second = await junior('Mia Kim')
    expect(second.id).not.toBe(first.id)
    const series = (title: string, priceCents: number, day: number) => makeSeries(coach, { title, audience: 'all', capacity: 6, priceCents, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(day) })
    const twins = await series('Twin Camp', 2500, 5)
    const alone = await series('Solo Clinic', 3000, 6)
    const mixed = await series('Family Camp', 2000, 7)
    const adult = await series('Adult Hour', 4000, 8)
    await as(dave)('bookings.create', { sessionId: twins.sessionIds[0], playerIds: [first.id, second.id], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: alone.sessionIds[0], playerIds: [first.id], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: mixed.sessionIds[0], playerIds: [dave.playerId, second.id], method: 'venmo' })
    const other = await makeUser('Ann Adult')
    const lent = (await as(dave)('bookings.create', { sessionId: adult.sessionIds[0], playerIds: [first.id], method: 'venmo' })).bookings[0]
    await db.query(`UPDATE bookings SET player_id = $2 WHERE id = $1`, [lent.id, other.playerId])
    const texts = (await payCards(dave)).map((c) => c.text)
    const find = (title: string) => texts.filter((t) => t.includes(title))
    expect(find('Solo Clinic')).toEqual(['I need to pay $30 for Mia’s Solo Clinic.'])
    expect(find('Twin Camp')).toHaveLength(1)
    expect(find('Twin Camp')[0]).not.toContain('’s')
    expect(find('Family Camp')).toHaveLength(1)
    expect(find('Family Camp')[0]).not.toContain('’s')
    expect(find('Adult Hour')).toHaveLength(1)
    expect(find('Adult Hour')[0]).not.toContain('’s')
    const wire = JSON.stringify(await as(dave)('payments.toPay', {}))
    expect(wire).not.toMatch(/soloKid|managed|playerId|playerIds|kidName|allManaged/)
  })

  it('writes the generic lesson type in sentence case and leaves authored titles exactly as they are', async () => {
    const coach = await venmoCoach()
    const dave = await makeUser('Dave Kim')
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-03`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    const series = (title: string, kind: 'private' | 'group', priceCents: number, day: number) => makeSeries(coach, { kind, title, audience: 'all', capacity: kind === 'private' ? 1 : 4, priceCents, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(day) })
    const generic = await series('Private lesson', 'private', 9000, 5)
    const authored = await series('Private Lesson Pro', 'private', 8000, 6)
    const named = await series('Junior Development (10–14)', 'group', 3500, 7)
    const mine = await series('Private lesson', 'private', 7000, 8)
    await as(dave)('bookings.create', { sessionId: generic.sessionIds[0], playerIds: [mia.id], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: authored.sessionIds[0], playerIds: [mia.id], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: named.sessionIds[0], playerIds: [mia.id], method: 'venmo' })
    await as(dave)('bookings.create', { sessionId: mine.sessionIds[0], method: 'venmo' })
    const texts = (await payCards(dave)).map((c) => c.text).sort()
    expect(texts).toEqual([
      'I need to pay $35 for Mia’s Junior Development (10–14).',
      'I need to pay $70 for private lesson.',
      'I need to pay $80 for Mia’s Private Lesson Pro.',
      'I need to pay $90 for Mia’s private lesson.',
    ].sort())
  })

  it('the Calendar tab badge is exactly the number of To do cards: the spec’s payment plus an invite is 2', async () => {
    const coach = await venmoCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Cardio Tennis', capacity: 4, priceCents: 2500, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(4) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('clients.join', { code: await inviteCode(coach) })
    expect(await calendarBadge(maya)).toBeNull()
    await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    expect(await calendarBadge(maya)).toBe(1)
    await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], startDate: daysFromToday(8), startTime: '10:00', durationMinutes: 60, holidays: 'keep', forPlayerId: maya.playerId, allowOverlap: true,
    } as never)
    const todo = await as(maya)('todo.list', {})
    expect(todo.cards.map((c) => c.kind).sort()).toEqual(['invite', 'pay'])
    expect(todo.badge).toBe(2)
    expect(todo.cards.every((c) => c.badge)).toBe(true)
    expect(await calendarBadge(maya)).toBe(2)
    expect(await calendarBadge(maya)).toBe(todo.cards.length)
  })

  it('a coach’s badge counts every card too, including a card to send back that used to be uncounted', async () => {
    const coach = await venmoCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(5) })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await as(maya)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    const todo = await as(coach)('todo.list', {})
    expect(todo.cards.length).toBeGreaterThan(0)
    expect(await calendarBadge(coach)).toBe(todo.cards.length)
    expect(todo.badge).toBe(todo.cards.length)
  })
})
