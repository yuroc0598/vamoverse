import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/server/db'
import { addDays, daysFromToday } from '@/lib/time'
import { processingFeeCents } from '@/lib/fees'
import { moneyLedger } from '@/server/modules/payments/ledger'
import { applyProcessorEvent } from '@/server/modules/payments/settlement'
import { resetDb } from '../helpers/db'
import { connectPayouts, makeProvider, makeUser, payCheckout, verifySafety } from '../helpers/factories'
import { as } from '../helpers/run'

beforeEach(resetDb)

const y = new Date().getUTCFullYear()
const TABLES = ['event_registrations', 'orders', 'payments', 'payment_refunds', 'outside_receipts', 'refunds_due', 'claim_checks', 'notifications', 'payment_reminders']
const businessSnapshot = async () => JSON.stringify(await Promise.all(TABLES.map((t) => db.query(`SELECT * FROM ${t} ORDER BY ${t}::text`))))
const CHARACTERIZED_CARD_TOTAL_CENTS = 48000 + processingFeeCents(48000)
const OPEN_CLAIM_LABEL = 'You paid $480 · waiting for Alex'
const ledgerOf = (f: Family) => moneyLedger(db, { userId: f.dave.userId } as never, { timezone: 'America/Los_Angeles' })
const attempt = (promise: Promise<unknown>) => promise.then(() => 'done', () => 'refused')

async function campFamily(method: 'card' | 'venmo') {
  const coach = await makeProvider('Alex Rivera')
  await connectPayouts(coach)
  await verifySafety(coach)
  await as(coach)('payHow.update', { venmoHandle: 'alex-tennis' })
  const dave = await makeUser('Dave Kim')
  const kid = async (name: string) => (await as(dave)('family.addJunior', { displayName: name, birthDate: `${y - 10}-03-01`, guardianConsent: true, level: { tier: 'green_ball' } }))!.id
  const [noah, leo] = [await kid('Noah Kim'), await kid('Leo Kim')]
  const startDate = daysFromToday(10)
  const endDate = daysFromToday(12)
  const made = await as(coach)('events.create', {
    title: 'Winter Junior Camp', audience: 'juniors', methods: ['card', 'venmo'], capacity: 10, ageMin: 8, ageMax: 14,
    schedule: { startDate, endDate, startTime: '09:00', endTime: '12:00' },
    refund: { fullRefundDaysBefore: 7, lateRefundPct: 50 }, options: [{ label: 'All three days', priceCents: 24000 }],
  } as never)
  await as(coach)('events.publish', { eventId: made.event.id })
  const optionId = (await as(coach)('events.get', { eventId: made.event.id })).options[0].id
  const signed = await as(dave)('events.register', { eventId: made.event.id, photoConsent: true, method, requestId: `req-camp-${method}`, entries: [{ playerId: noah, optionId }, { playerId: leo, optionId }] })
  return { coach, dave, signed, orderId: signed.order!.id, ids: signed.registrations.map((r) => r.id), window: { from: addDays(startDate, -1), to: addDays(endDate, 1) } }
}

type Family = Awaited<ReturnType<typeof campFamily>>

async function surfaces(f: Family) {
  const calendar = await as(f.dave)('calendar.list', { ...f.window, timezone: 'America/Los_Angeles' })
  const days = calendar.items.filter((i) => i.link.registrationId && f.ids.includes(i.link.registrationId))
  const todo = await as(f.dave)('todo.list', {})
  const details = await Promise.all(f.ids.map((id) => as(f.dave)('events.registration', { registrationId: id })))
  const coachTodo = await as(f.coach)('todo.list', {})
  return { days, todo, details, coachTodo }
}

const payCards = (todo: { cards: { id: string; kind: string }[] }, ids: string[]) => todo.cards.filter((c) => c.kind === 'pay' && ids.some((id) => c.id === `pay:${id}`))

