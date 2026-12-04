import { CLAIMS_COPY, formatMoney, ORDER_COPY, PAY_METHOD_LABELS  } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import { collectionOf, type PayMethod, type SentMethod } from '@/lib/pay-methods'
import { maybeOne, tx, type Db } from '../../db'
import { AppError, fail } from '../../errors'
import { enqueue } from '../notifications/outbox'
import { createCheckoutPayment, expireCheckouts, openCheckout } from '../payments/core'
import { refuseWhileCheckoutPending } from './pending-checkout'
import { cancelOrderCheckouts, createOrder, feeShares, findOrder, getOrder, orderHasOpenClaim, orderIsPayLater, playersText, reshareOrder, reuseGroup, type OrderRow } from '../payments/orders'
import { getPayee, checkSentMethod } from '../payments/direct'
import { returnUrl } from '../../return-url'
import type { Player } from '../users/players'
import { requireSession, type SessionView } from '../schedule/sessions'
import { lockSession, placeBooking, requireBooking, tellBooked, type Booking } from './engine'
import { bookingPath } from './links'
import { getOwed, type OwedBooking } from './owed'
import { SEAT_SQL } from './status'

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name
const when = (s: SessionView) => formatDateTime(s.startsAt, s.timezone)

async function orderBookings(db: Db, orderId: string): Promise<Booking[]> {
  const ids = await db.query<{ id: string }>(`SELECT id FROM bookings WHERE order_id = $1 ORDER BY order_position, created_at, id`, [orderId])
  return Promise.all(ids.map((r) => requireBooking(db, r.id)))
}

