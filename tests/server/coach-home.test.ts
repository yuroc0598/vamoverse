import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday, todayIn } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { makeProvider, makeSeries, makeUser, openPayWindow, startSession, verifySafety, inviteCode } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

describe('the coach’s To do list', () => {
const D3 = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${daysFromToday(3)}T00:00:00Z`))
  it('lists claims to check, players waiting, who hasn’t paid, and money to send back; empty means null', async () => {
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    expect(await as(coach)('coach.todo', {})).toBeNull()
    const { sessionIds: [match] } = await makeSeries(coach, { title: 'Saturday Match Play', capacity: 1, methods: ['venmo', 'cash'], priceCents: 3000, startDate: daysFromToday(3) })
    const sarah = await makeUser('Sarah Patel')
    const sam = await makeUser('Sam Okafor')
    const { booking } = await as(sarah)('bookings.create', { sessionId: match, method: 'venmo' })
    await as(sam)('bookings.create', { sessionId: match, method: 'cash' })
    await openPayWindow(match)
    await as(sarah)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    const { sessionIds: [past] } = await makeSeries(coach, { title: 'Junior Development', capacity: 4, methods: ['cash'], priceCents: 3500, startDate: daysFromToday(4) })
    const leo = await makeUser('Leo Kim')
    await as(leo)('bookings.create', { sessionId: past, method: 'cash' })
    await startSession(past)
    const { sessionIds: [clinic] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, methods: ['venmo'], priceCents: 3000, startDate: daysFromToday(6) })
    const maya = await makeUser('Maya Chen')
    const paid = await as(maya)('bookings.create', { sessionId: clinic, method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: paid.booking.id })
    await as(maya)('bookings.cancel', { bookingId: paid.booking.id })
    const todo = (await as(coach)('coach.todo', {}))!
    expect(todo.title).toBe(`To do · ${todo.rows.length}`)
    const texts = todo.rows.map((r) => [r.kind, r.text, r.actionLabel])
    expect(texts).toContainEqual(['claim', 'Sarah Patel says they sent $30 by Venmo for Saturday Match Play', 'Check'])
    expect(texts).toContainEqual(['waiting', 'Sam Okafor is waiting for Saturday Match Play', 'Admit'])
    expect(texts.find((t) => t[0] === 'not_paid')?.[1]).toMatch(/^Leo Kim hasn’t paid for [A-Z][a-z]{2}, [A-Z][a-z]{2} [0-9]{1,2} · \$35$/)
    expect(texts).toContainEqual(['send_back', 'Send Maya $30 back by Venmo', null])
    expect(todo.rows.find((r) => r.kind === 'waiting')!.href).toBe(`/sessions/${match}`)
    const calendar = await as(coach)('todo.list', {})
    expect(calendar.cards.some((c) => c.kind === 'send_back' || c.id.startsWith('sendback:'))).toBe(false)
    expect(calendar.badge).toBe(calendar.cards.length)
    expect(calendar.cards.find((c) => c.kind === 'claim')).toMatchObject({ text: `Sarah Patel says they paid $30 by Venmo for Saturday Match Play on ${D3}.`, person: { name: 'Sarah', photoUrl: null } })
    expect(calendar.cards.find((c) => c.kind === 'waiting')).toMatchObject({ person: { name: 'Sam', photoUrl: null } })
    expect(calendar.cards.find((c) => c.kind === 'attendance')).toMatchObject({ text: 'Attendance for Junior Development isn\'t marked yet.', person: null })
  })
})

describe('a parent’s Home lists camp and tournament sign-ups', () => {
  it('events.mine returns the kid’s sign-up with its group line and status', async () => {
    const coach = await makeProvider()
    const created = await as(coach)('events.create', {
      title: 'Fremont Open', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: daysFromToday(10), endDate: daysFromToday(11), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 20000 }],
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const view = await as(coach)('events.get', { eventId: created.event.id })
    const ken = await makeUser('Ken Ito')
    await as(ken)('events.register', { eventId: created.event.id, optionId: view.options[0].id, playerId: ken.playerId!, photoConsent: true, method: 'cash' })
    const mine = await as(ken)('events.mine', {})
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({ event: { title: 'Fremont Open' } })
    expect(mine[0].statusText).toBe('Signed up')
  })
})

describe('a parent’s Home groups a series of invites', () => {
  it('shows one row for the invited weekly lessons, opening the first invite', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    const start = daysFromToday(3)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: start, startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [new Date(`${start}T12:00:00Z`).getUTCDay()], holidays: 'keep', endDate: daysFromToday(30), playerId: leo.id,
    } as never)
    const invited = await db.query(`SELECT 1 FROM bookings WHERE offering_id = $1 AND status = 'invited'`, [created.offering.id])
    const mine = await as(dave)('bookings.mine', {})
    expect(mine).toHaveLength(1)
    expect(mine[0].id).toBe(created.booking!.id)
    expect(mine[0].inviteGroup).toMatchObject({ count: invited.length, actionLabel: 'Confirm' })
    expect(mine[0].inviteGroup!.text).toMatch(new RegExp(`^Leo’s private lessons · [A-Z][a-z]+days, .+ · ${invited.length} lessons$`))
  })
})

describe('family-side fixes from the website round', () => {
  it('Add to calendar on a confirmed series exports every booked lesson; past lessons have no calendar link', async () => {
    const { seriesCalendar } = await import('@/server/modules/bookings/calendar')
    const { sessionsInvite } = await import('@/server/modules/notifications/ics')
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    const start = daysFromToday(3)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: start, startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [new Date(`${start}T12:00:00Z`).getUTCDay()], holidays: 'keep', endDate: daysFromToday(30), playerId: leo.id,
    } as never)
    const n = (await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'cash' })).confirmed
    const detail = await as(dave)('bookings.get', { bookingId: created.booking!.id })
    expect(detail.calendarUrl).toBe(`/api/bookings/${created.booking!.id}/calendar`)
    const items = await seriesCalendar(detail.booking)
    expect(items).toHaveLength(n)
    expect(sessionsInvite(items).match(/BEGIN:VEVENT/g)).toHaveLength(n)
    await startSession(detail.session.id, 3)
    await db.query(`UPDATE sessions SET ends_at = now() - interval '1 hour' WHERE id = $1`, [detail.session.id])
    expect((await as(dave)('bookings.get', { bookingId: created.booking!.id })).calendarUrl).toBeNull()
  })

  it('Mark paid on a Venmo claim tells the family the coach got it', async () => {
    const coach = await makeProvider('Alex Rivera')
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Saturday Match Play', capacity: 4, methods: ['venmo'], priceCents: 3000, startDate: daysFromToday(3) })
    const sarah = await makeUser('Sarah Patel')
    const { booking } = await as(sarah)('bookings.create', { sessionId, method: 'venmo' })
    await openPayWindow(sessionId)
    await as(sarah)('bookings.markSent', { bookingId: booking.id, method: 'venmo' })
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'venmo' })
    const [n] = await db.query<{ title: string; body: string }>(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'payment.received'`, [sarah.userId])
    expect(n).toEqual({ title: 'Payment received: Saturday Match Play', body: 'Alex got your $30 by Venmo for Saturday Match Play.' })
  })

  it('a family cancelling a camp sign-up gets a notice, and so does the coach', async () => {
    const coach = await makeProvider('Alex Rivera')
    const created = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 20000 }],
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const view = await as(coach)('events.get', { eventId: created.event.id })
    const ken = await makeUser('Ken Ito')
    const signed = await as(ken)('events.register', { eventId: created.event.id, optionId: view.options[0].id, playerId: ken.playerId!, photoConsent: true, method: 'cash' })
    await as(ken)('events.cancelRegistration', { registrationId: signed.registration.id })
    const [family] = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'event.signup_cancelled'`, [ken.userId])
    expect(family.title).toBe('You cancelled your Junior Camp sign-up.')
    const [toCoach] = await db.query<{ title: string }>(`SELECT title FROM notifications WHERE user_id = $1 AND kind = 'event.signup_cancelled'`, [coach.userId])
    expect(toCoach.title).toBe('Ken Ito cancelled their Junior Camp sign-up')
  })
})

describe('small wording from the website round', () => {
  it('Money carries the fee label as server text', async () => {
    const coach = await makeProvider('Alex Rivera')
    expect((await as(coach)('money.summary', {})).feeLabel).toBe('Vamoverse fee (2% of card payments)')
    expect((await as(coach)('money.month', { month: todayIn('America/Los_Angeles').slice(0, 7) })).feeLabel).toBe('Vamoverse fee (2% of card payments)')
  })

  it('the booked series line names a cancelled date inside the range', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    const start = daysFromToday(3)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: start, startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [new Date(`${start}T12:00:00Z`).getUTCDay()], holidays: 'keep', endDate: daysFromToday(30), playerId: leo.id,
    } as never)
    await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'cash' })
    const [, second] = await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at`, [created.offering.id])
    await as(dave)('bookings.cancel', { bookingId: second.id })
    const summary = (await as(dave)('bookings.get', { bookingId: created.booking!.id })).summaryText!
    expect(summary).toMatch(/lessons booked · [A-Z][a-z]+days, .+ \([A-Z][a-z]{2} [0-9]{1,2} cancelled\) · \$90 each\./)
  })
})

