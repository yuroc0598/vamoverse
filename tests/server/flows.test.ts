import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { DEV_PHONE_CODE } from '@/server/modules/users/auth'
import { sessionForToken } from '@/server/auth/sessions'
import type { ProviderActor } from '@/server/commands/define'
import { addDays, todayIn, weekdayOf } from '@/lib/time'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeSeries, makeUser, payCheckout, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const anon = as(null)
const day = (n: number) => addDays(todayIn('America/Los_Angeles'), n)
let phoneSeq = 0

async function signUp(name: string, setup: Record<string, unknown>): Promise<Actor> {
  phoneSeq += 1
  const phone = `+1415777${String(phoneSeq).padStart(4, '0')}`
  const started = await anon('auth.start', { phone })
  const done = await anon('auth.verifyCode', { phone: started.phone, code: DEV_PHONE_CODE })
  const userId = (await sessionForToken(db, done.session!.token))!.userId
  let actor = (await loadActor(db, userId))!
  await as(actor)('account.setPassword', { password: 'longenough' })
  actor = (await loadActor(db, userId))!
  await as(actor)('onboarding.complete', { displayName: name, adult: true, playsTennis: false, ...setup } as never)
  return (await loadActor(db, userId))!
}

async function freshCoach(name: string, opts: { card?: boolean; venmo?: boolean; juniors?: boolean } = {}): Promise<ProviderActor> {
  const coach = await makeProvider(name)
  if (opts.card) await connectPayouts(coach)
  if (opts.venmo) await as(coach)('payHow.update', { venmoHandle: name.split(' ')[0].toLowerCase() + '-tennis' })
  if (opts.juniors) await verifySafety(coach)
  return coach
}

async function slugOf(coach: ProviderActor): Promise<string> {
  return (await as(coach)('provider.settings', {})).slug
}

