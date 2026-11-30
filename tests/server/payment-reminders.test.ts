import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { enqueuePaymentReminders, reminderTime } from '@/server/modules/bookings/owed'
import { resetDb } from '../helpers/db'
import {
  bookPayAfterPrivate, connectPayouts, makeProvider, makeSeries, makeUser, moveSessionSoon, payCheckout, setPayouts, startSession, verifySafety,
} from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const reminderNotes = async (userId: string) =>
  db.query<{ title: string; body: string; link: string; dedupe_key: string }>(
    `SELECT title, body, link, dedupe_key FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder' ORDER BY created_at`, [userId])

const sessionEnd = async (bookingId: string) =>
  (await db.query<{ endsAt: Date; tz: string }>(
    `SELECT s.ends_at AS "endsAt", o.timezone AS tz FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1`, [bookingId]))[0]

const at = (date: Date, minutes = 1) => new Date(date.getTime() + minutes * 60_000)

async function owedExternal(opts: { payouts?: boolean } = {}) {
  const coach = await makeProvider()
  if (opts.payouts) await connectPayouts(coach)
  const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: opts.payouts ? ['card', 'cash'] : ['cash'], priceCents: 3500, title: 'Clinic' })
  const maya = await makeUser('Maya')
  const { booking } = await as(maya)('bookings.create', { sessionId, method: 'cash' })
  await startSession(sessionId, 2)
  return { coach, maya, sessionId, bookingId: booking.id }
}

