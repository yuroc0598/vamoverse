import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/server/db'
import { todoCards } from '@/server/modules/calendar/todo-list'
import { resetDb } from '../helpers/db'
import { connectPayouts, inviteCode, makeProvider, makeSeries, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

// Four-role server e2e: coach Alex, adult family Maya, guardian Dave + kid Noah.
// Every flow runs on the fixture business clock; after each step both viewers'
// update lines, thread-events, buttons, strip counts, and idempotent re-posts
// are asserted. Server-side twin of the Coach+Player device proof.
const DEC1 = '2026-12-01T00:25:00Z'
const DEC3_NOON_PT = '2026-12-03T20:00:00Z'

function clock(now: string) {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('PUSH_MODE', 'off')
  vi.stubEnv('LOG_SINK', 'off')
  vi.stubEnv('VAMO_FIXTURE_EGRESS', 'allowlisted-policy')
  vi.stubEnv('VAMO_FIXTURE_DISPOSABLE_DB', new URL(process.env.DATABASE_URL!).host)
  vi.stubEnv('VAMO_FIXTURE_OPT_IN', 'self-play')
  vi.stubEnv('VAMO_FIXTURE_BUSINESS_NOW', now)
}

beforeEach(resetDb)
afterEach(() => { vi.unstubAllEnvs() })

type Viewer = Parameters<typeof as>[0]

async function world() {
  clock(DEC1)
  const coach = await makeProvider('Alex Rivera', { coaching: true })
  await verifySafety(coach)
  await connectPayouts(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  await db.query(`UPDATE providers SET cancel_window_hours = 24 WHERE id = $1`, [coach.providerId])
  const maya = await makeUser('Maya Chen')
  const dave = await makeUser('Dave Kim')
  const kid = (await as(dave)('family.addJunior', {
    displayName: 'Noah Kim', birthDate: '2016-03-01', guardianConsent: true, level: { tier: 'green_ball' as const },
  })).id as string
  await as(dave)('clients.join', { code: await inviteCode(coach), playerId: kid })
  return { coach, maya, dave, kid }
}

async function pinnedSession(coach: Awaited<ReturnType<typeof makeProvider>>, title: string, start: string, end: string, methods = ['cash', 'venmo']) {
  const r = await makeSeries(coach, { title, kind: 'private', capacity: 1, audience: 'all', methods, priceCents: 9000, startTime: '09:00' })
  const id = (r.sessionIds as string[])[0]
  await db.query(`UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1`, [id, start, end])
  return id
}

const threadOf = async (coachId: string, familyUserId: string) =>
  (await db.query<{ id: string }>(`SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'`, [coachId, familyUserId]))[0].id

const updateKinds = (threadId: string) => db.query<{ kind: string }>(
  `SELECT DISTINCT update_kind AS kind FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY kind`, [threadId]).then((r) => r.map((x) => x.kind))

const countUpdates = (threadId: string, kind: string) => db.query<{ n: number }>(
  `SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1 AND kind = 'update' AND update_kind = $2`, [threadId, kind]).then((r) => r[0].n)

type ReadLine = { kind: string; update: { kind: string; title: string; bookingId: string | null; action: { label: string; path: string | null } | null; secondAction: { label: string; path: string | null } | null } | null }
const readAs = (viewer: Viewer, threadId: string) => as(viewer)('messages.read', { threadId }) as Promise<{ messages: ReadLine[] }>
const line = (messages: ReadLine[], kind: string) => messages.find((m) => m.update?.kind === kind)?.update

type EventsSeen = { todayCount: number; labels: string[]; recap: { id: string; title: string; detail: string; kind: string }[] }
const seenAs = (viewer: Viewer, threadId: string) => as(viewer)('messages.threadEvents', { threadId }) as Promise<EventsSeen>
async function checkEvents(viewer: Viewer, threadId: string) {
  const seen = await seenAs(viewer, threadId)
  expect(seen.recap).toHaveLength(seen.todayCount)
  return seen
}
const stripUnread = async (viewer: Viewer, threadId: string) => {
  const threads = await as(viewer)('messages.threads', {}) as unknown as { id: string; unread: number }[]
  return threads.find((t) => t.id === threadId)?.unread ?? -1
}

// Fixture-lane stamping (same pattern as the seed scripts): update rows carry
// the wall clock, so backdate them to business time before threadEvents reads.
const stamp = (threadId: string, iso: string) =>
  db.query(`UPDATE messages SET created_at = $2 WHERE conversation_id = $1 AND kind = 'update'`, [threadId, iso])

describe('four-role booking e2e', () => {
  it('invite → accept → coach move → family answer: both viewers see their copy, re-answer posts nothing', async () => {
    const { coach, dave } = await world()
    const a = await pinnedSession(coach, 'Private A', '2026-12-04 09:00:00-08', '2026-12-04 10:00:00-08')
    const done = await as(coach)('bookings.addPlayer', { sessionId: a, playerId: (await worldKid(dave)) }) as unknown as { results: { status: string; bookingId: string }[] }
    expect(done.results[0].status).toBe('invited')
    const bookingId = done.results[0].bookingId
    const threadId = await threadOf(coach.providerId, dave.userId)
    expect(await stripUnread(dave, threadId)).toBeGreaterThanOrEqual(1)

    const accepted = await as(dave)('bookings.acceptInvite', { bookingId, method: 'cash' }) as unknown as { confirmed: number }
    expect(accepted.confirmed).toBe(1)
    const [accSt] = await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId])
    expect(accSt.status).toBe('confirmed')
    expect(await updateKinds(threadId)).toEqual(['booking_confirmed', 'invite'])
    await stamp(threadId, DEC1)

    const before = (await seenAs(dave, threadId)).todayCount
    const familyRead = await readAs(dave, threadId)
    const coachRead = await readAs(coach, threadId)
    const familyLine = line(familyRead.messages, 'booking_confirmed')!
    const coachLine = line(coachRead.messages, 'booking_confirmed')!
    expect(familyLine.title).toBe('Booking confirmed')
    expect(coachLine.title).toBe('Booking confirmed')
    expect(familyLine.action).toMatchObject({ label: 'View booking', path: `/sessions/${a}` })
    expect(coachLine.action).toMatchObject({ label: 'View booking', path: `/sessions/${a}` })
    const ev = await checkEvents(dave, threadId)
    expect(ev.todayCount).toBeGreaterThanOrEqual(before)
    expect(ev.labels).toContain('lesson booked')
    const familyRecap = ev.recap.find((r) => r.kind === 'booking_confirmed')!
    expect(familyRecap.title).toMatch(/^You booked/)
    const coachEv = await checkEvents(coach, threadId)
    const coachRecap = coachEv.recap.find((r) => r.kind === 'booking_confirmed')!
    expect(coachRecap.title).toContain('Dave Kim')
    expect(await stripUnread(dave, threadId)).toBe(0)

    await as(coach)('sessions.move', { sessionId: a, startTime: '11:00' })
    expect(await updateKinds(threadId)).toContain('booking_moved')
    await as(dave)('bookings.moveAnswer', { bookingId, answer: 'ok' })
    await expect(as(dave)('bookings.moveAnswer', { bookingId, answer: 'ok' })).rejects.toMatchObject({ code: 'conflict' })
    expect(await countUpdates(threadId, 'booking_moved')).toBe(2)
    await stamp(threadId, DEC1)
    const movedFamily = line((await readAs(dave, threadId)).messages, 'booking_moved')!
    const movedCoach = line((await readAs(coach, threadId)).messages, 'booking_moved')!
    expect(movedFamily.title).toMatch(/lesson moved/i)
    expect(movedCoach.title).toMatch(/lesson moved/i)
    expect(movedFamily.action).toMatchObject({ label: 'View booking', path: `/sessions/${a}` })
    const ev2 = await checkEvents(dave, threadId)
    expect(ev2.labels.join(' ')).toMatch(/mov/)
    const movedRecapFamily = ev2.recap.find((r) => r.kind === 'booking_moved')!
    expect(movedRecapFamily.detail).toMatch(/^Alex moved/)
    const ev2Coach = await checkEvents(coach, threadId)
    const movedRecapCoach = ev2Coach.recap.find((r) => r.kind === 'booking_moved')!
    expect(movedRecapCoach.detail).toMatch(/^You moved/)
  })

  it('family reschedule moves the booking to a listed target', async () => {
    const { coach, maya } = await world()
    const a = await pinnedSession(coach, 'Private A', '2026-12-04 09:00:00-08', '2026-12-04 10:00:00-08')
    const b = await pinnedSession(coach, 'Private B', '2026-12-05 11:00:00-08', '2026-12-05 12:00:00-08')
    // Change 11: same class identity — both dates belong to one offering.
    await db.query(`UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = $2`, [a, b])
    const made = await as(maya)('bookings.create', { sessionId: a, method: 'cash' }) as unknown as { booking: { id: string } }
    const targets = await as(maya)('bookings.moveTargets', { bookingId: made.booking.id }) as unknown as { allowed: boolean; times: { sessionId: string }[] }
    expect(targets.allowed).toBe(true)
    expect(targets.times.map((t) => t.sessionId)).toContain(b)
    await as(maya)('bookings.move', { bookingId: made.booking.id, sessionId: b })
    const [row] = await db.query<{ sessionId: string }>(`SELECT session_id AS "sessionId" FROM bookings WHERE id = $1`, [made.booking.id])
    expect(row.sessionId).toBe(b)
    // The family's own move stays silent in chat (like their cancel); the coach is told by notification.
    const threadId = await threadOf(coach.providerId, maya.userId)
    expect(await countUpdates(threadId, 'booking_moved')).toBe(0)
    const [note] = await db.query<{ kind: string }>(`SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'booking.moved_by_player' ORDER BY created_at DESC LIMIT 1`, [coach.userId])
    expect(note?.kind).toBe('booking.moved_by_player')
    const ev = await checkEvents(maya, threadId)
    expect(ev.todayCount).toBe(0)
    await checkEvents(coach, threadId)
  })

  it('family free cancel posts no line; coach late cancel posts the line', async () => {
    const { coach, maya } = await world()
    const b = await pinnedSession(coach, 'Private B', '2026-12-05 11:00:00-08', '2026-12-05 12:00:00-08')
    const free = await as(maya)('bookings.create', { sessionId: b, method: 'cash' }) as unknown as { booking: { id: string } }
    const terms = await as(maya)('bookings.get', { bookingId: free.booking.id }) as unknown as { cancelTerms: { late: boolean } | null }
    expect(terms.cancelTerms?.late).toBe(false)
    await as(maya)('bookings.cancel', { bookingId: free.booking.id })
    const [st] = await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [free.booking.id])
    expect(st.status).toBe('cancelled')
    const threadId = await threadOf(coach.providerId, maya.userId)
    expect(await updateKinds(threadId)).not.toContain('booking_cancelled')

    clock(DEC3_NOON_PT)
    const a = await pinnedSession(coach, 'Private A', '2026-12-04 09:00:00-08', '2026-12-04 10:00:00-08')
    const late = await as(maya)('bookings.create', { sessionId: a, method: 'cash' }) as unknown as { booking: { id: string } }
    const lateTerms = await as(maya)('bookings.get', { bookingId: late.booking.id }) as unknown as { cancelTerms: { late: boolean } | null }
    expect(lateTerms.cancelTerms?.late).toBe(true)
    await as(coach)('bookings.cancel', { bookingId: late.booking.id })
    expect(await updateKinds(threadId)).toContain('booking_cancelled')
    await stamp(threadId, DEC3_NOON_PT)
    const cancelled = line((await readAs(maya, threadId)).messages, 'booking_cancelled')!
    expect(cancelled.action).toMatchObject({ label: 'View booking', path: `/sessions/${a}` })
    const evLate = await checkEvents(maya, threadId)
    expect(evLate.labels.join(' ')).toMatch(/cancel/)
  })

  it('venmo claim shows Got it/Remind to the coach and View payment to the family; card pays by checkout', async () => {
    const { coach, maya } = await world()
    const c = await pinnedSession(coach, 'Private C', '2026-12-06 18:00:00-08', '2026-12-06 19:00:00-08')
    const made = await as(maya)('bookings.create', { sessionId: c, method: 'venmo' }) as unknown as { booking: { id: string } }
    await as(coach)('money.remind', { bookingId: made.booking.id })
    const threadId = await threadOf(coach.providerId, maya.userId)
    expect(await countUpdates(threadId, 'payment_remind')).toBe(2)

    await as(maya)('bookings.markSent', { bookingId: made.booking.id, method: 'venmo' })
    await as(maya)('bookings.markSent', { bookingId: made.booking.id, method: 'venmo' })
    expect(await countUpdates(threadId, 'payment_sent')).toBe(2)
    await stamp(threadId, DEC1)
    const coachLine = line((await readAs(coach, threadId)).messages, 'payment_sent')!
    const familyLine = line((await readAs(maya, threadId)).messages, 'payment_sent')!
    expect(coachLine.action).toMatchObject({ label: 'Got it', path: null })
    expect(coachLine.secondAction).toMatchObject({ label: 'Remind', path: null })
    expect(familyLine.action).toMatchObject({ label: 'View payment', path: '/money' })
    expect(familyLine.secondAction).toBeNull()
    const ev = await checkEvents(coach, threadId)
    expect(ev.labels.join(' ')).toMatch(/payment/)

    // No claim check opens in the plain-booking flow (checks belong to no-show/refund flows):
    // the coach marks it paid straight from the Got-it affordance.
    await as(coach)('bookings.markPaid', { bookingId: made.booking.id })
    expect(await countUpdates(threadId, 'payment_received')).toBe(1)
    const [paidSt] = await db.query<{ paymentStatus: string }>(`SELECT payment_status AS "paymentStatus" FROM bookings WHERE id = $1`, [made.booking.id])
    expect(paidSt.paymentStatus).toBe('paid_external')

    const d = await pinnedSession(coach, 'Private D', '2026-12-07 18:00:00-08', '2026-12-07 19:00:00-08', ['card'])
    const card = await as(maya)('bookings.create', { sessionId: d, method: 'card' }) as unknown as { booking: { id: string } }
    const co = await as(maya)('bookings.checkout', { bookingId: card.booking.id }) as unknown as { checkoutUrl: string | null }
    await payCheckout(co.checkoutUrl)
    const [paid] = await db.query<{ paymentStatus: string }>(`SELECT payment_status AS "paymentStatus" FROM bookings WHERE id = $1`, [card.booking.id])
    expect(paid.paymentStatus).toBe('paid')
  })

  it('waitlist promotes on cancel; one camp day cancels with its share back', async () => {
    const { coach, maya, dave, kid } = await world()
    const e = await pinnedSession(coach, 'Private E', '2026-12-06 18:00:00-08', '2026-12-06 19:00:00-08')
    await as(maya)('bookings.create', { sessionId: e, method: 'cash' })
    const w = await as(dave)('bookings.create', { sessionId: e, method: 'cash' }) as unknown as { booking: { id: string; status: string } }
    expect(w.booking.status).toBe('waitlisted')
    const threadId = await threadOf(coach.providerId, dave.userId)
    expect(await updateKinds(threadId)).toContain('waitlist')
    const [mine] = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2 AND status = 'confirmed'`, [e, maya.userId])
    await as(maya)('bookings.cancel', { bookingId: mine.id })
    const [promoted] = await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [w.booking.id])
    expect(promoted.status).toBe('confirmed')
    await stamp(threadId, DEC1)
    await checkEvents(dave, threadId)

    const start = '2026-12-21'
    const created = await as(coach)('events.create', {
      title: 'Winter Break Camp', audience: 'all', methods: ['cash'], capacity: 10,
      schedule: { startDate: start, endDate: '2026-12-24', startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [{ label: 'Whole camp', priceCents: 40000 }],
    } as never) as unknown as { event: { id: string } }
    await as(coach)('events.publish', { eventId: created.event.id })
    const view = await as(coach)('events.get', { eventId: created.event.id }) as unknown as { options: { id: string }[]; days: { id: string }[] }
    const signed = await as(maya)('events.register', { eventId: created.event.id, optionId: view.options[0].id, playerId: maya.playerId!, photoConsent: true }) as unknown as { registration: { id: string } }
    const preview = await as(maya)('events.cancelSignupDayPreview', { registrationId: signed.registration.id, dayId: view.days[0].id }) as unknown as { rule: string; refundLine: string; remainingDays: number }
    expect(preview.rule.length).toBeGreaterThan(0)
    expect(preview.remainingDays).toBe(view.days.length - 1)
    const done = await as(maya)('events.cancelSignupDay', { registrationId: signed.registration.id, dayId: view.days[0].id }) as unknown as { remainingDays: number }
    expect(done.remainingDays).toBe(view.days.length - 1)
    const [reg] = await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [signed.registration.id])
    expect(reg.status).not.toBe('cancelled')
    const notes = await db.query<{ kind: string }>(`SELECT kind FROM notifications WHERE user_id IN ($1, $2) AND kind IN ('event.day_cancelled', 'event.signup_cancelled')`, [maya.userId, coach.userId])
    expect(notes.map((n) => n.kind).sort()).toEqual(['event.day_cancelled', 'event.signup_cancelled'])
  })

  it('camp day cancel refunds the day share per payment state; the last day falls through to whole cancel', async () => {
    const { coach, maya, dave } = await world()
    const created = await as(coach)('events.create', {
      title: 'Winter Break Camp', audience: 'all', methods: ['cash', 'venmo'], capacity: 10,
      schedule: { startDate: '2026-12-21', endDate: '2026-12-24', startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [{ label: 'Whole camp', priceCents: 40000 }],
    } as never) as unknown as { event: { id: string } }
    await as(coach)('events.publish', { eventId: created.event.id })
    const view = await as(coach)('events.get', { eventId: created.event.id }) as unknown as { options: { id: string }[]; days: { id: string }[] }
    expect(view.days).toHaveLength(4)

    // Unpaid: a $100 share comes off what is owed, nothing is sent back.
    const free = await as(maya)('events.register', { eventId: created.event.id, optionId: view.options[0].id, playerId: maya.playerId!, photoConsent: true, method: 'cash' }) as unknown as { registration: { id: string } }
    const freePreview = await as(maya)('events.cancelSignupDayPreview', { registrationId: free.registration.id, dayId: view.days[0].id }) as unknown as { rule: string; refundLine: string; shareCents: number; feeKeptCents: number; refundedCents: number; remainingDays: number }
    expect(freePreview).toMatchObject({ shareCents: 10000, feeKeptCents: 0, refundedCents: 0, remainingDays: 3 })
    expect(freePreview.rule.length).toBeGreaterThan(0)
    const freeDone = await as(maya)('events.cancelSignupDay', { registrationId: free.registration.id, dayId: view.days[0].id }) as unknown as { remainingDays: number; priceAfterCents: number }
    expect(freeDone).toMatchObject({ remainingDays: 3, priceAfterCents: 30000 })
    const freeNotes = await db.query<{ kind: string; body: string }>(`SELECT kind, body FROM notifications WHERE user_id = $1 AND kind = 'event.day_cancelled' ORDER BY created_at DESC LIMIT 1`, [maya.userId])
    expect(freeNotes[0].body).toMatch(/\$100/)

    // Paid: the $100 share is refunded, and the coach is told to send it back.
    const paid = await as(dave)('events.register', { eventId: created.event.id, optionId: view.options[0].id, playerId: dave.playerId!, photoConsent: true, method: 'venmo' }) as unknown as { registration: { id: string } }
    await as(dave)('events.markSent', { registrationId: paid.registration.id, method: 'venmo' })
    await as(coach)('events.markPaid', { registrationId: paid.registration.id })
    const paidPreview = await as(dave)('events.cancelSignupDayPreview', { registrationId: paid.registration.id, dayId: view.days[1].id }) as unknown as { shareCents: number; refundedCents: number; refundLine: string }
    expect(paidPreview).toMatchObject({ shareCents: 10000, refundedCents: 0 })
    expect(paidPreview.refundLine).toMatch(/send your \$100 back/)
    await as(dave)('events.cancelSignupDay', { registrationId: paid.registration.id, dayId: view.days[1].id })
    // The $100 is recorded as owed back (no auto-refund for external payments) …
    const [due] = await db.query<{ amountCents: number }>(`SELECT amount_cents AS "amountCents" FROM refunds_due WHERE registration_id = $1 ORDER BY created_at DESC LIMIT 1`, [paid.registration.id])
    expect(due?.amountCents).toBe(10000)
    // … and both lines say the coach sends it back, never "pay $100 less".
    const coachNotes = await db.query<{ kind: string; body: string }>(`SELECT kind, body FROM notifications WHERE user_id = $1 AND kind = 'event.signup_cancelled' ORDER BY created_at DESC LIMIT 1`, [coach.userId])
    expect(coachNotes[0].body).toMatch(/send your \$100 back/)
    expect(coachNotes[0].body).not.toMatch(/pay \$100 less/)
    const paidFamily = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'event.day_cancelled' ORDER BY created_at DESC LIMIT 1`, [dave.userId])
    expect(paidFamily[0].body).toMatch(/send your \$100 back/)

    // Last remaining day: the whole signup cancels.
    await as(dave)('events.cancelSignupDay', { registrationId: paid.registration.id, dayId: view.days[2].id })
    await as(dave)('events.cancelSignupDay', { registrationId: paid.registration.id, dayId: view.days[3].id })
    const last = await as(dave)('events.cancelSignupDay', { registrationId: paid.registration.id, dayId: view.days[0].id }) as unknown as { wholeCancelled: boolean }
    expect(last.wholeCancelled).toBe(true)
    const [reg] = await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [paid.registration.id])
    expect(reg.status).toBe('cancelled')
  })

  it('camp invite posts the invite line and To-do card; signup claims it and clears the card', async () => {
    clock(DEC1)
    const coach = await makeProvider('Alex Rivera', { coaching: true })
    await verifySafety(coach)
    await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
    const made = await as(coach)('events.create', {
      title: 'Junior Camp', audience: 'juniors', methods: ['venmo'], capacity: 4,
      schedule: { startDate: '2026-12-28', endDate: '2026-12-30', startTime: '09:00', endTime: '12:00' },
      refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 },
      options: [{ label: 'Mon-Wed', priceCents: 27000 }],
    } as never) as unknown as { event: { id: string } }
    await as(coach)('events.publish', { eventId: made.event.id })
    const eventId = made.event.id
    const optionId = (await as(coach)('events.get', { eventId })).options[0].id as string
    const dave = await makeUser('Dave Kim')
    const leo = (await as(dave)('family.addJunior', {
      displayName: 'Leo Kim', birthDate: '2015-04-01', guardianConsent: true, level: { tier: 'green_ball' as const },
    })).id as string
    const { requestId } = await as(dave)('connections.request', { userId: coach.userId, note: 'Hi' }) as unknown as { requestId: string }
    await as(coach)('connections.accept', { requestId })

    const invite = await as(coach)('events.inviteToOption', { eventId, optionId, playerId: leo }) as unknown as { registrationId: string }
    const [reg] = await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [invite.registrationId])
    expect(reg.status).toBe('invited')
    const lines = await db.query<{ body: string; title: string }>(
      `SELECT m.body, m.title FROM messages m WHERE m.update_kind = 'invite' AND m.subject_type = 'registration' AND m.subject_id = $1 ORDER BY m.body`, [invite.registrationId])
    expect(lines.map((x) => x.body)).toEqual([
      'Alex invited you to Junior Camp for Leo.',
      'You invited Dave to Junior Camp for Leo.',
    ])
    const cards = (await todoCards(db, dave)).filter((k) => k.kind === 'event_invite')
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ id: `event_invite:${invite.registrationId}`, path: `/events/${eventId}?option=${optionId}`, badge: true })

    const signed = await as(dave)('events.register', { eventId, optionId, playerId: leo, photoConsent: true, method: 'venmo' } as never) as unknown as { registration: { id: string } }
    expect(signed.registration.id).toBe(invite.registrationId)
    const [after] = await db.query<{ status: string }>(`SELECT status FROM event_registrations WHERE id = $1`, [invite.registrationId])
    expect(['held', 'confirmed']).toContain(after.status)
    const cleared = (await todoCards(db, dave)).filter((k) => k.kind === 'event_invite')
    expect(cleared).toHaveLength(0)
  })
})

async function worldKid(dave: Awaited<ReturnType<typeof makeUser>>) {
  const [kid] = await db.query<{ id: string }>(`SELECT id FROM players WHERE guardian_user_id = $1`, [dave.userId])
  return kid.id
}