async function spotsLeft(t: Db, session: SessionView): Promise<number> {
  const [{ n }] = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings b WHERE b.session_id = $1 AND b.status IN ${SEAT_SQL}`, [session.id])
  return Math.max(0, session.capacity - n)
}

function notEnoughSpots(left: number): AppError {
  const text = left <= 0 ? ORDER_COPY.noneLeft : left === 1 ? ORDER_COPY.notEnoughSpotsOne : ORDER_COPY.notEnoughSpots.replace('{n}', String(left))
  return fail.conflict(text, { reason: 'not_enough_spots', spotsLeft: left })
}

export interface PlacedOrder { orderId: string; bookings: Booking[]; paymentIds: string[]; message: string }

export async function placeBookingOrder(t: Db, input: { session: SessionView; players: Player[]; bookedByUserId: string; method: PayMethod | null; requestId: string }): Promise<PlacedOrder> {
  const { session, players, bookedByUserId } = input
  const existing = await findOrder(t, bookedByUserId, input.requestId)
  if (existing) {
    const bookings = await orderBookings(t, existing.id)
    const pending = await t.query<{ id: string }>(`SELECT id FROM payments WHERE order_id = $1 AND status = 'pending' AND mode = 'checkout' ORDER BY created_at, id`, [existing.id])
    return { orderId: existing.id, bookings, paymentIds: pending.map((p) => p.id), message: messageFor(bookings, session) }
  }
  const left = await spotsLeft(t, session)
  if (left < players.length) throw notEnoughSpots(left)
  const card = input.method === 'card' && session.priceCents > 0
  const shares = card ? feeShares(players.map(() => session.priceCents)) : players.map(() => 0)
  const orderId = await createOrder(t, { payerUserId: bookedByUserId, providerId: session.providerId, kind: 'booking', requestId: input.requestId, payMethod: input.method })
  const bookings: Booking[] = []
  const paymentIds: string[] = []
  for (const [i, player] of players.entries()) {
    let placed
    try {
      placed = await placeBooking(t, { session, player, bookedByUserId, useCredit: false, method: input.method, quiet: true, order: { id: orderId, feeShareCents: shares[i], position: i } })
    } catch (error) {
      if (error instanceof AppError) {
        throw new AppError(error.code, ORDER_COPY.notEligible.replace('{name}', firstName(player.displayName)).replace('{reason}', error.message), { ...(error.details as object), playerId: player.id })
      }
      throw error
    }
    if (placed.booking.orderId !== orderId) throw fail.conflict(ORDER_COPY.alreadyBooked.replace('{name}', firstName(player.displayName)), { reason: 'already_booked', playerId: player.id })
    if (placed.booking.status === 'waitlisted') throw notEnoughSpots(await spotsLeft(t, session))
    if (placed.booking.status === 'requested') {
      throw fail.conflict(ORDER_COPY.needsApproval.replaceAll('{name}', firstName(player.displayName)).replace('{coach}', firstName(session.providerName)), { reason: 'needs_approval', playerId: player.id })
    }
    bookings.push(placed.booking)
    if (placed.paymentId) paymentIds.push(placed.paymentId)
  }
  if (bookings.every((b) => b.status === 'confirmed')) await tellBooked(t, session, bookings)
  return { orderId, bookings, paymentIds, message: messageFor(bookings, session) }
}

function messageFor(bookings: Booking[], session: SessionView): string {
  const names = playersText(bookings.map((b) => b.playerName))
  if (bookings.every((b) => b.status === 'confirmed')) return ORDER_COPY.bookedTitle.replace('{title}', session.title) + ` · ${names}.`
  return collectionOf(bookings[0]) === 'card_now' ? 'Complete payment to confirm your spots.' : 'Save a card to confirm. You’ll be charged later.'
}

const MIN_CHECKOUT_MS = 31 * 60_000
const MAX_CHECKOUT_MS = 23 * 3_600_000

export async function bookingOrderCheckoutUrl(db: Db, orderId: string): Promise<string> {
  const stale: string[] = []
  const { bookings, ids } = await tx(async (t) => {
    const locked = (await lockBookingOrder(t, orderId)).bookings.filter((b) => ['held', 'offered', 'invited'].includes(b.status) && b.paymentStatus === 'due')
    if (!locked.length) throw fail.conflict('These spots can no longer be paid.', { reason: 'not_payable' })
    const now = collectionOf(locked[0]) === 'card_now'
    const kept = await reuseGroup(t, orderId, locked.map((b) => ({ id: b.id, amountCents: now ? b.priceCents : 0, feeCents: now ? b.feeShareCents ?? 0 : 0 })), 'booking_id')
    if (kept) return { bookings: locked, ids: kept }
    stale.push(...await cancelOrderCheckouts(t, orderId))
    await reshareOrder(t, orderId)
    const fresh = await orderBookings(t, orderId)
    const out: string[] = []
    for (const b of locked) {
      const share = fresh.find((f) => f.id === b.id)?.feeShareCents ?? 0
      out.push(await createCheckoutPayment(t, {
        providerId: b.providerId, payerUserId: b.bookedByUserId, bookingId: b.id, orderId,
        purpose: now ? 'booking' : 'card_setup', amountCents: now ? b.priceCents : 0, ...(now ? { processingFeeCents: share } : {}),
      }))
    }
    return { bookings: locked, ids: out }
  })
  if (stale.length) await expireCheckouts(stale)
  const session = await requireSession(db, bookings[0].sessionId)
  const now = collectionOf(bookings[0]) === 'card_now'
  const deadline = (bookings[0].holdExpiresAt ?? bookings[0].offerExpiresAt ?? new Date()).getTime()
  const names = playersText(bookings.map((b) => b.playerName))
  return openCheckout(db, ids[0], {
    description: now ? `${session.title} · ${when(session)} · ${names}` : `Save your card for ${session.title} · ${names}. Nothing is charged now.`,
    successUrl: returnUrl(`${bookingPath(bookings[0].id)}&${now ? 'paid' : 'saved'}=1`, now ? 'paid' : 'card_saved'),
    cancelUrl: returnUrl(`/s/${session.id}`, 'cancelled'),
    expiresAt: new Date(Math.min(Date.now() + MAX_CHECKOUT_MS, Math.max(Date.now() + MIN_CHECKOUT_MS, deadline))),
    items: bookings.map((b, i) => ({ paymentId: ids[i], name: `${session.title} · ${b.playerName}` })),
  })
}

export async function bookingOrderBalanceUrl(db: Db, order: OrderRow): Promise<string> {
  const { ids, owing } = await tx(async (t) => {
    const { bookings } = await lockBookingOrder(t, order.id)
    const owing: { b: Booking; owed: OwedBooking }[] = []
    const claimed: string[] = []
    for (const b of bookings) {
      const owed = await getOwed(t, b.id)
      if (owed && !owed.sentAt) owing.push({ b, owed })
      else if (owed) claimed.push(owed.providerName)
    }
    const waiting = (coach: string) => fail.conflict(CLAIMS_COPY.waitingConfirm.replaceAll('{coach}', coach.trim().split(/\s+/)[0]), { reason: 'claim_pending' })
    if (!owing.length && claimed.length) throw waiting(claimed[0])
    if (!(await orderIsPayLater(t, order.id)) && (claimed.length || (await orderHasOpenClaim(t, 'bookings', order.id)))) throw waiting(claimed[0] ?? owing[0]?.owed.providerName ?? '')
    if (!owing.length) throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
    if (owing.some((o) => !o.owed.canPayByCard)) throw fail.conflict(`${owing[0].owed.providerName} doesn’t take cards. Pay them another way.`, { reason: 'coach_cannot_take_cards' })
    const shares = feeShares(owing.map((o) => o.owed.amountCents))
    await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE booking_id = ANY($1) AND status = 'pending' AND mode = 'checkout'`, [owing.map((o) => o.b.id)])
    const out: string[] = []
    for (const [i, o] of owing.entries()) {
      out.push(await createCheckoutPayment(t, { providerId: o.owed.providerId, payerUserId: o.owed.bookedByUserId, bookingId: o.b.id, orderId: order.id, purpose: 'booking', amountCents: o.owed.amountCents, processingFeeCents: shares[i] }))
    }
    return { ids: out, owing }
  })
  const names = playersText(owing.map((o) => o.b.playerName))
  return openCheckout(db, ids[0], {
    description: `${owing[0].owed.sessionTitle} · ${formatDateTime(owing[0].owed.startsAt, owing[0].owed.timezone)} · ${names}`,
    successUrl: returnUrl(`${bookingPath(owing[0].b.id)}&paid=1`, 'paid'),
    cancelUrl: returnUrl(bookingPath(owing[0].b.id), 'cancelled'),
    expiresAt: new Date(Date.now() + MAX_CHECKOUT_MS),
    items: owing.map((o, i) => ({ paymentId: ids[i], name: `${o.owed.sessionTitle} · ${o.b.playerName}` })),
  })
}

