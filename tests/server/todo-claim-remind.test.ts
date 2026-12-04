import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import type { Actor } from '@/server/modules/users/accounts'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

const y = new Date().getUTCFullYear()
const cards = async (who: Actor, kind: string) => (await as(who)('todo.list', {})).cards.filter((c) => c.kind === kind)
const keys = (card: { actions: { key: string }[] }) => card.actions.map((a) => a.key)

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo', 'zelle', 'cash'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null, ...over,
  })).sessionIds[0]
  return { coach, dave, noah, leo, lesson }
}

beforeEach(resetDb)

describe('To do: an open payment claim offers Got it and, only when eligible, Remind', () => {
  it('before the pay window the card has Got it alone; once due it adds Remind for that exact booking, and Remind leaves the claim open', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    const bookingId = booked.booking.id
    await as(dave)('bookings.markSent', { bookingId, method: 'venmo' })
    const [early] = await cards(coach, 'claim')
    expect(keys(early)).toEqual(['yes'])

    await startSession(sessionId)
    const [due] = await cards(coach, 'claim')
    expect(due.actions.map((a) => [a.key, a.label, a.command, a.input, a.confirm])).toEqual([
      ['yes', 'Got it', 'bookings.markPaid', { bookingId, method: 'venmo' }, null],
      ['remind', 'Remind', 'money.remind', { bookingId }, null],
    ])
    const claimRow = () => db.query(`SELECT sent_method, sent_at, sent_cents, not_received_at FROM bookings WHERE id = $1`, [bookingId])
    const before = await claimRow()

    const remind = due.actions[1]
    await as(coach)('money.remind', remind.input as { bookingId: string })
    expect(await claimRow()).toEqual(before)
    expect(await db.query(`SELECT 1 FROM payment_reminders WHERE booking_id = $1 AND kind = 'manual'`, [bookingId])).toHaveLength(1)
    const [note] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'`, [dave.userId])
    expect(note.body).toMatch(/Please check your payment to Alex Rivera\./)
    expect(note.body).not.toMatch(/Please pay|Pay by card/)

    const [cooling] = await cards(coach, 'claim')
    expect(keys(cooling)).toEqual(['yes'])
    await expect(as(coach)('money.remind', { bookingId })).rejects.toMatchObject({ details: { reason: 'reminded_today' } })
  })

  it('a due whole-order claim offers Remind on the exact order, never on a member, and Remind keeps every member claim', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const sessionId = await lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'venmo', requestId: 'req-todo-claim-remind' })
    const orderId = booked.order!.id
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    expect(keys((await cards(coach, 'claim'))[0])).toEqual(['yes'])
    await startSession(sessionId)
    const [card] = await cards(coach, 'claim')
    expect(card.actions.map((a) => [a.key, a.command, a.input])).toEqual([
      ['yes', 'orders.markPaid', { orderId, method: 'venmo' }],
      ['remind', 'money.remind', { orderId }],
    ])
    await as(coach)('money.remind', { orderId })
    expect((await db.query<{ sent_at: Date | null; not_received_at: Date | null }>(`SELECT sent_at, not_received_at FROM bookings WHERE order_id = $1`, [orderId])).every((r) => r.sent_at instanceof Date && r.not_received_at === null)).toBe(true)
    const [note] = await db.query<{ body: string }>(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'`, [dave.userId])
    expect(note.body).toMatch(/Please check your payment to Alex Rivera\./)
    expect(keys((await cards(coach, 'claim'))[0])).toEqual(['yes'])
  })

  it('no To do card carries a negative answer or an old Not yet command', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await startSession(sessionId)
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    const actions = (await as(coach)('todo.list', {})).cards.flatMap((c) => c.actions)
    expect(actions.length).toBeGreaterThan(0)
    expect(actions.filter((a) => /notReceived/.test(a.command ?? '') || (a.input as { got?: boolean } | null)?.got === false || a.label === 'Not yet')).toEqual([])
  })

  it('a cancelled lesson’s claim check has Got it only', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    await as(dave)('bookings.markSent', { bookingId: booked.booking.id, method: 'venmo' })
    await as(dave)('bookings.cancel', { bookingId: booked.booking.id })
    const [check] = await cards(coach, 'claim_check')
    expect(check.actions.map((a) => [a.key, a.command, a.input])).toEqual([['yes', 'money.claimAnswer', { checkId: expect.any(String), got: true }]])
    expect(await cards(coach, 'claim')).toEqual([])
  })

  it('roster remindedText shows only for an outstanding obligation: a claimed row in cooldown keeps it with no Remind, a paid row has none', async () => {
    const { coach, dave, noah, lesson } = await world()
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    const bookingId = booked.booking.id
    await startSession(sessionId)
    await as(dave)('bookings.markSent', { bookingId, method: 'venmo' })
    const row = async () => (await as(coach)('sessions.roster', { sessionId })).find((r) => r.bookingId === bookingId)!
    expect(await row()).toMatchObject({ remindedText: null, owedCents: 0, actions: { remind: true } })
    await as(coach)('money.remind', { bookingId })
    const cooling = await row()
    expect(cooling.remindedText).toMatch(/^Reminded /)
    expect(cooling.actions.remind).toBe(false)
    expect(cooling.sentClaim).not.toBeNull()
    await as(coach)('bookings.markPaid', { bookingId, method: 'venmo' })
    expect(await row()).toMatchObject({ remindedText: null, owedCents: 0 })
    expect(await db.query(`SELECT 1 FROM payment_reminders WHERE booking_id = $1`, [bookingId])).toHaveLength(1)
  })
})
