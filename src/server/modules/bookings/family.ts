import { createHash } from 'crypto'
import { maybeOne, tx, type Db } from '../../db'
import { AppError, fail } from '../../errors'
import type { PayMethod } from '@/lib/pay-methods'
import { ORDER_COPY } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { SessionView } from '../schedule/sessions'
import { requireSession } from '../schedule/sessions'
import type { Player } from '../users/players'
import { checkEligibility } from './eligibility'
import { lockSession, placeBooking, requireBooking, type Booking } from './engine'
import type { Actor } from '../users/accounts'
import { bookingCheckoutUrl } from './checkout'
import { bookingPath } from './links'
import { orderSummary } from '../payments/orders'
import { bookingOrderCheckoutUrl, placeBookingOrder } from './orders'
import { SEAT_SQL } from './status'

export type KidStatus = 'ok' | 'ineligible' | 'full' | 'needsOk'

interface KidFit { player: Player; status: KidStatus; reason: string | null }

const first = (name: string) => name.trim().split(/\s+/)[0] || name

function namesText(names: string[]): string {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')}${ORDER_COPY.and}${names[names.length - 1]}`
}

async function spotsLeft(t: Db, session: SessionView): Promise<number> {
  const [{ n }] = await t.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings b WHERE b.session_id = $1 AND b.status IN ${SEAT_SQL}`, [session.id])
  return Math.max(0, session.capacity - n)
}

async function familyFits(t: Db, session: SessionView, players: Player[]): Promise<KidFit[]> {
  let left = await spotsLeft(t, session)
  const out: KidFit[] = []
  for (const player of players) {
    const booked = await maybeOne(t, `SELECT 1 FROM bookings WHERE session_id = $1 AND player_id = $2 AND status IN ${SEAT_SQL}`, [session.id, player.id])
    if (booked) { out.push({ player, status: 'ok', reason: null }); continue }
    const result = checkEligibility(session, player)
    if (!result.ok) { out.push({ player, status: 'ineligible', reason: result.reason }); continue }
    if (result.needsApproval) { out.push({ player, status: 'needsOk', reason: result.reason ?? null }); continue }
    if (left <= 0) { out.push({ player, status: 'full', reason: null }); continue }
    left -= 1
    out.push({ player, status: 'ok', reason: null })
  }
  return out
}

export async function repeatSessions(t: Db, session: SessionView, untilDate: string): Promise<SessionView[]> {
  const weekly = await maybeOne<{ weekly: boolean }>(t, `SELECT cardinality(repeat_weekdays) > 0 AS weekly FROM offerings WHERE id = $1`, [session.offeringId])
  if (!weekly?.weekly) throw fail.badRequest(ORDER_COPY.notWeekly, { reason: 'not_weekly' })
  const ids = await t.query<{ id: string }>(
    `SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 AND s.status = 'scheduled' AND s.starts_at >= $2
       AND s.starts_at > now() AND (s.starts_at AT TIME ZONE o.timezone)::date <= $3::date ORDER BY s.starts_at`, [session.offeringId, session.startsAt, untilDate])
  const out: SessionView[] = []
  for (const { id } of ids) out.push(await requireSession(t, id))
  return out
}

interface FamilyResult { booked: Booking[]; waitlisted: Booking[]; requested: Booking[]; orderIds: string[]; paymentIds: string[] }

async function placeFamily(t: Db, input: {
  session: SessionView; book: Player[]; waitlist: Player[]; bookedByUserId: string; method: PayMethod | null; useCredit: boolean; requestId: string; dayBefore: boolean; autoWaitlist: boolean
}): Promise<FamilyResult> {
  const session = input.dayBefore && input.method === 'card' ? { ...input.session, cardTiming: 'day_before' as const } : input.session
  const fits = await familyFits(t, session, input.book)
  const bad = fits.find((f) => f.status === 'ineligible')
  if (bad) throw fail.forbidden(ORDER_COPY.notEligible.replace('{name}', first(bad.player.displayName)).replace('{reason}', bad.reason ?? ''), { reason: 'not_eligible', playerId: bad.player.id })
  const waitIds = new Set(input.waitlist.map((p) => p.id))
  const full = fits.filter((f) => f.status === 'full')
  const stuck = full.find((f) => !waitIds.has(f.player.id) && !input.autoWaitlist)
  if (stuck) {
    const left = await spotsLeft(t, session)
    throw fail.conflict(left <= 0 ? ORDER_COPY.noneLeft : left === 1 ? ORDER_COPY.notEnoughSpotsOne : ORDER_COPY.notEnoughSpots.replace('{n}', String(left)), { reason: 'not_enough_spots', spotsLeft: left })
  }
  const ok = fits.filter((f) => f.status === 'ok').map((f) => f.player)
  const result: FamilyResult = { booked: [], waitlisted: [], requested: [], orderIds: [], paymentIds: [] }
  const sort = (b: Booking) => (b.status === 'waitlisted' ? result.waitlisted : b.status === 'requested' ? result.requested : result.booked).push(b)
  if (ok.length > 1) {
    const placed = await placeBookingOrder(t, { session, players: ok, bookedByUserId: input.bookedByUserId, method: input.method, requestId: input.requestId.length + session.id.length < 64 ? `${input.requestId}:${session.id}` : createHash('sha256').update(`${input.requestId}:${session.id}`).digest('hex').slice(0, 48) })
    result.orderIds.push(placed.orderId)
    result.paymentIds.push(...placed.paymentIds)
    placed.bookings.forEach(sort)
  } else if (ok.length === 1) {
    const placed = await placeBooking(t, { session, player: ok[0], bookedByUserId: input.bookedByUserId, useCredit: input.useCredit, method: input.method })
    if (placed.paymentId) result.paymentIds.push(placed.paymentId)
    sort(placed.booking)
  }
  const rest = [
    ...fits.filter((f) => f.status === 'needsOk' || f.status === 'full').map((f) => f.player),
    ...input.waitlist.filter((p) => !input.book.some((b) => b.id === p.id)),
  ]
  for (const player of rest) {
    try {
      const placed = await placeBooking(t, { session, player, bookedByUserId: input.bookedByUserId, useCredit: input.useCredit, method: input.method })
      if (placed.paymentId) result.paymentIds.push(placed.paymentId)
      sort(placed.booking)
    } catch (error) {
      if (error instanceof AppError) throw new AppError(error.code, ORDER_COPY.notEligible.replace('{name}', first(player.displayName)).replace('{reason}', error.message), { ...(error.details as object), playerId: player.id })
      throw error
    }
  }
  return result
}

function familyMessage(session: SessionView, sessions: number, r: { booked: Booking[]; waitlisted: Booking[]; requested: Booking[] }, payment: 'none' | 'now' | 'card'): string {
  const unique = (list: Booking[]) => [...new Set(list.map((b) => first(b.playerName)))]
  const parts: string[] = []
  const booked = unique(r.booked)
  if (booked.length && payment !== 'none') parts.push(payment === 'card' ? ORDER_COPY.saveCard : ORDER_COPY.payNow)
  else if (booked.length) {
    const one = booked.length === 1
    const dates = new Set(r.booked.map((b) => b.sessionId)).size
    const text = sessions > 1 ? (one ? ORDER_COPY.isBookedFor : ORDER_COPY.areBookedFor) : (one ? ORDER_COPY.isBooked : ORDER_COPY.areBooked)
    parts.push(text.replace('{names}', namesText(booked)).replace('{n}', String(dates)))
  }
  const waiting = unique(r.waitlisted)
  if (waiting.length) {
    const dates = new Set(r.waitlisted.map((b) => b.sessionId)).size
    const onDates = sessions > 1 && dates < sessions ? ORDER_COPY.onDates.replace('{n}', String(dates)) : ''
    parts.push((waiting.length === 1 ? ORDER_COPY.isWaiting : ORDER_COPY.areWaiting).replace('{names}', namesText(waiting)).replace('{dates}', onDates))
  }
  const asked = unique(r.requested)
  if (asked.length) parts.push((asked.length === 1 ? ORDER_COPY.askedOne : ORDER_COPY.askedMany).replace('{names}', namesText(asked)).replaceAll('{coach}', first(session.providerName)))
  return parts.join(' ')
}

const reasonText = (reason: string | null) => (reason ?? '').replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase())

export async function quoteAsk(db: Db, session: SessionView, players: Player[], repeat: SessionView[] | null): Promise<{
  players: { playerId: string; name: string; status: KidStatus; reason: string | null; lessons: number }[]
  ask: { text: string; label: string; playerIds: string[]; waitlistPlayerIds: string[] } | null
  lessons: number; repeatText: string | null
}> {
  const targets = repeat?.length ? repeat : [session]
  const perDate = await Promise.all(targets.map((s) => familyFits(db, s, players)))
  const statusOf = (p: Player): KidFit => {
    const all = perDate.map((fits) => fits.find((f) => f.player.id === p.id)!)
    return all.find((f) => f.status === 'ineligible') ?? all.find((f) => f.status === 'needsOk') ?? all.find((f) => f.status === 'full') ?? all[0]
  }
  const rows = players.map((p) => statusOf(p))
  const name = (f: KidFit) => first(f.player.displayName)
  const ok = rows.filter((f) => f.status === 'ok')
  const bad = rows.filter((f) => f.status === 'ineligible')
  const need = rows.filter((f) => f.status === 'needsOk')
  const full = rows.filter((f) => f.status === 'full')
  const fullEverywhere = full.filter((f) => perDate.every((fits) => fits.find((x) => x.player.id === f.player.id)!.status === 'full'))
  const others = [...ok, ...need, ...full.filter((f) => !fullEverywhere.includes(f))]
  let ask = null
  const bookLabel = (list: KidFit[]) => (list.length === 1 && !need.length ? ORDER_COPY.bookName.replace('{name}', name(list[0])) : ORDER_COPY.book)
  if (bad.length && others.length) {
    ask = {
      text: ORDER_COPY.askIneligible.replace('{names}', namesText(bad.map(name))).replace('{reason}', reasonText(bad[0].reason)).replace('{others}', namesText(others.map(name))),
      label: bookLabel(others), playerIds: others.map((f) => f.player.id), waitlistPlayerIds: full.map((f) => f.player.id),
    }
  } else if (!bad.length && full.length && !ok.length && !need.length && fullEverywhere.length === full.length) {
    ask = { text: ORDER_COPY.askAllFull.replace('{names}', namesText(full.map(name))), label: ORDER_COPY.joinWaitlist, playerIds: [], waitlistPlayerIds: full.map((f) => f.player.id) }
  } else if (!bad.length && full.length) {
    const someDates = full.filter((f) => !fullEverywhere.includes(f))
    const text = someDates.length
      ? ORDER_COPY.askFullSomeDates.replaceAll('{names}', namesText(someDates.map(name)))
      : ORDER_COPY.askFull.replaceAll('{names}', namesText(full.map(name))).replace('{others}', namesText(others.map(name)))
    ask = { text, label: bookLabel(others), playerIds: others.map((f) => f.player.id), waitlistPlayerIds: full.map((f) => f.player.id) }
  } else if (!bad.length && need.length && ok.length) {
    ask = {
      text: ORDER_COPY.askNeedsOk.replaceAll('{names}', namesText(need.map(name))).replaceAll('{coach}', first(session.providerName)).replace('{others}', namesText(ok.map(name))),
      label: ORDER_COPY.book, playerIds: [...ok, ...need].map((f) => f.player.id), waitlistPlayerIds: [],
    }
  }
  const okDates = (p: Player) => perDate.filter((fits) => fits.find((f) => f.player.id === p.id)!.status === 'ok').length
  return {
    players: rows.map((f) => ({ playerId: f.player.id, name: f.player.displayName, status: f.status, reason: f.reason, lessons: f.status === 'ineligible' || f.status === 'needsOk' ? 0 : okDates(f.player) })),
    ask, lessons: targets.length, repeatText: repeat?.length ? repeatLabel(repeat) : null,
  }
}

const repeatLabel = (sessions: SessionView[]) =>
  sessions.length ? ORDER_COPY.repeatLine.replace('{weekday}', formatDateTime(sessions[0].startsAt, sessions[0].timezone, { month: undefined, day: undefined, hour: undefined, minute: undefined }))
    .replace('{until}', formatDateTime(sessions[sessions.length - 1].startsAt, sessions[0].timezone, { weekday: undefined, hour: undefined, minute: undefined })).replace('{n}', String(sessions.length)) : ''

interface FamilyBooked {
  order: Awaited<ReturnType<typeof orderSummary>> | null
  booking: Booking; bookings: Booking[]; waitlisted: Booking[]; requested: Booking[]; message: string; checkoutUrl: string | null; manageUrl: string
}

export async function bookFamily(db: Db, actor: Actor, input: {
  sessionId: string; players: Player[]; waitlist: Player[]; method: PayMethod | null; useCredit: boolean; requestId: string; untilDate: string | null
  canSee: (t: Db, session: SessionView) => Promise<void>
}): Promise<FamilyBooked> {
  const result = await tx(async (t) => {
    const lead = await lockSession(t, input.sessionId)
    await input.canSee(t, lead)
    const sessions = input.untilDate ? await repeatSessions(t, lead, input.untilDate) : [lead]
    if (!sessions.length) throw fail.conflict(ORDER_COPY.noDates, { reason: 'no_dates' })
    const all: FamilyResult = { booked: [], waitlisted: [], requested: [], orderIds: [], paymentIds: [] }
    for (const s of sessions) {
      const session = s.id === lead.id ? lead : await lockSession(t, s.id)
      const r = await placeFamily(t, {
        session, book: input.players, waitlist: input.waitlist, bookedByUserId: actor.userId, method: input.method, useCredit: input.useCredit,
        requestId: input.requestId, dayBefore: Boolean(input.untilDate), autoWaitlist: false,
      })
      all.booked.push(...r.booked); all.waitlisted.push(...r.waitlisted); all.requested.push(...r.requested)
      all.orderIds.push(...r.orderIds); all.paymentIds.push(...r.paymentIds)
    }
    let checkoutBookingId: string | null = null
    if (input.untilDate && input.method === 'card') {
      const pending = await t.query<{ id: string; bookingId: string }>(
        `SELECT p.id, p.booking_id AS "bookingId" FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN sessions s ON s.id = b.session_id
         WHERE p.booking_id = ANY($1::text[]) AND p.status = 'pending' AND p.purpose = 'card_setup' ORDER BY s.starts_at`, [all.booked.map((b) => b.id)])
      if (pending.length) {
        checkoutBookingId = pending[0].bookingId
        await t.query(`UPDATE payments SET accept_series = true WHERE id = $1`, [pending[0].id])
        await t.query(`UPDATE payments SET status = 'canceled', updated_at = now() WHERE id = ANY($1::text[])`, [pending.slice(1).map((p) => p.id)])
      }
    }
    return { all, sessions: sessions.length, lead, checkoutBookingId }
  })
  const { all, lead } = result
  const ids = new Set(all.booked.map((b) => b.id))
  const booked = (await Promise.all([...ids].map((id) => requireBooking(db, id))))
  const needsPayment = result.checkoutBookingId ? 'card' as const : all.paymentIds.length ? 'now' as const : 'none' as const
  const checkoutUrl = result.checkoutBookingId ? await bookingCheckoutUrl(db, result.checkoutBookingId)
    : all.orderIds.length === 1 && all.paymentIds.length ? await bookingOrderCheckoutUrl(db, all.orderIds[0])
      : booked.find((b) => b.status === 'held') ? await bookingCheckoutUrl(db, booked.find((b) => b.status === 'held')!.id) : null
  const lead0 = booked[0] ?? all.waitlisted[0] ?? all.requested[0]
  return {
    order: all.orderIds.length === 1 ? await orderSummary(db, all.orderIds[0]) : null,
    booking: lead0, bookings: booked, waitlisted: all.waitlisted, requested: all.requested,
    message: familyMessage(lead, result.sessions, { booked, waitlisted: all.waitlisted, requested: all.requested }, needsPayment),
    checkoutUrl, manageUrl: bookingPath(lead0.id),
  }
}