export async function markBookingOrderSent(t: Db, order: OrderRow, method: SentMethod): Promise<void> {
  await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [order.providerId])
  const { bookings } = await lockBookingOrder(t, order.id)
  const owing: { b: Booking; owed: OwedBooking }[] = []
  for (const b of bookings) {
    const owed = await getOwed(t, b.id)
    if (owed && !owed.sentAt) owing.push({ b, owed })
  }
  if (!owing.length) {
    if (bookings.some((b) => ['due', 'failed'].includes(b.paymentStatus))) return
    throw fail.conflict('This is already paid.', { reason: 'nothing_owed' })
  }
  await refuseWhileCheckoutPending(t, { bookingIds: bookings.map((b) => b.id), orderId: order.id })
  const payee = await getPayee(t, order.providerId)
  checkSentMethod(payee, owing[0].owed.acceptedMethods, method)
  const [{ at }] = await t.query<{ at: Date }>(`SELECT clock_timestamp() AS at`)
  for (const o of owing) {
    await t.query(`UPDATE bookings SET sent_method = $2, sent_at = $4, sent_cents = $3, not_received_at = NULL, updated_at = now() WHERE id = $1`, [o.b.id, method, o.owed.amountCents, at])
  }
  const total = owing.reduce((n, o) => n + o.owed.amountCents, 0)
  const payer = (await maybeOne<{ name: string }>(t, `SELECT display_name AS name FROM users WHERE id = $1`, [order.payerUserId]))?.name ?? ''
  await enqueue(t, {
    userId: payee.userId, kind: 'payment.sent',
    title: ORDER_COPY.sentTitle.replace('{payer}', payer).replace('{amount}', formatMoney(total)).replace('{method}', PAY_METHOD_LABELS[method]).replace('{players}', playersText(owing.map((o) => o.b.playerName))),
    body: ORDER_COPY.sentBody.replace('{title}', `${owing[0].owed.sessionTitle}, ${formatDateTime(owing[0].owed.startsAt, owing[0].owed.timezone, { hour: undefined, minute: undefined })}`).replace('{method}', PAY_METHOD_LABELS[method]),
    link: `/sessions/${owing[0].owed.sessionId}`, dedupeKey: `order.sent:${order.id}:${new Date(at).getTime()}`,
  })
}

export async function lockBookingOrder(t: Db, orderId: string, opts: { allSessions?: boolean } = {}): Promise<{ order: OrderRow; bookings: Booking[] }> {
  const order = await getOrder(t, orderId)
  if (!order || order.kind !== 'booking') throw fail.notFound('Booking')
  if (opts.allSessions) await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [order.providerId])
  const bookings = await orderBookings(t, orderId)
  const sessions = [...new Set((opts.allSessions ? bookings : bookings.slice(0, 1)).map((b) => b.sessionId))].sort()
  for (const sessionId of sessions) await lockSession(t, sessionId)
  for (const b of bookings) await t.query(`SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE`, [b.id])
  return { order, bookings: await orderBookings(t, orderId) }
}
