import { quoteAsk, repeatSessions } from '../bookings/family'
import { isPerLesson } from '../bookings/payment-scope'
import { isoDate } from '../../schemas'
import { z } from 'zod'
import { closeCheckouts } from './core'
import { processingFeeCents } from '@/lib/fees'
import { PAY_COPY, CLAIMS_COPY, FEE_COPY, formatMoney, nameList, PAY_METHOD_LABELS  } from '@/lib/format'
import { PAY_METHODS, SENT_METHODS } from '@/lib/pay-methods'
import { command } from '../../commands/define'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import type { Actor } from '../users/accounts'
import { listFamily, requireManagedPlayer } from '../users/players'
import { markPaidExternally, requireBooking } from '../bookings/engine'
import { OWED_AMOUNT_SQL } from '../bookings/owed'
import { bookingPath } from '../bookings/links'
import { bookingOrderBalanceUrl, lockBookingOrder, markBookingOrderSent } from '../bookings/orders'
import { bookingNotReceived } from '../bookings/sent'
import { requireSession } from '../schedule/sessions'
import { requirePerms } from '../events/commands'
import { registrationPath } from '../events/links'
import { registrationOrderBalanceUrl } from '../events/checkout'
import { getRegistration, settleOutside } from '../events/registrations'
import { markRegistrationOrderSent, registrationNotReceived } from '../events/sent'
import { listOptions } from '../events/views'
import { getEventRow, refuseUnfinishedPricing } from '../events/events'
import { enqueue } from '../notifications/outbox'
import { letGoHeldBooking } from '../bookings/engine'
import { letGoHeldRegistration } from '../events/registrations'
import { runEffects } from './settlement'
import { HOLD_COPY } from '@/lib/format'
import { getOrder, MAX_ORDER_PLAYERS, orderItems, orderSummary, playersText, type OrderRow } from './orders'
import { orderPaymentSnapshot, REGISTRATION_OUTSIDE_CENTS_SQL } from './order-payment-snapshot'

async function checkLedgerSnapshot(t: Db, order: OrderRow, ids: string[], expected: string | undefined): Promise<void> {
  if (expected === undefined) return
  if (order.kind === 'event') await t.query(`SELECT id FROM payments WHERE registration_id = ANY($1::text[]) ORDER BY id FOR UPDATE`, [ids])
  const amounts = order.kind === 'booking'
    ? await t.query<{ id: string; cents: number }>(`SELECT b.id, ${OWED_AMOUNT_SQL} AS cents FROM bookings b WHERE b.id = ANY($1::text[])`, [ids])
    : await t.query<{ id: string; cents: number }>(`SELECT r.id, ${REGISTRATION_OUTSIDE_CENTS_SQL} AS cents FROM event_registrations r WHERE r.id = ANY($1::text[])`, [ids])
  const current = orderPaymentSnapshot(order.id, amounts.reduce((sum, row) => sum + row.cents, 0), amounts.map((row) => row.id))
  if (current !== expected) throw fail.conflict('This order changed. Refresh Money and check the new total before confirming.', { reason: 'order_payment_changed' })
}

async function lockRegistrationOrder(t: Db, orderId: string): Promise<void> {
  const events = await t.query<{ eventId: string }>(`SELECT DISTINCT event_id AS "eventId" FROM event_registrations WHERE order_id = $1 ORDER BY event_id`, [orderId])
  for (const { eventId } of events) await getEventRow(t, eventId, { forUpdate: true })
  await t.query(`SELECT id FROM event_registrations WHERE order_id = $1 ORDER BY order_position, created_at, id FOR UPDATE`, [orderId])
}

async function requirePayer(db: Db, actor: Actor, orderId: string): Promise<OrderRow> {
  const order = await getOrder(db, orderId)
  if (!order || order.payerUserId !== actor.userId) throw fail.notFound('Booking')
  return order
}

