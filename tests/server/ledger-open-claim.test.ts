import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { daysFromToday } from '@/lib/time'
import { loadActor, type Actor } from '@/server/modules/users/accounts'
import { seed } from '../../scripts/seed-data'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeSeries, makeUser, startSession, verifySafety, legacyNotReceived } from '../helpers/factories'
import { as } from '../helpers/run'

const y = new Date().getUTCFullYear()
const TABLES = ['bookings', 'event_registrations', 'orders', 'payments', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications', 'payment_reminders']
const snapshot = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))
const ledger = (who: Actor) => as(who)('money.ledger', { timezone: 'America/Los_Angeles', before: null })
const pending = async (who: Actor) => (await ledger(who)).pending
const todoClaims = async (who: Actor) => (await as(who)('todo.list', {})).cards.filter((c) => c.kind === 'claim')
const byPhone = async (phone: string): Promise<Actor> => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return (await loadActor(db, u.id))!
}

beforeEach(resetDb)

describe('the exact stock seed: an authorized open outside-payment claim shows in Money Pending as it does in Calendar To do', () => {
  it('Alex sees Sarah’s Saturday Match Play Venmo claim once, with Got it alone, and nobody else gains or loses a row', async () => {
    expect(await seed()).toBe(true)
    const [alex, sarah, maya, sam, dave, ken] = await Promise.all(['+14155550101', '+14155550104', '+14155550103', '+14155550102', '+14155550105', '+14155550107'].map(byPhone))
    const beth = await makeProvider('Beth Coach')
    const [claim] = await db.query<{ id: string; orderId: string | null; sentAt: Date | null; method: string }>(
      `SELECT b.id, b.order_id AS "orderId", b.sent_at AS "sentAt", b.sent_method AS method FROM bookings b JOIN offerings o ON o.id = b.offering_id WHERE o.title = 'Saturday Match Play' AND b.player_name = 'Sarah Patel'`)
    expect(claim).toMatchObject({ orderId: null, method: 'venmo' })
    expect(claim.sentAt).not.toBeNull()

    const todo = await todoClaims(alex)
    expect(todo).toHaveLength(1)
    const [sday] = await db.query<{ startsAt: Date }>(`SELECT s.starts_at AS "startsAt" FROM sessions s JOIN bookings b ON b.session_id = s.id WHERE b.id = $1`, [claim.id])
    const dayLabel = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${sday.startsAt.toISOString().slice(0, 10)}T00:00:00Z`))
    expect(todo[0].text).toBe(`Sarah Patel says they paid $30 by Venmo for Saturday Match Play on ${dayLabel}.`)
    expect(todo[0].actions[0]).toMatchObject({ key: 'yes', command: 'bookings.markPaid', input: { bookingId: claim.id, method: 'venmo' } })

    const before = await snapshot()
    const rows = await pending(alex)
    const mine = rows.filter((r) => r.ref === claim.id)
    expect(mine).toEqual([expect.objectContaining({
      id: `pending:booking:${claim.id}:receive`, kind: 'booking', side: 'receive', state: 'sent', person: 'Sarah', title: 'Saturday Match Play · Sarah', amountCents: 3000, amountText: '+$30', method: 'venmo',
      label: 'Sarah says they paid $30', destination: { kind: 'lesson', path: expect.stringMatching(/^\/sessions\/ses_/) },
    })])
    expect(mine[0].actions).toEqual([{ key: 'gotIt', command: 'bookings.markPaid', input: { bookingId: claim.id }, confirm: null }])
    expect(rows.flatMap((r) => r.actions).map((a) => a.key)).not.toContain('notYet')
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
    expect(rows.filter((r) => r.title.startsWith('Saturday Match Play'))).toHaveLength(2)
    expect((await ledger(alex)).pendingCount).toBe(rows.length)
    expect((await ledger(alex)).pendingIncomplete).toBe(false)
    await expect(as(alex)('money.remind', { bookingId: claim.id })).rejects.toBeTruthy()

    expect((await pending(sarah)).filter((r) => r.ref === claim.id)).toEqual([expect.objectContaining({ side: 'pay', state: 'sent', actions: [] })])
    for (const viewer of [maya, sam, dave, ken, beth]) {
      const seen = JSON.stringify(await ledger(viewer))
      expect(seen, 'viewer sees the claim').not.toContain(claim.id)
    }
    expect(await snapshot()).toBe(before)

    const input = mine[0].actions[0].input as { bookingId: string }
    await as(alex)('bookings.markPaid', { ...input, method: 'venmo' })
    const [paid] = await db.query<{ payment_status: string }>(`SELECT payment_status FROM bookings WHERE id = $1`, [claim.id])
    expect(paid.payment_status).toBe('paid_external')
    expect((await pending(alex)).filter((r) => r.ref === claim.id)).toEqual([])
    expect((await ledger(alex)).completed.flatMap((m) => m.rows).filter((r) => r.ref === claim.id && r.side === 'receive')).toHaveLength(1)
    expect(await todoClaims(alex)).toEqual([])
  })
})

async function world() {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis', zelleContact: 'alex@example.com', takesCash: true })
  const dave = await makeUser('Dave Kim')
  const ken = await makeUser('Ken Ito')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const lesson = async (over: Record<string, unknown> = {}) => (await makeSeries(coach, {
    title: 'Private lesson', kind: 'private', capacity: 1, audience: 'all', methods: ['venmo', 'zelle', 'cash'], priceCents: 9000, startDate: daysFromToday(4), startTime: '09:00', repeatWeekdays: null, ...over,
  })).sessionIds[0]
  return { coach, dave, ken, noah, leo, lesson }
}

describe('a parent’s claim before the pay window, in both shapes', () => {
  it('a standalone kid booking claim is one row for its coach only; Remind stays refused; the same row survives the window opening and returns to unclaimed after Not yet from To do', async () => {
    const { coach, dave, ken, noah, lesson } = await world()
    const beth = await makeProvider('Beth Coach')
    const sessionId = await lesson()
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah], method: 'venmo' })
    const bookingId = booked.booking.id
    expect(await pending(coach)).toEqual([expect.objectContaining({ ref: bookingId, state: 'due' })])
    await as(dave)('bookings.markSent', { bookingId, method: 'venmo' })
    const before = await snapshot()
    const early = await pending(coach)
    expect(early).toEqual([expect.objectContaining({ id: `pending:booking:${bookingId}:receive`, ref: bookingId, kind: 'booking', state: 'sent', amountCents: 9000, person: 'Dave' })])
    expect(early[0].actions).toEqual([{ key: 'gotIt', command: 'bookings.markPaid', input: { bookingId }, confirm: null }])
    await expect(as(coach)('money.remind', { bookingId })).rejects.toBeTruthy()
    expect((await pending(dave)).map((r) => [r.ref, r.side, r.state, r.actions.length])).toEqual([[bookingId, 'pay', 'sent', 0]])
    expect(await pending(ken)).toEqual([])
    expect(await pending(beth)).toEqual([])
    expect(await snapshot()).toBe(before)

    await startSession(sessionId)
    const open = await pending(coach)
    expect(open).toHaveLength(1)
    expect(open[0].id).toBe(early[0].id)
    expect(open[0].actions.map((a) => a.key)).toEqual(['gotIt', 'remind'])

    await legacyNotReceived({ bookingId })
    const after = await pending(coach)
    expect(after).toEqual([expect.objectContaining({ id: early[0].id, state: 'due' })])
    expect((await todoClaims(coach))).toEqual([])
  })

  it('a shared order claim stays one whole-order row with Got it only: no member rows, no Not yet, no Remind', async () => {
    const { coach, dave, noah, leo, lesson } = await world()
    const sessionId = await lesson({ kind: 'group', capacity: 4, priceCents: 4000 })
    const booked = await as(dave)('bookings.create', { sessionId, playerIds: [noah, leo], method: 'venmo', requestId: 'req-open-claim-order' })
    const orderId = booked.order!.id
    await as(dave)('orders.markSent', { orderId, method: 'venmo' })
    const rows = await pending(coach)
    expect(rows).toEqual([expect.objectContaining({ id: `pending:order:${orderId}:receive`, kind: 'order', ref: orderId, state: 'sent', amountCents: 8000 })])
    expect(rows[0].actions.map((a) => [a.key, a.command])).toEqual([['gotIt', 'orders.markPaid']])
    expect(await todoClaims(coach)).toHaveLength(1)
    await as(coach)('orders.markPaid', { ...(rows[0].actions[0].input as { orderId: string }), method: 'venmo' })
    expect(await pending(coach)).toEqual([])
  })
})