describe('who owes what', () => {
  it('lists pay-outside bookings with reminder state, and the coach can remind once a day', async () => {
    const { coach, maya, bookingId } = await owedExternal()
    const [row] = (await as(coach)('money.summary', {})).owed
    expect(row).toMatchObject({ bookingId, amountCents: 3500, canRemind: true, remindersSent: 0, lastRemindedAt: null, canPayByCard: false })
    const sent = await as(coach)('money.remind', { bookingId })
    expect(new Date(sent.nextAllowedAt).getTime() - new Date(sent.remindedAt).getTime()).toBe(24 * 3_600_000)
    const [note] = await reminderNotes(maya.userId)
    expect(note.title).toMatch(/^Payment reminder: Clinic on [A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}\s[AP]M$/)
    expect(note.body).toContain('$35')
    expect(note.body).toContain('Please pay Coach Alex.')
    expect(note.link).toMatch(new RegExp(`^/b/${bookingId}\\?t=`))
    await expect(as(coach)('money.remind', { bookingId })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'reminded_today' } })
    const [after] = (await as(coach)('money.summary', {})).owed
    expect(after).toMatchObject({ canRemind: false, remindersSent: 1 })
    const [rosterRow] = await as(coach)('sessions.roster', { sessionId: (await db.query<{ s: string }>(`SELECT session_id AS s FROM bookings WHERE id = $1`, [bookingId]))[0].s })
    expect(rosterRow).toMatchObject({ owedCents: 3500, canRemind: false, actions: { markPaid: true, remind: false, waive: false, attendance: true, remove: false } })
  })

  it('counts people, not rows, in the not paid line', async () => {
    const coach = await makeProvider()
    const empty = await as(coach)('money.summary', {})
    expect(empty).toMatchObject({ notPaidPlayers: 0, notPaidTodo: null, notPaidTitle: 'Not paid yet · $0' })
    const { sessionIds: [first] } = await makeSeries(coach, { methods: ['cash'], priceCents: 3500, title: 'Clinic' })
    const { sessionIds: [second] } = await makeSeries(coach, { methods: ['cash'], priceCents: 3500, title: 'Drill' })
    const maya = await makeUser('Maya')
    await as(maya)('bookings.create', { sessionId: first, method: 'cash' })
    await startSession(first, 2)
    expect(await as(coach)('money.summary', {})).toMatchObject({ notPaidPlayers: 1, notPaidTodo: '1 player hasn’t paid yet · $35', notPaidTitle: 'Not paid yet · $35' })
    const lee = await makeUser('Lee')
    await as(maya)('bookings.create', { sessionId: second, method: 'cash' })
    await as(lee)('bookings.create', { sessionId: second, method: 'cash' })
    await startSession(second, 2)
    expect(await as(coach)('money.summary', {})).toMatchObject({ notPaidPlayers: 2, owedCents: 10500, notPaidTodo: '2 players haven’t paid yet · $105', notPaidTitle: 'Not paid yet · $105' })
  })

  it('refuses reminders when nothing is owed, or for another coach’s booking', async () => {
    const { coach, bookingId } = await owedExternal()
    const other = await makeProvider('Coach Bo')
    await expect(as(other)('money.remind', { bookingId })).rejects.toMatchObject({ code: 'not_found' })
    await as(coach)('bookings.markPaid', { bookingId })
    await expect(as(coach)('money.remind', { bookingId })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'nothing_owed' } })
  })

  it('shows the failed fee, not the price, and the card pay link', async () => {
    const { coach, maya, sessionId, bookingId } = await bookPayAfterPrivate()
    await db.query(`DELETE FROM payment_methods WHERE user_id = $1`, [maya.userId])
    await moveSessionSoon(sessionId, 2)
    await as(maya)('bookings.cancel', { bookingId })
    const [row] = (await as(coach)('money.summary', {})).owed
    expect(row).toMatchObject({ bookingId, amountCents: 4500, paymentStatus: 'failed', canPayByCard: true, canRemind: true })
    const detail = await as(maya)('bookings.get', { bookingId })
    expect(detail).toMatchObject({ balanceDueCents: 4500, canPayBalance: true })
    const { checkoutUrl } = await as(maya)('bookings.payBalance', { bookingId })
    const again = await as(maya)('bookings.payBalance', { bookingId })
    expect(again.checkoutUrl).toBe(checkoutUrl)
    await payCheckout(checkoutUrl)
    const paid = await db.query<{ purpose: string; amount_cents: number; status: string }>(
      `SELECT purpose, amount_cents, status FROM payments WHERE booking_id = $1 AND mode = 'checkout' AND purpose <> 'card_setup'`, [bookingId])
    expect(paid).toEqual([{ purpose: 'late_cancel_fee', amount_cents: 4500, status: 'succeeded' }])
    expect((await as(maya)('bookings.get', { bookingId })).booking.paymentStatus).toBe('paid')
    expect((await as(coach)('money.summary', {})).owed).toEqual([])
    await expect(as(maya)('bookings.payBalance', { bookingId })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
  })

  it('refunds a balance payment that arrives after the coach marked it paid', async () => {
    const { coach, maya, bookingId } = await owedExternal({ payouts: true })
    const { checkoutUrl } = await as(maya)('bookings.payBalance', { bookingId })
    await as(coach)('bookings.markPaid', { bookingId })
    await payCheckout(checkoutUrl)
    const [payment] = await db.query<{ status: string; refunded_cents: number }>(`SELECT status, refunded_cents FROM payments WHERE booking_id = $1 AND mode = 'checkout'`, [bookingId])
    expect(payment).toMatchObject({ status: 'refunded', refunded_cents: 3500 })
    expect((await as(maya)('bookings.get', { bookingId })).booking.paymentStatus).toBe('paid_external')
  })

  it('offers card for what’s owed only when the session accepts card (Q3)', async () => {
    const coach = await makeProvider()
    await connectPayouts(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['cash'], priceCents: 3500 })
    const maya = await makeUser('Maya')
    const { booking } = await as(maya)('bookings.create', { sessionId })
    await startSession(sessionId, 2)
    expect(await as(maya)('bookings.get', { bookingId: booking.id })).toMatchObject({ balanceDueCents: 3500, canPayBalance: false, payByCard: null })
  })

  it('has no card link when the coach doesn’t take cards, and only the player side can pay', async () => {
    const { coach, maya, bookingId } = await owedExternal()
    expect(await as(maya)('bookings.get', { bookingId })).toMatchObject({ balanceDueCents: 3500, canPayBalance: false })
    await expect(as(maya)('bookings.payBalance', { bookingId })).rejects.toMatchObject({ details: { reason: 'coach_cannot_take_cards' } })
    await expect(as(coach)('bookings.payBalance', { bookingId })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('never reminds about a pay-after charge that is still to be made automatically', async () => {
    const { coach, sessionId, bookingId } = await bookPayAfterPrivate()
    await setPayouts(coach, false)
    await startSession(sessionId, 3)
    await as(coach)('bookings.attendance', { bookingId, outcome: 'attended' })
    const [row] = (await as(coach)('money.summary', {})).owed
    expect(row).toMatchObject({ bookingId, amountCents: 9000, canRemind: false, canPayByCard: false })
    await expect(as(coach)('money.remind', { bookingId })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    const { endsAt, tz } = await sessionEnd(bookingId)
    expect(await enqueuePaymentReminders(db, at(reminderTime(endsAt, tz, 0)))).toBe(0)
  })
})

describe('automatic reminders', () => {
  it('go out the next day, then after 3 and 7 days, at 9am in the coach’s time zone, once each', async () => {
    const { maya, bookingId } = await owedExternal()
    const { endsAt, tz } = await sessionEnd(bookingId)
    const first = reminderTime(endsAt, tz, 0)
    expect(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', hour: '2-digit' }).format(first)).toBe('09')
    expect(await enqueuePaymentReminders(db, at(first, -2))).toBe(0)
    expect(await enqueuePaymentReminders(db, at(first))).toBe(1)
    expect(await enqueuePaymentReminders(db, at(first, 30))).toBe(0)
    expect(await enqueuePaymentReminders(db, at(reminderTime(endsAt, tz, 1)))).toBe(1)
    expect(await enqueuePaymentReminders(db, at(reminderTime(endsAt, tz, 2)))).toBe(1)
    expect(await enqueuePaymentReminders(db, at(reminderTime(endsAt, tz, 2), 60 * 30))).toBe(0)
    expect((await reminderNotes(maya.userId)).map((n) => n.dedupe_key)).toEqual([1, 2, 3].map((s) => `unpaid:${bookingId}:${s}`))
  })

  it('catch up with one message after a missed run, and leave old debts alone', async () => {
    const { maya, bookingId } = await owedExternal()
    const { endsAt, tz } = await sessionEnd(bookingId)
    expect(await enqueuePaymentReminders(db, at(reminderTime(endsAt, tz, 1), 60))).toBe(1)
    expect(await enqueuePaymentReminders(db, at(reminderTime(endsAt, tz, 2), 60 * 48))).toBe(0)
    expect(await reminderNotes(maya.userId)).toHaveLength(1)
  })

  it('skip a step within 24 hours of a manual reminder', async () => {
    const { coach, maya, bookingId } = await owedExternal()
    await as(coach)('money.remind', { bookingId })
    const { endsAt, tz } = await sessionEnd(bookingId)
    const first = reminderTime(endsAt, tz, 0)
    await db.query(`UPDATE payment_reminders SET sent_at = $2 WHERE booking_id = $1`, [bookingId, at(first, -60)])
    expect(await enqueuePaymentReminders(db, at(first))).toBe(0)
    const rows = await db.query<{ kind: string; step: number | null; skipped: boolean }>(`SELECT kind, step, skipped FROM payment_reminders WHERE booking_id = $1 ORDER BY kind DESC`, [bookingId])
    expect(rows).toEqual([{ kind: 'manual', step: null, skipped: false }, { kind: 'auto', step: 1, skipped: true }])
    expect(await reminderNotes(maya.userId)).toHaveLength(1)
    expect(await enqueuePaymentReminders(db, at(reminderTime(endsAt, tz, 1)))).toBe(1)
  })

  it('stop once paid, marked paid or waived', async () => {
    for (const settle of ['markPaid', 'waive'] as const) {
      const { coach, bookingId } = await owedExternal()
      if (settle === 'markPaid') await as(coach)('bookings.markPaid', { bookingId })
      else await as(coach)('bookings.waiveFee', { bookingId })
      const { endsAt, tz } = await sessionEnd(bookingId)
      expect(await enqueuePaymentReminders(db, at(reminderTime(endsAt, tz, 0)))).toBe(0)
    }
  })

  it('go to the parent for a junior', async () => {
    const coach = await makeProvider()
    await verifySafety(coach)
    const { sessionIds: [sessionId] } = await makeSeries(coach, { methods: ['cash'], priceCents: 3000, audience: 'juniors' })
    const dave = await makeUser('Dave')
    const kid = await as(dave)('family.addJunior', { displayName: 'Kai', birthDate: '2014-05-01', signatureName: 'Dave', consent: true, level: { tier: 'green_ball' } })
    const { booking } = await as(dave)('bookings.create', { sessionId, playerId: kid.id })
    await startSession(sessionId, 2)
    const { endsAt, tz } = await sessionEnd(booking.id)
    expect(await enqueuePaymentReminders(db, at(reminderTime(endsAt, tz, 0)))).toBe(1)
    const [note] = await reminderNotes(dave.userId)
    expect(note.body).toMatch(/^Kai · /)
  })
})