async function requireOrderManager(db: Db, actor: Actor, orderId: string): Promise<OrderRow> {
  const order = await getOrder(db, orderId)
  if (!order) throw fail.notFound('Booking')
  if (order.kind === 'booking') {
    if (actor.providerId !== order.providerId) throw fail.notFound('Booking')
  } else {
    const first = await maybeOne<{ eventId: string }>(db, `SELECT event_id AS "eventId" FROM event_registrations WHERE order_id = $1 LIMIT 1`, [orderId])
    if (!first) throw fail.notFound('Sign-up')
    await requirePerms(db, actor, first.eventId, 'canManageMoney')
  }
  return order
}

async function orderPage(db: Db, order: OrderRow): Promise<{ order: Awaited<ReturnType<typeof orderSummary>>; manageUrl: string }> {
  const [first] = await orderItems(db, order)
  return { order: await orderSummary(db, order.id), manageUrl: order.kind === 'booking' ? bookingPath(first.id) : registrationPath(first.id) }
}

async function tellGotIt(t: Db, order: OrderRow, claimed: { name: string; cents: number; method: string | null }[], title: string, coach: string, link: string): Promise<void> {
  const methods = [...new Set(claimed.map((c) => c.method).filter((m): m is string => Boolean(m && m !== 'card')))]
  if (!claimed.length || !methods.length) return
  const total = claimed.reduce((n, c) => n + c.cents, 0)
  await enqueue(t, {
    userId: order.payerUserId, kind: 'payment.received', title: `Payment received: ${title}`, link, dedupeKey: `order.got:${order.id}:${Date.now()}`,
    body: CLAIMS_COPY.gotIt.replace('{coach}', coach.trim().split(/\s+/)[0] || coach).replace('{amount}', formatMoney(total))
      .replace('{method}', methods.map((m) => PAY_METHOD_LABELS[m as 'venmo']).join(' and ')).replace('{what}', `${playersText(claimed.map((c) => c.name))}’s ${title}`),
  })
}

