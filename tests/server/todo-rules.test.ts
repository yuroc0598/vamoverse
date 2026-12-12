import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const calendarBadge = async (who: Parameters<typeof as>[0]) => {
  const me = (await as(who)('account.me', {}))! as unknown as { tabs: { key: string; badge: number | null }[]; chatBadge: { todo: number } }
  expect(me.tabs.find((t) => t.key === 'calendar')!.badge).toBeNull()
  return me.chatBadge.todo || null
}
const dayOf = (n: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${daysFromToday(n)}T12:00:00Z`))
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
    expect(cards.map((c) => c.text)).toEqual([`You need to pay Alex $25 for Cardio on ${dayOf(6)}.`])
  })

  it('never puts the viewer’s own name in their own item, but keeps a kid’s name for the parent', async () => {
    const coach = await venmoCoach()
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Juniors', audience: 'juniors', capacity: 4, priceCents: 3000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(5), levelTiers: ['green_ball'] })
    const dave = await makeUser('Dave Kim')
    const mia = (await as(dave)('family.addJunior', { displayName: 'Mia Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-03`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('bookings.create', { sessionId, playerIds: [mia.id], method: 'venmo' })
    const [card] = await payCards(dave)
    expect(card.text).toBe(`You need to pay Alex $30 for Mia’s Juniors on ${dayOf(5)}.`)
    expect(card.text).not.toContain('Dave')

    const own = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(6) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: own.sessionIds[0], method: 'venmo' })
    const mine = (await payCards(maya)).map((c) => c.text)
    expect(mine).toHaveLength(1)
    expect(mine[0]).toBe(`You need to pay Alex $60 for Clinic on ${dayOf(6)}.`)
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
    expect(texts).toContain(`You need to pay Alex $35 for Leo’s Junior Development (10–14) on ${dayOf(5)}.`)
    expect(texts).toContain(`You need to pay Alex $30 for Mia’s Clinic on ${dayOf(6)}.`)
    expect(texts.filter((t) => t.includes('Camp Day'))).toEqual([expect.stringMatching(new RegExp(`^You need to pay Alex \\$50 for Camp Day \\((Mia and Leo|Leo and Mia)\\) on ${dayOf(7)}\\.$`))])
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
    expect(find('Solo Clinic')).toEqual([`You need to pay Alex $30 for Mia’s Solo Clinic on ${dayOf(6)}.`])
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
      `You need to pay Alex $35 for Mia’s Junior Development (10–14) on ${dayOf(7)}.`,
      `You need to pay Alex $70 for a private lesson on ${dayOf(8)}.`,
      `You need to pay Alex $80 for Mia’s Private Lesson Pro on ${dayOf(6)}.`,
      `You need to pay Alex $90 for Mia’s private lesson on ${dayOf(5)}.`,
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