describe('iPhone round 7', () => {
  it('the student page shows a cancelled upcoming lesson and who cancelled it', async () => {
    const coach = await makeProvider('Alex Rivera')
    await verifySafety(coach)
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', { displayName: 'Leo Kim', birthDate: `${new Date().getUTCFullYear() - 12}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!
    await as(dave)('clients.join', { code: await inviteCode(coach), playerId: leo.id })
    const start = daysFromToday(3)
    const created = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['cash'], startDate: start, startTime: '17:00', durationMinutes: 60,
      repeatWeekdays: [new Date(`${start}T12:00:00Z`).getUTCDay()], endDate: daysFromToday(30), playerId: leo.id, holidays: 'keep',
    } as never)
    await as(dave)('bookings.acceptInvite', { bookingId: created.booking!.id, allInSeries: true, method: 'cash' })
    const [, second] = await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at`, [created.offering.id])
    await as(dave)('bookings.cancel', { bookingId: second.id })
    const page = await as(coach)('clients.get', { playerId: leo.id })
    const row = page.comingUp!.rows.find((r) => r.bookingId === second.id)!
    expect(row).toMatchObject({ statusLabel: 'Cancelled by Dave', paymentText: null, amountCents: 0, markPaidConfirm: null })
    expect(page.comingUp!.rows.indexOf(row)).toBe(1)
  })

  it('a camp header leaves out zero counts and says “not paid yet”', async () => {
    const coach = await makeProvider('Alex Rivera')
    const created = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'adults', methods: ['cash'], capacity: 10,
      schedule: { startDate: daysFromToday(20), endDate: daysFromToday(22), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'Whole camp', priceCents: 21500 }],
    } as never)
    await as(coach)('events.publish', { eventId: created.event.id })
    const view = await as(coach)('events.get', { eventId: created.event.id })
    const ken = await makeUser('Ken Ito')
    await as(ken)('events.register', { eventId: created.event.id, optionId: view.options[0].id, playerId: ken.playerId!, photoConsent: true, method: 'cash' })
    expect((await as(coach)('events.get', { eventId: created.event.id })).counts.text).toBe('1 signed up · $215 not paid yet')
  })

  it('Mark not paid on an upcoming lesson doesn’t promise reminders', async () => {
    const coach = await makeProvider('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(coach, { title: 'Clinic', capacity: 4, methods: ['cash'], priceCents: 3000, startDate: daysFromToday(6) })
    const maya = await makeUser('Maya Chen')
    const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
    await as(coach)('bookings.markPaid', { bookingId: booking.id, method: 'cash' })
    const [entry] = await as(coach)('sessions.roster', { sessionId })
    expect(entry.paidFix!.notPaidConfirm).toMatch(/^Mark Maya Chen’s Clinic on .+ as not paid\? Maya Chen isn’t told now\.$/)
  })
})