export const orderCommands = {
  'orders.quote': command({
    summary: 'Quote the selected players and card fees before booking. Same-session group payments share a fee; private lessons and paid hitting calculate fees separately for each lesson.',
    access: 'public',
    mutates: false,
    input: z.object({
      sessionId: z.string().optional(), eventId: z.string().optional(),
      playerIds: z.array(z.string()).max(MAX_ORDER_PLAYERS).optional(),
      entries: z.array(z.object({ playerId: z.string(), optionId: z.string() })).max(MAX_ORDER_PLAYERS).optional(),
      method: z.enum(PAY_METHODS).nullish(),
      repeat: z.object({ untilDate: isoDate }).nullish(),
    }),
    run: async ({ actor, db }, input) => {
      const family = actor ? await listFamily(db, actor) : []
      let perKid: Awaited<ReturnType<typeof quoteAsk>> | null = null
      const nameOf = (id: string) => family.find((p) => p.id === id)?.displayName.trim().split(/\s+/)[0] ?? ''
      let lines: { name: string; cents: number }[]
      let lessonFees: number | null = null
      if (input.sessionId) {
        const session = await requireSession(db, input.sessionId)
        const ids = input.playerIds?.length ? input.playerIds : [null]
        lines = ids.map((id) => ({ name: id ? nameOf(id) : '', cents: session.priceCents }))
        const separate = isPerLesson(session)
        if (separate) lessonFees = ids.length * processingFeeCents(session.priceCents)
        if (actor && input.playerIds?.length) {
          const players = await Promise.all(input.playerIds.map((id) => requireManagedPlayer(db, actor, id)))
          perKid = await quoteAsk(db, session, players, input.repeat ? await repeatSessions(db, session, input.repeat.untilDate) : null)
          lines = perKid.players.filter((p) => p.lessons > 0).map((p) => ({ name: nameOf(p.playerId), cents: separate
            ? perKid!.pricesByPlayer.get(p.playerId)!.reduce((n, cents) => n + cents, 0) : session.priceCents * p.lessons }))
          if (separate) lessonFees = [...perKid.pricesByPlayer.values()].flat().reduce((fee, cents) => fee + processingFeeCents(cents), 0)
        }
      } else if (input.eventId) {
        const event = await getEventRow(db, input.eventId)
        if (!event) throw fail.notFound('Event')
        refuseUnfinishedPricing(event)
        const options = await listOptions(db, event)
        const entries = input.entries?.length ? input.entries : []
        if (!entries.length) throw fail.badRequest('Pick who’s playing.', { reason: 'players_required', field: 'entries' })
        lines = entries.map((e) => ({ name: nameOf(e.playerId), cents: options.find((o) => o.id === e.optionId)?.currentPriceCents ?? 0 }))
      } else {
        throw fail.badRequest('Pick a time or a camp.', { reason: 'target_required' })
      }
      const price = lines.reduce((n, l) => n + l.cents, 0)
      const fee = input.method === 'card' ? lessonFees ?? processingFeeCents(price) : 0
      const named = lines.every((l) => l.name)
      return {
        playersText: named ? nameList(lines.map((l) => l.name)) : '',
        lines: named ? lines.map((l) => ({ label: l.name, amountText: formatMoney(l.cents) })) : [],
        feeText: fee ? `${FEE_COPY.processingFee} ${formatMoney(fee)}` : null,
        totalText: formatMoney(price + fee), totalCents: price + fee,
        players: perKid?.players ?? [], ask: perKid?.ask ?? null, notes: perKid?.notes ?? [], repeatText: perKid?.repeatText ?? null,
      }
    },
  }),

  'orders.markSent': command({
    summary: 'Tell the coach you sent the total for several players at once by Venmo or Zelle (one “I’ve sent it”).',
    access: 'user',
    mutates: true,
    input: z.object({ orderId: z.string(), method: z.enum(SENT_METHODS) }),
    run: async ({ actor, db }, { orderId, method }) => {
      const order = await requirePayer(db, actor, orderId)
      await tx((t) => (order.kind === 'booking' ? markBookingOrderSent(t, order, method) : markRegistrationOrderSent(t, order.id, method)))
      await closeCheckouts(db, { orderId })
      return orderPage(db, order)
    },
  }),

  'orders.markPaid': command({
    summary: 'Mark several players paid at once after the family pays outside the app. Money supplies ledgerSnapshot to require the displayed total and exact owing members to match under lock before settling.',
    access: 'user',
    mutates: true,
    input: z.strictObject({ orderId: z.string(), method: z.enum(['cash', 'venmo', 'zelle']).nullish(), ledgerSnapshot: z.string().regex(/^[a-f0-9]{64}$/).optional() }),
    run: async ({ actor, db }, { orderId, method, ledgerSnapshot }) => {
      const order = await requireOrderManager(db, actor, orderId)
      await tx(async (t) => {
        const claimed: { name: string; cents: number; method: string | null }[] = []
        if (order.kind === 'booking') {
          const { bookings } = await lockBookingOrder(t, orderId, { allSessions: ledgerSnapshot !== undefined })
          const owing = bookings.filter((b) => ['due', 'failed', 'charging'].includes(b.paymentStatus) && ['confirmed', 'attended', 'late_cancelled', 'no_show'].includes(b.status))
          await checkLedgerSnapshot(t, order, owing.map((b) => b.id), ledgerSnapshot)
          if (!owing.length) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
          for (const b of owing) {
            const claim = await maybeOne<{ cents: number; method: string | null }>(t, `SELECT sent_cents AS cents, sent_method AS method FROM bookings WHERE id = $1 AND sent_at IS NOT NULL`, [b.id])
            await markPaidExternally(t, order.providerId, b.id, method ?? null, true)
            if (claim) claimed.push({ name: b.playerName, cents: claim.cents, method: method ?? claim.method })
          }
          const session = await requireSession(t, owing[0].sessionId)
          await tellGotIt(t, order, claimed, session.title, session.providerName, bookingPath(owing[0].id))
        } else {
          if (ledgerSnapshot !== undefined) await lockRegistrationOrder(t, orderId)
          const items = (await orderItems(t, order)).filter((i) => i.status === 'confirmed' && ['due', 'failed'].includes(i.paymentStatus))
          await checkLedgerSnapshot(t, order, items.map((i) => i.id), ledgerSnapshot)
          if (!items.length) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
          for (const i of items) {
            const claim = await maybeOne<{ cents: number; method: string | null }>(t, `SELECT sent_cents AS cents, sent_method AS method FROM event_registrations WHERE id = $1 AND sent_at IS NOT NULL`, [i.id])
            await settleOutside(t, i.id, 'paid', method ?? null, true)
            if (claim) claimed.push({ name: i.playerName, cents: claim.cents, method: method ?? claim.method })
          }
          const reg = (await getRegistration(t, items[0].id))!
          const event = (await getEventRow(t, reg.eventId))!
          await tellGotIt(t, order, claimed, event.title, event.creatorName, registrationPath(reg.id))
        }
      })
      await closeCheckouts(db, { orderId })
      return orderPage(db, order)
    },
  }),

  'orders.notReceived': command({
    summary: 'Tell a family the Venmo or Zelle total they sent for several players hasn’t arrived (one answer for all of them).',
    access: 'user',
    mutates: true,
    input: z.object({ orderId: z.string() }),
    run: async ({ actor, db }, { orderId }) => {
      const order = await requireOrderManager(db, actor, orderId)
      const cleared = await tx(async (t) => {
        const items = (await orderItems(t, order)).filter((i) => i.sentAt)
        if (!items.length) throw fail.conflict('They haven’t said they sent it.', { reason: 'not_sent' })
        let total = 0
        for (const i of items) {
          const cents = (await maybeOne<{ cents: number }>(t, `SELECT sent_cents AS cents FROM ${order.kind === 'booking' ? 'bookings' : 'event_registrations'} WHERE id = $1`, [i.id]))?.cents ?? 0
          total += cents
          if (order.kind === 'booking') await bookingNotReceived(t, order.providerId, i.id, true)
          else await registrationNotReceived(t, i.id, true)
        }
        const target = order.kind === 'booking' ? await requireBooking(t, items[0].id) : null
        const reg = order.kind === 'event' ? await getRegistration(t, items[0].id) : null
        const title = target ? (await requireSession(t, target.sessionId)).title : (await getEventRow(t, reg!.eventId))!.title
        const coach = target ? (await requireSession(t, target.sessionId)).providerName : (await getEventRow(t, reg!.eventId))!.creatorName
        await enqueue(t, {
          userId: order.payerUserId, kind: 'payment.not_received', title: `${coach.trim().split(/\s+/)[0]} hasn’t got your payment yet`,
          body: `${title} · ${playersText(items.map((i) => i.playerName))} · ${formatMoney(total)}. Check that it went to ${coach}, or pay another way.`,
          link: target ? bookingPath(target.id) : registrationPath(reg!.id), dedupeKey: `order.not_received:${order.id}:${Date.now()}`,
        })
        return items.map((i) => i.playerName)
      })
      await closeCheckouts(db, { orderId })
      return { ...(await orderPage(db, order)), message: PAY_COPY.notReceivedDone.replace('{player}', playersText(cleared)) }
    },
  }),

  'checkout.letGo': command({
    summary: 'You started paying by card but stopped: let the held spot go now instead of waiting for the hold to run out. Frees every spot held in the same checkout.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ bookingId: z.string().optional(), registrationId: z.string().optional() })
      .refine((v) => Boolean(v.bookingId) !== Boolean(v.registrationId), 'Send bookingId or registrationId.'),
    run: async ({ actor, db }, { bookingId, registrationId }) => {
      const effects = await tx((t) => (bookingId ? letGoHeldBooking(t, actor.userId, bookingId) : letGoHeldRegistration(t, actor.userId, registrationId!)))
      await runEffects(db, effects)
      return { released: true, message: HOLD_COPY.letGoDone }
    },
  }),

  'orders.payByCard': command({
    summary: 'Pay what’s still owed for several players by card in one checkout.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ orderId: z.string() }),
    run: async ({ actor, db }, { orderId }) => {
      const order = await requirePayer(db, actor, orderId)
      return { checkoutUrl: order.kind === 'booking' ? await bookingOrderBalanceUrl(db, order) : await registrationOrderBalanceUrl(db, order.id) }
    },
  }),
}