describe('a Pay To do says who is paid and on which day, from the booked session in its own time zone', () => {
  const setStart = async (sessionId: string, startsAt: string, timezone: string) => {
    await db.query(`UPDATE sessions SET starts_at = $2::timestamptz, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1`, [sessionId, startsAt])
    await db.query(`UPDATE offerings SET timezone = $2 WHERE id = (SELECT offering_id FROM sessions WHERE id = $1)`, [sessionId, timezone])
  }

  it('uses the offering time zone for the weekday and date, not UTC', async () => {
    const coach = await venmoCoach()
    const la = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(5) })
    const tokyo = await makeSeries(coach, { title: 'Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(6) })
    const maya = await makeUser('Maya Chen')
    const a = await as(maya)('bookings.create', { sessionId: la.sessionIds[0], method: 'venmo' })
    const b = await as(maya)('bookings.create', { sessionId: tokyo.sessionIds[0], method: 'venmo' })
    await setStart(la.sessionIds[0], '2026-12-04T03:30:00Z', 'America/Los_Angeles')
    await setStart(tokyo.sessionIds[0], '2026-12-03T20:30:00Z', 'Asia/Tokyo')
    const texts = Object.fromEntries((await payCards(maya)).map((c) => [c.path.split('?')[0], c.text]))
    expect(texts[`/b/${a.booking.id}`]).toBe('You need to pay Alex $90 for a private lesson on Thu, Dec 3.')
    expect(texts[`/b/${b.booking.id}`]).toBe('You need to pay Alex $60 for Clinic on Fri, Dec 4.')
  })

  it('keeps two payable bookings of the same class on the same weekday distinct by their own dates, and each keeps its amount and target', async () => {
    const coach = await venmoCoach()
    const one = await makeSeries(coach, { title: 'Junior Development', audience: 'juniors', capacity: 4, priceCents: 3500, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(5) })
    const two = await makeSeries(coach, { title: 'Junior Development', audience: 'juniors', capacity: 4, priceCents: 3500, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(12) })
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 10}-03-03`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    const first = await as(dave)('bookings.create', { sessionId: one.sessionIds[0], playerIds: [leo.id], method: 'venmo' })
    const second = await as(dave)('bookings.create', { sessionId: two.sessionIds[0], playerIds: [leo.id], method: 'venmo' })
    const cards = await payCards(dave)
    expect(cards.map((c) => c.text).sort()).toEqual([
      `You need to pay Alex $35 for Leo’s Junior Development on ${dayOf(5)}.`,
      `You need to pay Alex $35 for Leo’s Junior Development on ${dayOf(12)}.`,
    ].sort())
    expect(dayOf(5).split(',')[0]).toBe(dayOf(12).split(',')[0])
    expect(dayOf(5)).not.toBe(dayOf(12))
    expect(cards.map((c) => c.path.split('?')[0]).sort()).toEqual([`/b/${first.bookings[0].id}`, `/b/${second.bookings[0].id}`].sort())
    expect(cards.every((c) => c.actions.length === 1 && c.actions[0].label === 'Pay $35')).toBe(true)
  })

  it('adds the article only to the generic private lesson and keeps the generic group lesson phrasing', async () => {
    const coach = await venmoCoach()
    const priv = await makeSeries(coach, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(5) })
    const group = await makeSeries(coach, { kind: 'group', title: 'Group lesson', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(6) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: priv.sessionIds[0], method: 'venmo' })
    await as(maya)('bookings.create', { sessionId: group.sessionIds[0], method: 'venmo' })
    expect((await payCards(maya)).map((c) => c.text).sort()).toEqual([
      `You need to pay Alex $90 for a private lesson on ${dayOf(5)}.`,
      `You need to pay Alex $60 for group lesson on ${dayOf(6)}.`,
    ].sort())
  })

  it('shows the earliest covered day for a merged event order whose representative row is the later one, and nothing else about the card changes', async () => {
    const coach = await venmoCoach()
    const dave = await makeUser('Dave Kim')
    const junior = async (displayName: string) => (await as(dave)('family.addJunior', { displayName, birthDate: `${new Date().getUTCFullYear() - 10}-03-03`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    const late = await junior('Mia Kim')
    const early = await junior('Leo Kim')
    const startDate = daysFromToday(10)
    const dates = [0, 1, 2, 3, 4, 5].map((n) => addDays(startDate, n))
    const made = await as(coach)('events.create', {
      title: 'Summer Camp', audience: 'juniors', methods: ['venmo'], capacity: 10, ageMin: 8, ageMax: 14,
      schedule: { startDate, endDate: dates[5], startTime: '09:00', endTime: '12:00' }, refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All days', priceCents: 15000 }],
    } as never)
    await as(coach)('events.publish', { eventId: made.event.id })
    const detail = await as(coach)('events.get', { eventId: made.event.id })
    const dayIds = detail.days.map((d) => d.id)
    const optionId = detail.options[0].id
    const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method: 'venmo', requestId: 'req-mixed-days', entries: [{ playerId: late.id, optionId }, { playerId: early.id, optionId }] })
    const [lateReg, earlyReg] = signed.registrations
    const before = (await payCards(dave)).map((c) => ({ id: c.id, path: c.path, actions: c.actions }))
    const billBefore = (await as(dave)('payments.toPay', {}))!.items
    await db.query(`UPDATE event_registrations SET day_ids = $2 WHERE id = $1`, [lateReg.id, [dayIds[3], dayIds[4], dayIds[5]]])
    await db.query(`UPDATE event_registrations SET day_ids = $2 WHERE id = $1`, [earlyReg.id, [dayIds[1], dayIds[2]]])
    const civil = (date: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00Z`))
    const cards = await payCards(dave)
    expect(cards).toHaveLength(1)
    expect(cards[0].id).toBe(`pay:${lateReg.id}`)
    expect(cards[0].text).toMatch(new RegExp(` on ${civil(dates[1])}\\.$`))
    expect(cards[0].text).not.toContain(civil(dates[0]))
    expect(cards[0].text).not.toContain(civil(dates[3]))
    expect(cards.map((c) => ({ id: c.id, path: c.path, actions: c.actions }))).toEqual(before)
    const billAfter = (await as(dave)('payments.toPay', {}))!.items
    expect(billAfter.map((i) => [i.bookingId, i.registrationId, i.amountCents, i.amountText, i.link])).toEqual(billBefore.map((i) => [i.bookingId, i.registrationId, i.amountCents, i.amountText, i.link]))
    expect(cards[0].actions).toHaveLength(1)
    expect(cards[0].actions[0].label).toBe(`Pay ${billAfter[0].amountText}`)
  })

  it('renders literal template tokens in a coach name or title exactly as written, in one pass', async () => {
    const coach = await makeProvider('{amount} Rivera')
    await connectPayouts(coach)
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const a = await makeSeries(coach, { title: '{date} Clinic', capacity: 4, priceCents: 6000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(6) })
    const b = await makeSeries(coach, { title: '{what} & $& Clinic', capacity: 4, priceCents: 7000, methods: ['venmo'], repeatWeekdays: null, startDate: daysFromToday(7) })
    const maya = await makeUser('Maya Chen')
    await as(maya)('bookings.create', { sessionId: a.sessionIds[0], method: 'venmo' })
    await as(maya)('bookings.create', { sessionId: b.sessionIds[0], method: 'venmo' })
    expect((await payCards(maya)).map((c) => c.text).sort()).toEqual([
      `You need to pay {amount} $60 for {date} Clinic on ${dayOf(6)}.`,
      `You need to pay {amount} $70 for {what} & $& Clinic on ${dayOf(7)}.`,
    ].sort())
  })

  it('omits the coach fragment cleanly when the item carries no coach name (a held card spot) and keeps the verified date', async () => {
    const coach = await makeProvider('Alex Rivera')
    await connectPayouts(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Cardio', capacity: 4, priceCents: 2500, methods: ['card'], cardTiming: 'at_booking', repeatWeekdays: null, startDate: daysFromToday(6) })
    const maya = await makeUser('Maya Chen')
    const booked = await as(maya)('bookings.create', { sessionId, method: 'card' })
    expect(booked.booking.status).toBe('held')
    const cards = await payCards(maya)
    expect(cards).toHaveLength(1)
    expect(cards[0].text).toMatch(new RegExp(`^You need to pay \\$\\d+\\.\\d\\d for Cardio on ${dayOf(6).replace(/\./g, '\\.')}\\.$`))
    expect(cards[0].text).not.toContain('Alex')
    expect(cards[0].person).toBeNull()
  })
})