describe('3-day family camp paid by card: one order status on every surface, and nothing pays twice', () => {
  it('after the card payment (card fee total is the current behavior): no Pay in To do, the same tag on all three days for both kids, the same detail for both registrations', async () => {
    const f = await campFamily('card')
    const before = await surfaces(f)
    expect(payCards(before.todo, f.ids)).toHaveLength(1)
    await payCheckout(f.signed.checkoutUrl)
    const after = await surfaces(f)
    expect(payCards(after.todo, f.ids)).toEqual([])
    expect(after.todo.badge).toBe(0)
    expect(after.days).toHaveLength(6)
    expect(new Set(after.days.map((d) => d.link.dayId)).size).toBe(3)
    expect(new Set(after.days.map((d) => JSON.stringify([d.pay, d.status]))).size).toBe(1)
    expect(after.days[0].pay).toEqual({ key: 'paid', label: 'Paid' })
    expect(after.details.map((d) => [d.registration.status, d.registration.paymentStatus, d.registration.payMethod])).toEqual([['confirmed', 'paid', 'card'], ['confirmed', 'paid', 'card']])
    expect(after.details.every((d) => d.payByCard === null && d.howToPay === null && d.hold === null)).toBe(true)
    expect(after.details.map((d) => d.order?.totalCents)).toEqual([CHARACTERIZED_CARD_TOTAL_CENTS, CHARACTERIZED_CARD_TOTAL_CENTS])
    expect(after.details.map((d) => d.orderStatus)).toEqual([null, null])
    const ledger = await ledgerOf(f)
    expect(ledger.pending).toEqual([])
    expect(ledger.completed.flatMap((m) => m.rows)).toEqual([expect.objectContaining({ kind: 'order', ref: f.orderId, state: 'paid', amountCents: -CHARACTERIZED_CARD_TOTAL_CENTS })])
  })

  it('every repeat or alternate request after the card payment creates no second charge and no claim', async () => {
    const f = await campFamily('card')
    await payCheckout(f.signed.checkoutUrl)
    const paymentId = new URL(f.signed.checkoutUrl!).searchParams.get('id')!
    const settled = await businessSnapshot()
    await expect(as(f.dave)('orders.payByCard', { orderId: f.orderId })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'nothing_owed' } })
    await expect(as(f.dave)('events.payBalance', { registrationId: f.ids[0] })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    await expect(as(f.dave)('events.payBalance', { registrationId: f.ids[1] })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    await expect(as(f.dave)('events.checkout', { registrationId: f.ids[0] })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'not_payable' } })
    await expect(as(f.dave)('orders.markSent', { orderId: f.orderId, method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    await expect(as(f.dave)('events.markSent', { registrationId: f.ids[0], method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    expect(await businessSnapshot()).toBe(settled)
    await payCheckout(f.signed.checkoutUrl)
    await applyProcessorEvent(db, 'evt_camp_repeat_1', { type: 'checkout.completed', paymentId, paymentIntentId: `pi_dev_${paymentId}`, card: null }, 'stripe')
    expect(await businessSnapshot()).toBe(settled)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM payments WHERE order_id = $1 AND status = 'succeeded'`, [f.orderId]))[0].n).toBe(2)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM event_registrations WHERE order_id = $1 AND sent_at IS NOT NULL`, [f.orderId]))[0].n).toBe(0)
  })
})

describe('3-day family camp with an open “You paid” claim: one order status on every surface, and nothing pays or claims twice', () => {
  it('with the claim open: no Pay in To do, the same tag on all three days for both kids, the same claim on both registrations, and the coach sees one claim card', async () => {
    const f = await campFamily('venmo')
    const open = await surfaces(f)
    expect(payCards(open.todo, f.ids)).toHaveLength(1)
    expect(open.details.every((d) => d.howToPay?.canMarkSent === true && d.howToPay.sent === null)).toBe(true)
    await as(f.dave)('orders.markSent', { orderId: f.orderId, method: 'venmo' })
    const claimed = await surfaces(f)
    expect(payCards(claimed.todo, f.ids)).toEqual([])
    expect(claimed.days).toHaveLength(6)
    expect(new Set(claimed.days.map((d) => d.link.dayId)).size).toBe(3)
    expect(new Set(claimed.days.map((d) => JSON.stringify([d.pay, d.status]))).size).toBe(1)
    expect(claimed.details.map((d) => [d.registration.status, d.registration.paymentStatus, d.registration.payMethod])).toEqual([['confirmed', 'due', 'venmo'], ['confirmed', 'due', 'venmo']])
    for (const d of claimed.details) {
      expect(d.payByCard).toBeNull()
      expect(d.howToPay).toMatchObject({ canMarkSent: false, payNow: false, sent: expect.objectContaining({ method: 'venmo', amountCents: 24000 }) })
    }
    expect(claimed.details.map((d) => d.order?.totalCents)).toEqual([48000, 48000])
    expect(claimed.days.map((d) => d.pay)).toEqual(Array(6).fill({ key: 'sent', label: OPEN_CLAIM_LABEL }))
    expect(claimed.details.map((d) => d.orderStatus)).toEqual(Array(2).fill({ ref: f.orderId, scope: 'order', side: 'pay', state: 'sent', held: false, method: 'venmo', amountCents: 48000, person: 'Alex', label: OPEN_CLAIM_LABEL }))
    expect((await ledgerOf(f)).pending).toEqual([expect.objectContaining({ kind: 'order', ref: f.orderId, side: 'pay', state: 'sent', amountCents: -48000, label: OPEN_CLAIM_LABEL, method: 'venmo' })])
    expect(claimed.coachTodo.cards.filter((c) => c.kind === 'claim')).toEqual([expect.objectContaining({ id: `claim:${f.orderId}`, actions: [expect.objectContaining({ label: 'Got it' }), expect.objectContaining({ label: 'Remind', command: 'money.remind', input: { orderId: f.orderId } })] })])
  })

  it('every repeat or alternate request while the claim is open creates no card page, no second claim and no second notice, whatever the retry itself answers', async () => {
    const f = await campFamily('venmo')
    await as(f.dave)('orders.markSent', { orderId: f.orderId, method: 'venmo' })
    const claimOf = () => db.query(`SELECT sent_method, sent_at, sent_cents FROM event_registrations WHERE order_id = $1 ORDER BY order_position`, [f.orderId])
    const notices = () => db.query(`SELECT id, dedupe_key FROM notifications WHERE kind = 'payment.sent' ORDER BY id`)
    const claim = JSON.stringify(await claimOf())
    const sent = JSON.stringify(await notices())
    const settled = await businessSnapshot()
    await expect(as(f.dave)('orders.payByCard', { orderId: f.orderId })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'claim_pending' } })
    await expect(as(f.dave)('events.payBalance', { registrationId: f.ids[0] })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
    await expect(as(f.dave)('events.payBalance', { registrationId: f.ids[1] })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
    await expect(as(f.dave)('events.checkout', { registrationId: f.ids[0] })).rejects.toMatchObject({ details: { reason: 'not_payable' } })
    expect(await businessSnapshot()).toBe(settled)
    await attempt(as(f.dave)('orders.markSent', { orderId: f.orderId, method: 'venmo' }))
    await attempt(as(f.dave)('events.markSent', { registrationId: f.ids[1], method: 'venmo' }))
    await attempt(as(f.dave)('events.markSent', { registrationId: f.ids[0], method: 'zelle' }))
    expect(JSON.stringify(await claimOf())).toBe(claim)
    expect(JSON.stringify(await notices())).toBe(sent)
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM payments WHERE order_id = $1`, [f.orderId]))[0].n).toBe(0)
    expect(await businessSnapshot()).toBe(settled)
  })

  it('the coach’s Got it settles both registrations at once and every surface then reads paid with no Pay', async () => {
    const f = await campFamily('venmo')
    await as(f.dave)('orders.markSent', { orderId: f.orderId, method: 'venmo' })
    await as(f.coach)('orders.markPaid', { orderId: f.orderId, method: 'venmo' })
    const done = await surfaces(f)
    expect(payCards(done.todo, f.ids)).toEqual([])
    expect(done.days).toHaveLength(6)
    expect(new Set(done.days.map((d) => d.link.dayId)).size).toBe(3)
    expect(done.days.every((d) => d.pay?.key === 'paid')).toBe(true)
    expect(done.details.map((d) => d.registration.paymentStatus)).toEqual(['paid_external', 'paid_external'])
    expect(done.coachTodo.cards.filter((c) => c.kind === 'claim')).toEqual([])
    await expect(as(f.dave)('orders.payByCard', { orderId: f.orderId })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
  })
})

describe('each calendar day entry opens the same registration detail: there is no per-day payment page', () => {
  type Item = Awaited<ReturnType<typeof surfaces>>['days'][number]
  const byKid = (days: Item[]) => {
    const map = new Map<string, Item[]>()
    for (const d of days) map.set(d.link.registrationId!, [...(map.get(d.link.registrationId!) ?? []), d])
    return map
  }

  async function trace(f: Family) {
    const { days } = await surfaces(f)
    const kids = byKid(days)
    expect([...kids.keys()].sort()).toEqual([...f.ids].sort())
    const dayIds = [...new Set(days.map((d) => d.link.dayId))]
    expect(dayIds).toHaveLength(3)
    for (const id of f.ids) {
      const own = kids.get(id)!
      expect(own.map((d) => d.link.dayId).sort()).toEqual([...dayIds].sort())
      expect(own.every((d) => d.path === `/r/${id}` && d.link.eventId !== null && d.link.bookingId === null && d.link.sessionId === null)).toBe(true)
    }
    const details = await Promise.all(days.map((d) => as(f.dave)('events.registration', { registrationId: d.link.registrationId! })))
    return { days, kids, dayIds, details }
  }

  it('card paid (card fee total is the current behavior): six entries, three days with both kids on each, every entry reads one of two registration details, none offers Pay or a claim', async () => {
    const f = await campFamily('card')
    await payCheckout(f.signed.checkoutUrl)
    const t = await trace(f)
    expect(t.days).toHaveLength(6)
    for (const dayId of t.dayIds) expect(t.days.filter((d) => d.link.dayId === dayId).map((d) => d.link.registrationId).sort()).toEqual([...f.ids].sort())
    expect(new Set(t.days.map((d) => d.path)).size).toBe(2)
    expect(t.details.map((d) => d.registration.id)).toEqual(t.days.map((d) => d.link.registrationId))
    for (const d of t.details) {
      expect(d.days.map((x) => x.id).sort()).toEqual([...t.dayIds].sort())
      expect(d.registration).toMatchObject({ status: 'confirmed', paymentStatus: 'paid', payMethod: 'card' })
      expect(d.payByCard).toBeNull()
      expect(d.howToPay).toBeNull()
      expect(d.order?.totalCents).toBe(CHARACTERIZED_CARD_TOTAL_CENTS)
    }
    const settled = await businessSnapshot()
    for (const d of t.days) {
      await expect(as(f.dave)('events.payBalance', { registrationId: d.link.registrationId! })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
      await expect(as(f.dave)('events.markSent', { registrationId: d.link.registrationId!, method: 'venmo' })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    }
    await expect(as(f.dave)('orders.payByCard', { orderId: f.orderId })).rejects.toMatchObject({ details: { reason: 'nothing_owed' } })
    expect(await businessSnapshot()).toBe(settled)
  })

  it('open claim: every one of the six entries opens a detail that shows the claim and no Pay, and repeating from any entry changes no business row', async () => {
    const f = await campFamily('venmo')
    await as(f.dave)('orders.markSent', { orderId: f.orderId, method: 'venmo' })
    const t = await trace(f)
    expect(t.details).toHaveLength(6)
    for (const d of t.details) {
      expect(d.days.map((x) => x.id).sort()).toEqual([...t.dayIds].sort())
      expect(d.registration).toMatchObject({ status: 'confirmed', paymentStatus: 'due', payMethod: 'venmo' })
      expect(d.payByCard).toBeNull()
      expect(d.howToPay).toMatchObject({ canMarkSent: false, payNow: false, sent: expect.objectContaining({ method: 'venmo' }) })
      expect(d.order?.totalCents).toBe(48000)
    }
    const settled = await businessSnapshot()
    for (const d of t.days) {
      await expect(as(f.dave)('events.payBalance', { registrationId: d.link.registrationId! })).rejects.toMatchObject({ details: { reason: 'claim_pending' } })
      await expect(as(f.dave)('events.checkout', { registrationId: d.link.registrationId! })).rejects.toMatchObject({ details: { reason: 'not_payable' } })
      await attempt(as(f.dave)('events.markSent', { registrationId: d.link.registrationId!, method: 'venmo' }))
    }
    expect(await businessSnapshot()).toBe(settled)
  })

  it('one open claim reads the same on all six Calendar entries, both registration details and the Money row, with the whole-order amount', async () => {
    const f = await campFamily('venmo')
    await as(f.dave)('orders.markSent', { orderId: f.orderId, method: 'venmo' })
    const t = await trace(f)
    const ledger = await ledgerOf(f)
    const labels = [...t.days.map((d) => d.pay?.label), ...t.details.map((d) => d.orderStatus?.label), ...ledger.pending.map((r) => r.label)]
    expect(labels).toHaveLength(6 + 6 + 1)
    expect(new Set(labels)).toEqual(new Set([OPEN_CLAIM_LABEL]))
    expect(t.details.every((d) => d.howToPay?.sent !== null && d.howToPay?.sent !== undefined)).toBe(true)
  })
})