describe('F1–F12 walked through the server', () => {
  it('F1: Emma gets Alex’s link, books her first private lesson and pays by card', async () => {
    const alex = await freshCoach('Alex Rivera', { card: true })
    const { sessionIds: [sessionId] } = await makeSeries(alex, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['card'], cardTiming: 'at_booking', repeatWeekdays: null })
    const page = await anon('find.page', { slug: await slugOf(alex) })
    expect(page.openTimes.flatMap((d) => d.slots).map((s) => s.sessionId)).toContain(sessionId)
    const emma = await signUp('Emma Stone', { playsTennis: true, level: { tier: 'intermediate' } })
    const booked = await as(emma)('bookings.create', { sessionId, method: 'card' })
    expect(booked.checkoutUrl).toBeTruthy()
    await payCheckout(booked.checkoutUrl)
    expect((await as(emma)('bookings.get', { bookingId: booked.booking.id })).booking).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' })
    const [thread] = await as(emma)('messages.threads', {})
    expect(thread).toMatchObject({ kind: 'direct', title: 'Alex Rivera' })
    expect((await as(emma)('messages.read', { threadId: thread.id })).messages.map((m) => m.body)).toEqual([expect.stringMatching(/^Emma booked a private lesson with Alex for /)])
    const calendar = await as(emma)('calendar.list', { from: day(0), to: day(7) })
    expect(JSON.stringify(calendar)).toContain(sessionId)
  })

  it('F2: Dave signs up from a camp link, adds Mia and Leo, registers both, pays by Venmo, and Alex confirms', async () => {
    const alex = await freshCoach('Alex Rivera', { venmo: true, juniors: true })
    const detail = await as(alex)('events.create', {
      title: 'Winter Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 10,
      schedule: { startDate: day(14), endDate: day(16), startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All days', priceCents: 24000 }], waiverBody: null,
    } as never)
    await as(alex)('events.publish', { eventId: detail.event.id })
    expect((await anon('events.view', { eventId: detail.event.id })).event.title).toBe('Winter Junior Camp')
    const dave = await signUp('Dave Kim', {
      booksForKids: true,
      kids: [
        { displayName: 'Mia Kim', birthDate: '2014-05-05', guardianConsent: true, level: { tier: 'green_ball' } },
        { displayName: 'Leo Kim', birthDate: '2016-05-05', guardianConsent: true, level: { tier: 'orange_ball' } },
      ],
    })
    const kids = await as(dave)('family.list', {})
    const optionId = (await as(alex)('events.get', { eventId: detail.event.id })).options[0].id
    const entries = kids.filter((k) => k.guardianUserId).map((k) => ({ playerId: k.id, optionId }))
    const signed = await as(dave)('events.register', { eventId: detail.event.id, photoConsent: true, method: 'venmo', requestId: 'flow-f2-camp', entries } as never)
    const orderId = (signed as { order: { id: string } }).order.id
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    const todo = await as(alex)('todo.list', {})
    expect(todo.cards.some((c) => c.kind === 'claim' && c.badge)).toBe(true)
    await as(alex)('orders.markPaid', { orderId, method: 'venmo' })
    const regs = await db.query<{ status: string; payment_status: string }>(`SELECT status, payment_status FROM event_registrations WHERE event_id = $1`, [detail.event.id])
    expect(regs).toEqual([{ status: 'confirmed', payment_status: 'paid_external' }, { status: 'confirmed', payment_status: 'paid_external' }])
  })

  it('F3: a new coach signs up, sets prices, rules and how they get paid, adds a lesson, shares the link, and gets a first booking', async () => {
    const bea = await signUp('Bea Lopez', { offersCoaching: true })
    expect(bea.providerId).toBeTruthy()
    const coach = bea as ProviderActor
    await as(coach)('provider.update', { ratePrivateCents: 8000, cancelWindowHours: 24, lateCancelFeePct: 50 })
    await as(coach)('payHow.update', { venmoHandle: 'bea-tennis' })
    expect(await as(coach)('coach.setup', {})).not.toBeNull()
    const { sessionId } = await as(coach)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 8000, methods: ['venmo'], startDate: day(3), startTime: '10:00', durationMinutes: 60, holidays: 'keep',
    } as never)
    const slug = await slugOf(coach)
    expect((await anon('find.page', { slug })).openTimes.flatMap((d) => d.slots).map((s) => s.sessionId)).toContain(sessionId)
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId: sessionId!, method: 'venmo' })
    expect(await as(coach)('coach.setup', {})).toBeNull()
  })

  it('F4: Alex’s Tuesday: confirms a Venmo from To do, cancels a rained-out day, messages the group, and marks who came', async () => {
    const alex = await freshCoach('Alex Rivera', { venmo: true })
    const { sessionIds: [paidId] } = await makeSeries(alex, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startTime: '08:00' })
    const dave = await makeUser('Dave')
    const venmo = await as(dave)('bookings.create', { sessionId: paidId, method: 'venmo' })
    await as(dave)('bookings.markSent', { bookingId: venmo.booking.id, method: 'venmo' })
    expect((await as(alex)('todo.list', {})).cards.some((c) => c.kind === 'claim')).toBe(true)
    await as(alex)('bookings.markPaid', { bookingId: venmo.booking.id, method: 'venmo' })
    expect((await as(alex)('todo.list', {})).cards.some((c) => c.kind === 'claim')).toBe(false)
    const { offering, sessionIds: [rainId] } = await makeSeries(alex, { title: 'Adult Group', capacity: 6, repeatWeekdays: null, startDate: day(1), startTime: '18:00' })
    const [maya, sam] = [await makeUser('Maya'), await makeUser('Sam')]
    await as(maya)('bookings.create', { sessionId: rainId })
    await as(sam)('bookings.create', { sessionId: rainId })
    await as(alex)('day.cancel', { date: day(1), reason: 'Rain' })
    expect((await db.query<{ status: string }>(`SELECT status FROM sessions WHERE id = $1`, [rainId]))[0].status).toBe('cancelled')
    const { threadId } = await as(alex)('messages.start', { offeringId: offering.id })
    await as(alex)('messages.send', { threadId, body: 'Rained out. See you Thursday!' })
    expect((await as(maya)('messages.read', { threadId })).messages.map((m) => m.body)).toContain('Rained out. See you Thursday!')
    const { sessionIds: [doneId] } = await makeSeries(alex, { title: 'Morning Group', capacity: 6, repeatWeekdays: null, startTime: '07:00' })
    await as(maya)('bookings.create', { sessionId: doneId })
    await startSession(doneId, 2)
    await as(alex)('attendance.everyoneCame', { sessionId: doneId })
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE session_id = $1`, [doneId]))[0].status).toBe('attended')
  })

  it('F5: Emma picks another time for Thursday, or cancels late and sees the fee first', async () => {
    const alex = await freshCoach('Alex Rivera', { venmo: true })
    await as(alex)('provider.update', { cancelWindowHours: 24, lateCancelFeePct: 50 })
    const { sessionIds: [thursday] } = await makeSeries(alex, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startDate: day(4) })
    const { sessionIds: [other] } = await makeSeries(alex, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startDate: day(5) })
    // Change 11: same class identity — both dates belong to one offering.
    await db.query(`UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = $2`, [thursday, other])
    const emma = await makeUser('Emma')
    const booked = await as(emma)('bookings.create', { sessionId: thursday, method: 'venmo' })
    const targets = await as(emma)('bookings.moveTargets', { bookingId: booked.booking.id })
    expect(JSON.stringify(targets)).toContain(other)
    const moved = await as(emma)('bookings.move', { bookingId: booked.booking.id, sessionId: other })
    expect(JSON.stringify(moved)).toBeTruthy()
    expect((await db.query<{ session_id: string }>(`SELECT session_id FROM bookings WHERE booked_by_user_id = $1 AND status = 'confirmed'`, [emma.userId]))[0].session_id).toBe(other)
    const { sessionIds: [soon] } = await makeSeries(alex, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startDate: day(2), startTime: '05:30' })
    await startSession(soon, -3)
    const late = await as(emma)('bookings.create', { sessionId: soon, method: 'venmo' })
    const before = await as(emma)('bookings.get', { bookingId: late.booking.id })
    expect(JSON.stringify(before)).toMatch(/\$45/)
    await as(emma)('bookings.cancel', { bookingId: late.booking.id })
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [late.booking.id]))[0].status).toBe('late_cancelled')
  })

  it('F6: Emma asks for Sat 9 in chat, Alex taps Book, and Emma accepts the invite from To do', async () => {
    const alex = await freshCoach('Alex Rivera', { venmo: true })
    const emma = await makeUser('Emma')
    await as(emma)('clients.join', { code: await inviteCode(alex) })
    const { threadId } = await as(emma)('messages.start', { providerId: alex.providerId })
    await as(emma)('messages.send', { threadId, body: 'can we do Sat 9?' })
    const draft = await as(alex)('messages.bookDraft', { threadId })
    expect(draft).toMatchObject({ players: [{ playerId: emma.playerId }], startTime: '09:00' })
    const created = await as(alex)('offerings.create', {
      kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], startDate: draft.date, startTime: draft.startTime,
      durationMinutes: 60, holidays: 'keep', forPlayerId: draft.players[0].playerId,
    } as never)
    const card = (await as(emma)('todo.list', {})).cards.find((c) => c.kind === 'invite')
    expect(card).toBeDefined()
    const bookingId = (created as { booking: { id: string } }).booking.id
    expect(await as(emma)('bookings.acceptInvite', { bookingId, method: 'venmo' })).toMatchObject({ confirmed: 1 })
    // The coach invite + Emma's acceptance each post a visible update line (plus the join line).
    const sysbodies = (await as(emma)('messages.read', { threadId })).messages.filter((m) => m.kind === 'system').map((m) => m.body)
    expect(sysbodies).toHaveLength(3)
    expect(sysbodies[0]).toContain('joined through')
    expect(sysbodies[1]).toMatch(/^Alex invited you to a private lesson \w{3} at /)
    expect(sysbodies[2]).toMatch(/^You booked a private lesson with Alex for /)
  })

  it('F7: a stranger finds Alex in Players, asks to connect with a note, Alex accepts and replies with a link, and the stranger books', async () => {
    const alex = await freshCoach('Alex Rivera')
    const { sessionIds: [sessionId] } = await makeSeries(alex, { title: 'Adult Group', capacity: 6, repeatWeekdays: null })
    const stranger = await signUp('Jo Park', { playsTennis: true, level: { tier: 'intermediate' } })
    await expect(as(stranger)('messages.start', { providerId: alex.providerId })).rejects.toMatchObject({ details: { reason: 'not_connected' } })
    const [found] = (await as(stranger)('players.search', { query: 'Alex' })).results
    expect(found).toMatchObject({ name: 'Alex Rivera', role: 'coach', connection: null })
    await as(stranger)('connections.request', { userId: found.userId, note: 'Do you have adult groups?' })
    const { incoming: [request] } = await as(alex)('connections.requests', {})
    expect(request).toMatchObject({ person: { name: 'Jo Park' }, note: 'Do you have adult groups?' })
    const { threadId } = await as(alex)('connections.accept', { requestId: request.requestId })
    expect((await as(alex)('messages.read', { threadId })).messages.map((m) => m.body)).toEqual(['Jo and Alex are connected'])
    await as(alex)('messages.send', { threadId, body: `Yes! Book here: http://localhost:3000/s/${sessionId}` })
    expect((await as(stranger)('messages.start', { providerId: alex.providerId })).threadId).toBe(threadId)
    await as(stranger)('bookings.create', { sessionId })
    expect((await as(alex)('todo.list', {})).cards.some((c) => (c.kind as string) === 'question')).toBe(false)
  })

  it('F8: Alex takes a lesson from Bea and books Mia’s, and sees teaching, his own and Mia’s on one calendar, with You pay and You get paid', async () => {
    const alex = await freshCoach('Alex Rivera', { venmo: true })
    const bea = await freshCoach('Bea Lopez', { venmo: true, juniors: true })
    const { sessionIds: [teach] } = await makeSeries(alex, { kind: 'private', title: 'Alex teaching', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startTime: '08:00' })
    await as(await makeUser('Maya'))('bookings.create', { sessionId: teach, method: 'venmo' })
    const { sessionIds: [own] } = await makeSeries(bea, { kind: 'private', title: 'Bea private', capacity: 1, priceCents: 8000, methods: ['venmo'], repeatWeekdays: null, startTime: '10:00' })
    const { sessionIds: [kids] } = await makeSeries(bea, { title: 'Bea juniors', audience: 'juniors', capacity: 6, priceCents: 3000, methods: ['venmo'], repeatWeekdays: null, startTime: '15:00' })
    await as(alex)('account.setLevel', { playsTennis: true, level: { tier: 'advanced' } })
    await as(alex)('bookings.create', { sessionId: own, method: 'venmo' })
    const mia = await as(alex)('family.addJunior', { displayName: 'Mia Rivera', birthDate: '2015-01-01', guardianConsent: true, level: { tier: 'green_ball' } } as never)
    await as(alex)('bookings.create', { sessionId: kids, playerIds: [mia.id], method: 'venmo' })
    const calendar = JSON.stringify(await as(alex)('calendar.list', { from: day(0), to: day(7) }))
    for (const id of [teach, own, kids]) expect(calendar).toContain(id)
    const toPay = await as(alex)('payments.toPay', {})
    expect(toPay!.items.map((i) => i.amountCents).sort()).toEqual([3000, 8000])
    expect(JSON.stringify(await as(alex)('money.summary', {}))).toMatch(/\$90/)
  })

  it('F9: Sam the hitter gets a hitting booking and takes his own lesson from Alex', async () => {
    const alex = await freshCoach('Alex Rivera', { venmo: true })
    const sam = await makeProvider('Sam Okafor', { coaching: false, hitting: true })
    await as(sam)('payHow.update', { venmoHandle: 'sam-hits' })
    const { sessionIds: [hit] } = await makeSeries(sam, { kind: 'hitting', title: 'Hitting', capacity: 1, priceCents: 5000, methods: ['venmo'], repeatWeekdays: null, startTime: '09:00' })
    const { sessionIds: [lesson] } = await makeSeries(alex, { kind: 'private', title: 'Private lesson', capacity: 1, priceCents: 9000, methods: ['venmo'], repeatWeekdays: null, startTime: '11:00' })
    const found = await as(await makeUser('Maya'))('find.search', { what: ['hitting'] })
    expect(found.people.map((p) => [p.name, p.roleLabel])).toEqual([['Sam Okafor', 'Paid hitting']])
    await as(await makeUser('Maya2'))('bookings.create', { sessionId: hit, method: 'venmo' })
    await as(sam)('account.setLevel', { playsTennis: true, level: { tier: 'advanced' } })
    await as(sam)('bookings.create', { sessionId: lesson, method: 'venmo' })
    const calendar = JSON.stringify(await as(sam)('calendar.list', { from: day(0), to: day(7) }))
    expect(calendar).toContain(hit)
    expect(calendar).toContain(lesson)
    const me = await as(sam)('account.me', {})
    expect(me!.tabs.map((t) => t.key)).toEqual(['calendar', 'chat', 'find', 'me'])
  })

  it('F10: Alex invites last summer’s camp kids to Winter Camp from the past camp’s group', async () => {
    const alex = await freshCoach('Alex Rivera', { juniors: true })
    const camp = async (title: string, start: number) => {
      const detail = await as(alex)('events.create', {
        title, audience: 'juniors', methods: [], capacity: 10,
        schedule: { startDate: day(start), endDate: day(start + 2), startTime: '09:00', endTime: '12:00' },
        refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All days', priceCents: 0 }], waiverBody: null,
      } as never)
      await as(alex)('events.publish', { eventId: detail.event.id })
      return { eventId: detail.event.id as string, optionId: (await as(alex)('events.get', { eventId: detail.event.id })).options[0].id as string }
    }
    const summer = await camp('Summer Camp', 10)
    const families = [await makeUser('Dave'), await makeUser('Ana')]
    for (const [i, parent] of families.entries()) {
      const kid = await as(parent)('family.addJunior', { displayName: `Kid ${i}`, birthDate: '2015-01-01', guardianConsent: true, level: { tier: 'green_ball' } } as never)
      await as(parent)('events.register', { eventId: summer.eventId, optionId: summer.optionId, playerId: kid.id, photoConsent: true, waiver: null })
    }
    await db.query(`UPDATE event_days SET starts_at = starts_at - interval '120 days', ends_at = ends_at - interval '120 days', date = date - 120 WHERE event_id = $1`, [summer.eventId])
    const winter = await camp('Winter Camp', 20)
    const group = (await as(alex)('messages.threads', {})).find((t) => t.title === 'Summer Camp')!
    expect(group.past).toBe(true)
    const members = await as(alex)('messages.members', { threadId: group.id })
    const playerIds = members.members.flatMap((m) => m.players ?? []).map((p) => p.playerId)
    expect(playerIds).toHaveLength(2)
    expect(await as(alex)('invites.send', { playerIds, eventId: winter.eventId })).toEqual({ sent: 2, skipped: [] })
    for (const parent of families) {
      expect(await db.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'invite.event'`, [parent.userId])).toHaveLength(1)
    }
  })

  it('F11: Alex moves Tue/Thu to Wed/Fri; everyone is told and asked, one says OK and one drops out free', async () => {
    const alex = await freshCoach('Alex Rivera', { venmo: true })
    const earliest = day(2)
    const firstTuesday = addDays(earliest, (2 - weekdayOf(earliest) + 7) % 7)
    const { offering } = await makeSeries(alex, { title: 'Tue/Thu Group', capacity: 6, priceCents: 3000, methods: ['venmo'], repeatWeekdays: [2, 4], startDate: firstTuesday, endDate: addDays(firstTuesday, 28) })
    const sessions = await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at`, [offering.id])
    const [maya, sam] = [await makeUser('Maya'), await makeUser('Sam')]
    const mayaBooking = await as(maya)('bookings.create', { sessionId: sessions[0].id, method: 'venmo' })
    const samBooking = await as(sam)('bookings.create', { sessionId: sessions[0].id, method: 'venmo' })
    const move = { offeringId: offering.id, repeatWeekdays: [3, 5], startDate: addDays(firstTuesday, 1) }
    const preview = await as(alex)('offerings.movePreview', move)
    expect(JSON.stringify(preview)).toMatch(/Maya|Sam/)
    await as(alex)('offerings.move', move)
    expect((await as(maya)('todo.list', {})).cards.some((c) => c.kind === 'move_ok')).toBe(true)
    await as(maya)('bookings.moveAnswer', { bookingId: mayaBooking.booking.id, answer: 'ok' })
    expect((await as(maya)('todo.list', {})).cards.some((c) => c.kind === 'move_ok')).toBe(false)
    await as(sam)('bookings.cancel', { bookingId: samBooking.booking.id })
    expect((await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [samBooking.booking.id]))[0].status).toBe('cancelled')
  })

  it('F12: every notification in a busy week opens a specific item, not a general page', async () => {
    const alex = await freshCoach('Alex Rivera', { venmo: true, juniors: true })
    const { offering, sessionIds: [sessionId] } = await makeSeries(alex, { title: 'Adult Group', capacity: 6, priceCents: 3000, methods: ['venmo'], repeatWeekdays: null })
    const maya = await makeUser('Maya')
    const booked = await as(maya)('bookings.create', { sessionId, method: 'venmo' })
    await as(maya)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    const { threadId } = await as(alex)('messages.start', { offeringId: offering.id })
    await as(alex)('messages.send', { threadId, body: 'Bring water' })
    await as(alex)('offerings.create', { kind: 'private', title: 'Private', capacity: 1, priceCents: 9000, methods: ['venmo'], startDate: day(5), startTime: '07:00', durationMinutes: 60, holidays: 'keep', forPlayerId: maya.playerId } as never)
    await as(alex)('sessions.cancel', { sessionId, reason: 'Courts closed' })
    const links = await db.query<{ kind: string; link: string | null }>(`SELECT kind, link FROM notifications WHERE user_id IN ($1, $2)`, [maya.userId, alex.userId])
    expect(links.length).toBeGreaterThan(3)
    for (const n of links) expect([n.kind, n.link]).toEqual([n.kind, expect.stringMatching(/^\/(b|messages|r|e|s|sessions|events)\/[a-z]{3}_[0-9a-f]+/)])
  })
})
