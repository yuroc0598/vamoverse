import { processingFeeCents } from '@/lib/fees'
import { requireCanReach, requireNotBlocked, requireReportPairNotBlocked } from '../clients/blocks'
import { requireCanTakeBookings } from '../providers/setup'
import { z } from 'zod'
import { PAY_METHODS, SENT_METHODS } from '@/lib/pay-methods'
import { formatDateTime, formatTime } from '@/lib/time'
import { ADMIT_COPY, BOOKING_COPY, CANCEL_RULE_COPY, cancelDoneText, formatMoney, MESSAGE_COPY, MOVE_COPY, REMOVE_COPY, MARK_PAID_COPY, PAID_FIX_COPY, PAY_METHOD_LABELS, TOLD_COPY    } from '@/lib/format'
import { UNDO_MINUTES } from '../payments/receipts'
import { payOptionsFor } from '../payments/payhow'
import { command } from '../../commands/define'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { isoDate, optionalText } from '../../schemas'
import { runEffects } from '../payments/settlement'
import { coachBusyAt, requireOwnSession, requireSession, type SessionView } from '../schedule/sessions'
import { getOffering } from '../schedule/offerings'
import { holdForPhone, inviteToLessons, playerWithPhone, textInvite } from '../schedule/phone-invites'
import { isBlocked, eitherBlocked, providerUserId, requirePairBookable, providerDisplayName } from '../clients/blocks'
import { phoneInviteAllowed } from '../discovery/players'
import { reportV3Enabled } from '../app/commands'
import { isConnected, requireConnectedPlayer } from '../connections/connections'
import { normalizePhone } from '../users/accounts'
import { lessonsNoun } from '../schedule/series-notice'
import { enqueue } from '../notifications/outbox'
import type { Actor } from '../users/accounts'
import { hasLevel, listFamily, requireManagedPlayer, getPlayer, type Player } from '../users/players'
import { prepaidBalance, requirePrepaidChoice } from './prepaid'
import { zonedToUtc, addDays } from '@/lib/time'
import { addClient, isClientOf, isClientUser } from '../clients/clients'
import { balanceCheckoutUrl, bookingCheckoutUrl } from './checkout'
import {
  acceptInvite, admitBooking, answerMove, changeBookingMethod, chargeDayBefore, declineMove, notifyProvider, changePaidMethod, markNotPaid, approveRequest, cancelBooking, cancelSession, declineInvite, declineInviteSeries, declineRequest, lockSession, markAttendance,
  markPaidExternally, placeBooking, unmarkPaidExternally, requireBooking, usePrepaidOnBooking, waiveFee, cancelFamilySeries, noEffects, addEffects, type Effects,
} from './engine'
import { bookingPath } from './links'
import { bookingOrderBalanceUrl, bookingOrderCheckoutUrl } from './orders'
import { getOrder, MAX_ORDER_PLAYERS } from '../payments/orders'
import { newId } from '../../ids'
import { confirmedManyText, payingText, spanText } from './series-span'
import { seriesBookingIds, suggestedMethod } from './invite-texts'
import { cancelOpenCheckouts, closeCheckouts, expireCheckouts } from '../payments/core'
import { checkEligibility } from './eligibility'
import { bookingAccess, getBookingDetail, listMyBookings, listRoster } from './queries'
import { bookFamily } from './family'
import { bookingRefundSent, markBookingSent } from './sent'
import { moveTargets, moveToTime } from './move-time'
import { focusView, sessionFocus } from '../progress/progress'
import { bookTime, bookTimeInput } from './book-time'
import { businessNow } from '../../business-clock'

async function withEffects<T>(db: Db, fn: (t: Db) => Promise<{ result: T; effects: Effects }>): Promise<T> {
  const { result, effects } = await tx(fn)
  await runEffects(db, effects)
  return result
}

async function assertCanSee(db: Db, session: SessionView, actor: Actor | null): Promise<void> {
  if (session.visibility === 'public') return
  if (session.visibility === 'clients' && actor && (actor.providerId === session.providerId || (await isClientUser(db, session.providerId, actor.userId)))) return
  throw fail.forbidden(session.visibility === 'invite' ? 'This session is by invitation from the coach.' : 'This session is for people the coach already coaches.')
}

const tokenField = z.string().max(64).nullish()

async function requirePlayerSide(db: Db, actor: Actor, bookingId: string, token: string | null | undefined, verb: string) {
  const booking = await requireBooking(db, bookingId)
  if (await bookingAccess(db, actor, booking, token) === 'provider') throw fail.forbidden(`Only the player can ${verb}.`)
  return booking
}

function familyEligibility(session: SessionView, player: Player) {
  const e = checkEligibility(session, player)
  if (!e.ok) return { eligible: false, needsApproval: false, reason: 'not_eligible', message: e.reason }
  if (!hasLevel(player)) return { eligible: false, needsApproval: false, reason: 'rating_or_tier_missing', message: `Add a rating or level to ${player.displayName}’s profile first.` }
  return { eligible: true, needsApproval: e.needsApproval, reason: null, message: e.reason ?? null }
}

function requireLevel(player: Player): void {
  if (!hasLevel(player)) {
    throw fail.forbidden(`Add a rating or level to ${player.displayName}’s profile first.`, { reason: 'rating_or_tier_missing', playerId: player.id })
  }
}

function providerBookingAction<R>(summary: string, fn: (t: Db, providerId: string, bookingId: string) => Promise<R>) {
  return command({
    summary, access: 'provider', mutates: true,
    input: z.object({ bookingId: z.string() }),
    run: ({ actor }, { bookingId }) => tx((t) => fn(t, actor.providerId, bookingId)),
  })
}


export const bookingCommands = {
  'bookings.bookTime': command({
    summary: 'Book an open time from availability.open: send its slotToken (and playerId for one of your juniors). Creates the one-person lesson and your booking together, and answers exactly like bookings.create (checkout link, confirmation). 409 time_unavailable if the time was just taken or changed; read availability.open again. requestId is accepted and reserved; it does not deduplicate. A repeat by the player who already holds that time returns the same booking.',
    access: 'public',
    verifiedPhone: 'required',
    mutates: true,
    input: bookTimeInput,
    run: async ({ actor, db }, input) => {
      if (!actor) throw fail.unauthorized('Sign in to book. It takes a minute with your mobile number.', { reason: 'sign_in_required' })
      return bookTime(db, actor, input, { requireLevel }, businessNow())
    },
  }),

  'sessions.view': command({
    summary: 'A session’s public details, plus (when signed in) who you can book and any booking you already have.',
    access: 'public',
    mutates: false,
    input: z.object({ sessionId: z.string() }),
    run: async ({ actor, db }, { sessionId }) => {
      const session = await requireSession(db, sessionId)
      const mine = actor
        ? await db.query<{ id: string; playerId: string; status: string }>(
          `SELECT b.id, b.player_id AS "playerId", b.status FROM bookings b JOIN players p ON p.id = b.player_id
           WHERE b.session_id = $1 AND (b.booked_by_user_id = $2 OR p.user_id = $2 OR p.guardian_user_id = $2)
           ORDER BY b.created_at DESC, b.id DESC`, [sessionId, actor.userId])
        : []
      if (!mine.length && actor?.providerId !== session.providerId) await assertCanSee(db, session, actor)
      const payOptions = payOptionsFor(session)
      return {
        session: { ...session, payOptions },
        suggestedMethod: actor ? await suggestedMethod(db, { userId: actor.userId, providerId: session.providerId }, payOptions.map((o) => o.method)) : null,
        family: actor ? (await listFamily(db, actor)).map((p) => ({ ...p, eligibility: familyEligibility(session, p) })) : [],
        bookings: mine,
        credits: actor ? await prepaidBalance(db, actor.userId, session) : 0,
        isOwner: actor?.providerId === session.providerId,
        bookable: session.status === 'scheduled' && session.offeringStatus === 'active' && new Date(session.startsAt).getTime() > businessNow().getTime() && !(await coachBusyAt(db, session.id)),
        busyText: await coachBusyAt(db, session.id) ? BOOKING_COPY.coachBusy.replace('{coach}', session.providerName.trim().split(/\s+/)[0] || session.providerName) : null,
        signedOutNote: actor ? null : BOOKING_COPY.signedOutNote,
        focus: session.kind === 'hitting' ? null : focusView((await sessionFocus(db, [session.id])).get(session.id) ?? []),
      }
    },
  }),

  'bookings.create': command({
    summary: 'Book for yourself or juniors you manage. Multiple children in the same group can share a payment and card fee; each private lesson or paid-hitting booking is paid separately. Use orders.quote to check eligibility, approvals and waitlist choices. `repeat: { untilDate }` books the selected weekly dates. Use `useCredit: true` without a method only for one eligible prepaid private lesson; otherwise `method` is one of the session’s payOptions. requestId makes retries safe. Card can return a checkout link; checkoutBookingIds identifies any independently held bookings.',
    access: 'public',
    verifiedPhone: 'required',
    mutates: true,
    input: z.object({
      sessionId: z.string(),
      playerIds: z.array(z.string()).min(1).max(MAX_ORDER_PLAYERS).optional(),
      useCredit: z.boolean().default(false),
      method: z.enum(PAY_METHODS).nullish(),
      requestId: z.string().min(8).max(64).optional(),
      waitlistPlayerIds: z.array(z.string()).max(MAX_ORDER_PLAYERS).optional(),
      requestPlayerIds: z.array(z.string()).max(MAX_ORDER_PLAYERS).optional(),
      repeat: z.object({ untilDate: isoDate }).nullish(),
    }),
    run: async ({ actor, db }, input) => {
      if (!actor) throw fail.unauthorized('Sign in to book. It takes a minute with your mobile number.', { reason: 'sign_in_required' })
      const ids = [...new Set(input.playerIds ?? (input.waitlistPlayerIds?.length || input.requestPlayerIds?.length ? [] : [actor.playerId]))]
      const players = await Promise.all(ids.map((id) => requireManagedPlayer(db, actor, id)))
      const waitlist = await Promise.all([...new Set(input.waitlistPlayerIds ?? [])].map((id) => requireManagedPlayer(db, actor, id)))
      const request = await Promise.all([...new Set(input.requestPlayerIds ?? [])].map((id) => requireManagedPlayer(db, actor, id)))
      ;[...players, ...waitlist, ...request].forEach(requireLevel)
      const target = await requireSession(db, input.sessionId)
      const providerId = target.providerId
      // Build 72 (9): pair refusal names the coach (cantBook), before the
      // generic provider-block refusal, so all block kinds match byte-for-byte.
      if (reportV3Enabled()) await requirePairBookable(db, actor.userId, await providerUserId(db, providerId), await providerDisplayName(db, providerId))
      await requireNotBlocked(db, providerId, actor.userId)
      await requireCanTakeBookings(db, providerId, target.priceCents)
      const useCredit = input.useCredit && target.priceCents > 0
        && (!input.method || await prepaidBalance(db, actor.userId, target) > 0)
      if (useCredit) requirePrepaidChoice(target, input.method, players.length === 1 && !waitlist.length && !request.length && !input.repeat)
      if (players.length > 1 || waitlist.length || request.length || input.repeat) {
        return bookFamily(db, actor, {
          sessionId: input.sessionId, players, waitlist, request, method: input.method ?? null,
          requestId: input.requestId ?? newId('ord'), untilDate: input.repeat?.untilDate ?? null, canSee: (t, session) => assertCanSee(t, session, actor),
        })
      }
      const placed = await tx(async (t) => {
        const session = await lockSession(t, input.sessionId)
        await assertCanSee(t, session, actor)
        return placeBooking(t, { session, player: players[0], bookedByUserId: actor.userId, useCredit, method: input.method })
      })
      const checkoutUrl = placed.paymentId ? await bookingCheckoutUrl(db, placed.booking.id) : null
      const { status } = placed.booking
      return {
        order: null, booking: placed.booking, bookings: [placed.booking], checkoutBookingIds: placed.paymentId ? [placed.booking.id] : [],
        waitlisted: status === 'waitlisted' ? [placed.booking] : [], requested: status === 'requested' ? [placed.booking] : [],
        message: placed.message, checkoutUrl, manageUrl: bookingPath(placed.booking.id),
      }
    },
  }),

  'bookings.mine': command({
    summary: 'Your bookings (and your juniors’): upcoming or past. Each row carries orderStatus: your own payer-side status, the same value bookings.get returns for that booking (null does not mean nothing is owed; see bookings.get). canShowPayerCardStatus is true only when you booked it or you are the player’s current guardian; it is permission to show payment wording on that row, not proof that you paid or that it is settled, and it stays false on rows you only appear in as the player.',
    access: 'user',
    mutates: false,
    input: z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming') }),
    run: ({ actor, db }, { scope }) => listMyBookings(db, actor.userId, scope),
  }),

  'bookings.get': command({
    summary: 'Get one booking with its session, payment state, and what cancelling would cost. orderStatus is the status of a pending payment for the eligible payer (the booker or the player’s guardian) or the provider, or null. It carries ref (the order id when scope is order, otherwise the booking or registration id), scope (order, booking or registration), side (pay for the payer, receive for the provider), state (due, sent or failed), held (true while a card checkout is still held; the state is then due), method, amountCents, person and label. For scope order the amount is the whole order; for scope booking or registration it is that one booking or registration, which is also how a fully pay-later order (card after the lesson) is reported, one status per booking. null does not mean nothing is owed: it is also null when the order is paid, mixed or partly settled or partly claimed, for the provider of a booking before its pay window opens (a registration’s provider has no such wait), and for anyone who is not that booker, guardian or provider, such as a co-host. Use the existing payment fields for those. It never decides what can be done: Pay, I paid, held and every other action are still gated by the existing payment fields. confirmationTitle is a ready-to-show headline or null: it is set only when the signed-in viewer is the guardian of the booked child, the booking is that one child’s confirmed lesson with the plain headline, and it is not part of a series or order summary; when set, show it instead of headline.title and leave the player name out of the line under it, and when null nothing changes. It is plain text of at most 100 characters.',
    access: 'user',
    mutates: false,
    input: z.object({ bookingId: z.string(), token: tokenField }),
    run: ({ actor, db }, { bookingId, token }) => getBookingDetail(db, actor, bookingId, token),
  }),

  'bookings.usePrepaid': command({
    summary: 'Use one matching prepaid lesson for one unpaid private booking.',
    access: 'user',
    verifiedPhone: 'required',
    mutates: true,
    assistant: false,
    input: z.object({ bookingId: z.string(), token: tokenField }),
    run: async ({ actor, db }, { bookingId, token }) => {
      const booking = await requirePlayerSide(db, actor, bookingId, token, 'pay')
      await requireNotBlocked(db, booking.providerId, actor.userId)
      await tx((t) => usePrepaidOnBooking(t, bookingId, actor.userId))
      return getBookingDetail(db, actor, bookingId, token)
    },
  }),

  'bookings.checkout': command({
    summary: 'Get the payment link that confirms a held or offered booking.',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ bookingId: z.string(), token: tokenField }),
    run: async ({ actor, db }, { bookingId, token }) => {
      const booking = await requirePlayerSide(db, actor, bookingId, token, 'pay')
      if (booking.status === 'invited') throw fail.conflict('Confirm the invite first.')
      const orderId = (await requireBooking(db, bookingId)).orderId
      return { checkoutUrl: orderId ? await bookingOrderCheckoutUrl(db, orderId) : await bookingCheckoutUrl(db, bookingId) }
    },
  }),

  'bookings.payBalance': command({
    summary: 'Get the card payment link for money still owed on a booking (after the session, a failed card, or pay-outside).',
    access: 'user',
    mutates: true,
    assistant: false,
    input: z.object({ bookingId: z.string(), token: tokenField }),
    run: async ({ actor, db }, { bookingId, token }) => {
      await requirePlayerSide(db, actor, bookingId, token, 'pay')
      const booking = await requireBooking(db, bookingId)
      const order = booking.orderId ? await getOrder(db, booking.orderId) : null
      if (order) {
        const owing = await db.query(`SELECT 1 FROM bookings WHERE order_id = $1 AND payment_status IN ('due','failed') AND sent_at IS NULL AND status IN ('confirmed','attended','late_cancelled','no_show')`, [order.id])
        if (owing.length > 1) return { checkoutUrl: await bookingOrderBalanceUrl(db, order) }
      }
      return { checkoutUrl: await balanceCheckoutUrl(db, bookingId) }
    },
  }),

  'bookings.changeMethod': command({
    summary: 'Pick a different way to pay a booking you haven’t paid yet (for example after the coach stopped taking the one you chose).',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField, method: z.enum(['venmo', 'zelle', 'cash']) }),
    run: async ({ actor, db }, { bookingId, token, method }) => {
      await requirePlayerSide(db, actor, bookingId, token, 'pay')
      const { booking, pages } = await tx((t) => changeBookingMethod(t, bookingId, method))
      await expireCheckouts(pages)
      return { booking, message: BOOKING_COPY.methodChanged.replace('{method}', PAY_METHOD_LABELS[method]) }
    },
  }),

  'bookings.moveTargets': command({
    summary: '“Pick another time” for a booked lesson: this coach’s other open times for the same kind of lesson at the same price, if it’s still before the free-cancel deadline. Otherwise a reason and “Ask the coach for a time”.',
    access: 'user',
    mutates: false,
    input: z.object({ bookingId: z.string(), token: tokenField }),
    run: async ({ actor, db }, { bookingId, token }) => {
      const booking = await requirePlayerSide(db, actor, bookingId, token, 'pick another time')
      return moveTargets(db, booking, await requireSession(db, booking.sessionId))
    },
  }),

  'bookings.move': command({
    summary: 'Move a booked lesson to another open time from bookings.moveTargets, in one step: the new spot is taken and the old one freed. Money paid stays with the booking, and the coach is told.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), sessionId: z.string(), token: tokenField }),
    run: async ({ actor, db }, { bookingId, sessionId, token }) => {
      const booking = await requirePlayerSide(db, actor, bookingId, token, 'pick another time')
      if (reportV3Enabled()) {
        // Build 70: the move refusal matches the booking-refusal toast
        // byte-identically (MESSAGE_COPY.cantBook, coach full name), with the
        // same blocked_pair status/shape across plain/provider/reported pairs.
        // Runs BEFORE requireNotBlocked so plain blocks get this copy too.
        const providerUser = await providerUserId(db, booking.providerId)
        if (booking.bookedByUserId !== providerUser && (await eitherBlocked(db, booking.bookedByUserId, providerUser))) {
          const [coach] = await db.query<{ name: string }>(
            `SELECT u.display_name AS name FROM users u JOIN providers p ON p.user_id = u.id WHERE p.id = $1`, [booking.providerId])
          throw fail.forbidden(MESSAGE_COPY.cantBook.replace('{name}', coach?.name ?? 'your coach'), { reason: 'blocked_pair' })
        }
      }
      await requireNotBlocked(db, booking.providerId, booking.bookedByUserId)
      return tx((t) => moveToTime(t, bookingId, sessionId))
    },
  }),

  'bookings.moveAnswer': command({
    summary: 'Answer “OK” to a coach moving your lesson. Saying nothing also counts as OK; to drop out instead, cancel (free when the coach moved it).',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), answer: z.literal('ok'), token: tokenField }),
    run: async ({ actor, db }, { bookingId, token }) => {
      await requirePlayerSide(db, actor, bookingId, token, 'answer')
      await tx((t) => answerMove(t, bookingId))
      return { ok: true, message: MOVE_COPY.okDone }
    },
  }),

  'bookings.acceptChange': command({
    summary: 'Accept a coach’s move of your lesson (latest revision only; a newer move re-opens acceptance). Same effect as answering OK.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField }),
    run: async ({ actor, db }, { bookingId, token }) => {
      await requirePlayerSide(db, actor, bookingId, token, 'answer')
      const rev = await tx(async (t) => {
        await answerMove(t, bookingId)
        return (await maybeOne<{ rev: Date }>(t, `SELECT moved_at AS rev FROM bookings WHERE id = $1`, [bookingId]))!.rev
      })
      return { bookingId, rev: rev.toISOString() }
    },
  }),

  'bookings.declineChange': command({
    summary: 'Decline a coach’s move: free cancel of only this learner’s occurrence (never siblings or the series). Latest revision only.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField }),
    run: async ({ actor, db }, { bookingId, token }) => {
      await requirePlayerSide(db, actor, bookingId, token, 'answer')
      return withEffects(db, async (t) => {
        const { booking, terms, effects } = await declineMove(t, bookingId)
        return { result: { bookingId: booking.id, status: booking.status, message: terms.summary }, effects }
      })
    },
  }),

  'bookings.acceptInvite': command({
    summary: 'Accept a coach’s invitation (optionally every invite in that series), choosing how you’ll pay (`method`) when the session offers several. Uses a saved card when available; otherwise returns a payment link for card.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField, allInSeries: z.boolean().default(false), method: z.enum(PAY_METHODS).nullish() }),
    run: async ({ actor, db }, { bookingId, token, allInSeries, method }) => {
      const booking = await requirePlayerSide(db, actor, bookingId, token, 'accept')
      if (booking.playerId) requireLevel((await getPlayer(db, booking.playerId))!)
      // Build 72 (9): pair refusal first so all block kinds match byte-for-byte.
      if (reportV3Enabled()) {
        await requirePairBookable(db, booking.bookedByUserId, await providerUserId(db, booking.providerId), await providerDisplayName(db, booking.providerId))
      }
      await requireNotBlocked(db, booking.providerId, booking.bookedByUserId)
      const seriesPrice = allInSeries
        ? (await db.query<{ top: number }>(`SELECT COALESCE(max(b.price_cents), 0)::int AS top FROM bookings b JOIN sessions s ON s.id = b.session_id
            WHERE b.offering_id = $1 AND b.player_id IS NOT DISTINCT FROM $2 AND b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz`, [booking.offeringId, booking.playerId, businessNow()]))[0].top
        : 0
      await requireCanTakeBookings(db, booking.providerId, Math.max(booking.priceCents, seriesPrice))
      const series = allInSeries
      const { confirmed, firstCheckout, doneIds, filled, refundFx } = await tx(async (t) => {
        await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [booking.providerId])
        const ids = series
          ? (await t.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
              WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'invited' AND s.status = 'scheduled' AND s.starts_at > $3::timestamptz ORDER BY s.starts_at, b.id FOR UPDATE OF b`, [booking.offeringId, booking.playerId, businessNow()])).map((r) => r.id)
          : [bookingId]
        let checkout: string | null = null
        const done: SessionView[] = []
        const doneIds: string[] = []
        const filled: { id: string; position: number }[] = []
        const fx = noEffects()
        for (const id of ids) {
          const result = await acceptInvite(t, id, method, series)
          addEffects(fx, result.effects)
          if (result.booking.status === 'confirmed') { done.push(result.session); doneIds.push(id) }
          else if (!checkout && result.needsPayment) checkout = id
          else if (result.filledUp) filled.push({ id, position: result.filledUp.position })
        }
        if (series && done.length) {
          const tz = done[0].timezone
          const paying = payingText((await requireBooking(t, ids[0]))!, done[0].cancelWindowHours)
          await notifyProvider(t, done[0], 'booking.new', done.length === 1 ? `${booking.playerName} confirmed` : confirmedManyText(booking.playerName, done[0].kind, done, tz, paying),
            done.length === 1 ? `${done[0].title}, ${formatDateTime(done[0].startsAt, tz)}${paying ? ` · ${paying}` : ''}.` : done[0].title)
        }
        return { confirmed: done.length, firstCheckout: checkout, doneIds, filled, refundFx: fx }
      })
      await runEffects(db, refundFx)
      const checkoutUrl = firstCheckout ? await bookingCheckoutUrl(db, firstCheckout) : null
      if (series && firstCheckout) await db.query(`UPDATE payments SET accept_series = true WHERE booking_id = $1 AND status = 'pending' AND purpose = 'card_setup'`, [firstCheckout])
      if (confirmed) await runEffects(db, await chargeDayBefore(db, doneIds))
      if (filled.length && !confirmed) throw fail.conflict('This lesson just filled up', { reason: 'session_full', bookingId: filled[0].id, waitlistPosition: filled[0].position })
      return { confirmed, checkoutUrl, filledUp: filled.length }
    },
  }),

  'bookings.cancel': command({
    summary: 'Cancel a booking. Players get refunds/credits per the cancellation policy; coaches removing a player always refund in full.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField, waiveFee: z.boolean().default(false), allInSeries: z.boolean().default(false) }),
    run: async ({ actor, db }, { bookingId, token, waiveFee: waive, allInSeries }) => {
      const target = await requireBooking(db, bookingId)
      const access = await bookingAccess(db, actor, target, token)
      if (allInSeries && access !== 'provider') {
        const ids = await seriesBookingIds(db, target)
        const all = ids.includes(bookingId) ? ids : [bookingId, ...ids]
        return withEffects(db, async (t) => {
          const done = await cancelFamilySeries(t, all, bookingId)
          return { result: { booking: done.booking, summary: done.summary, message: done.summary }, effects: done.effects }
        })
      }
      const payer = (await maybeOne<{ name: string }>(db, `SELECT display_name AS name FROM users WHERE id = $1`, [target.bookedByUserId]))?.name ?? target.playerName
      return withEffects(db, async (t) => {
        const { booking, terms, effects } = await cancelBooking(t, bookingId, { byProvider: access === 'provider', waiveFee: access === 'provider' && waive })
        // Build 72: withdrawing a pending invite toasts 'Invite cancelled.'.
        if (access === 'provider' && target.status === 'invited') {
          return { result: { booking, summary: terms.summary, message: 'Invite cancelled.' }, effects }
        }
        const back = terms.outsideBackCents + terms.claimBackCents
        const how = target.payMethod === 'cash' ? 'in cash' : target.payMethod === 'zelle' ? 'by Zelle' : 'by Venmo'
        const message = access !== 'provider' ? (terms.summary.endsWith(CANCEL_RULE_COPY.nothingDue) ? CANCEL_RULE_COPY.nothingCharged : terms.summary)
          : back > 0 ? REMOVE_COPY.sendBack.replace('{name}', target.playerName).replace('{payer}', payer.trim().split(/\s+/)[0] || payer).replace('{amount}', formatMoney(back)).replace('{how}', how)
            : terms.refundCents > 0 ? REMOVE_COPY.cardBack.replace('{name}', target.playerName).replace('{amount}', formatMoney(terms.refundCents + (target.feeShareCents ?? processingFeeCents(target.priceCents))))
              : REMOVE_COPY.told.replace('{name}', target.playerName).replace('{payer}', payer)
        return { result: { booking, summary: terms.summary, message }, effects }
      })
    },
  }),

  'bookings.declineInvite': command({
    summary: 'Decline a coach’s invitation to a session (or, with `allInSeries`, every open invite in that series for the same player; the coach gets one notice).',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField, allInSeries: z.boolean().default(false) }),
    run: async ({ actor, db }, { bookingId, token, allInSeries }) => {
      await requirePlayerSide(db, actor, bookingId, token, 'decline')
      const { booking, pages } = await tx((t) => (allInSeries ? declineInviteSeries(t, bookingId) : declineInvite(t, bookingId)))
      await expireCheckouts(pages)
      return booking
    },
  }),

  'bookings.addPlayer': command({
    summary: 'Add someone on your client list (or their junior) to a session — optionally every future session in the series (e.g. “book Maya Thursdays at 3”).',
    access: 'provider',
    mutates: true,
    input: z.object({ sessionId: z.string(), playerId: z.string(), allFuture: z.boolean().default(false) }),
    run: async ({ actor, db }, { sessionId, playerId, allFuture }) => {
      const first = await requireOwnSession(db, actor.providerId, sessionId)
      const player = await getPlayer(db, playerId)
      if (!player || !(await isClientOf(db, actor.providerId, playerId))) {
        throw fail.notFound('Student')
      }
      await requireCanReach(db, actor.providerId, player.userId ?? player.guardianUserId!)
      const sessionIds = allFuture
        ? (await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at >= $2 ORDER BY starts_at, id`, [first.offeringId, first.startsAt])).map((r) => r.id)
        : [sessionId]
      const results: { sessionId: string; status: string; bookingId?: string; startsAt?: string; priceCents?: number; reason?: string; message?: string }[] = []
      const quiet = sessionIds.length > 1
      for (const id of sessionIds) {
        results.push(await tx(async (t) => {
          const session = await lockSession(t, id)
          const placed = await placeBooking(t, { session, player, bookedByUserId: player.userId ?? player.guardianUserId!, useCredit: true, byProvider: true, quiet })
          await addClient(t, session.providerId, player.id, 'booking')
          return { sessionId: id, status: placed.booking.status as string, bookingId: placed.booking.id, startsAt: new Date(session.startsAt).toISOString(), priceCents: session.priceCents }
        }).catch(async (error) => {
          const reason = error instanceof Error ? error.message : 'Could not add'
          const session = await requireSession(db, id)
          const day = formatDateTime(session.startsAt, session.timezone, { weekday: undefined, hour: undefined, minute: undefined })
          const why = /full/i.test(reason) ? 'that lesson is full' : reason.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase())
          return { sessionId: id, status: 'skipped', reason, message: `${player.displayName} wasn’t added to ${day}: ${why}.` }
        }))
      }
      const added = results.filter((r) => r.status !== 'skipped').length
      if (quiet && added) await tellAddedSeries(db, first, player, results.filter((r) => r.bookingId))
      const skipped = results.flatMap((r) => (r.message ? [r.message] : []))
      const invited = results.some((r) => r.status === 'invited')
      const confirmer = player.guardianUserId ? (await maybeOne<{ name: string }>(db, `SELECT display_name AS name FROM users WHERE id = $1`, [player.guardianUserId]))?.name ?? player.displayName
        : player.displayName.trim().split(/\s+/)[0] || player.displayName
      const one = results.find((r) => r.status !== 'skipped')
      const at = one?.startsAt ?? first.startsAt
      const day = formatDateTime(at, first.timezone, { hour: undefined, minute: undefined })
      const time = formatTime(at, first.timezone).replace(':00 ', ' ')
      const when = `${day} at ${time}`
      const head = !added ? null : allFuture && added > 1 ? TOLD_COPY.addedTo.replace('{name}', player.displayName).replace('{n}', String(added)).replace('{lessons}', 'lessons') : TOLD_COPY.added.replace('{name}', player.displayName).replace('{when}', when)
      const message = [head, added && invited ? TOLD_COPY.needsConfirm.replace('{who}', confirmer) : null, ...skipped].filter(Boolean).join(' ')
      return { added, results, message }
    },
  }),

  'bookings.invite': command({
    summary: 'Invite a client-list player to one session: a pending ‘Invited’ row on the roster; they Accept (join + pay like a booking) or Decline in chat. Repeat call returns the same pending booking.',
    access: 'provider',
    mutates: true,
    input: z.object({ sessionId: z.string(), playerId: z.string() }),
    run: async ({ actor, db }, { sessionId, playerId }) => {
      const first = await requireOwnSession(db, actor.providerId, sessionId)
      const player = await getPlayer(db, playerId)
      if (!player || !(await isClientOf(db, actor.providerId, playerId))) throw fail.notFound('Student')
      await requireConnectedPlayer(db, actor.providerId, player.id)
      await requireReportPairNotBlocked(db, await providerUserId(db, actor.providerId), player.userId ?? player.guardianUserId!)
      await requireCanReach(db, actor.providerId, player.userId ?? player.guardianUserId!)
      const [existing] = await db.query<{ id: string; status: string }>(
        `SELECT id, status FROM bookings WHERE session_id = $1 AND player_id = $2 AND status NOT IN ('cancelled', 'expired', 'declined')`,
        [sessionId, playerId])
      if (existing) {
        if (existing.status !== 'invited') throw fail.conflict('They’re already on this session.', { reason: 'already_booked' })
        return { bookingId: existing.id, status: 'invited' as const, sessionId }
      }
      const offering = await getOffering(db, first.offeringId)
      if (!offering) throw fail.notFound('Session')
      const placed = await tx((t) => inviteToLessons(t, offering, player, [sessionId], true))
      if (!placed) throw fail.conflict('Couldn’t invite them to this session.', { reason: 'invite_failed' })
      return { bookingId: placed.id, status: placed.status, sessionId }
    },
  }),

  'bookings.invitePhone': command({
    summary: 'Text a one-time session invite to a phone number: pending ‘Invited’ row once they join; cancel with clients.removeInvite. Recurring series are refused (seriesScoped:false) — phone holds are offering-scoped in 6.6.',
    access: 'provider',
    mutates: true,
    input: z.object({ sessionId: z.string(), phone: z.string().trim().min(7).max(32), name: optionalText(80) }),
    run: async ({ actor, db }, { sessionId, phone: rawPhone, name }) => {
      const first = await requireOwnSession(db, actor.providerId, sessionId)
      const phone = normalizePhone(rawPhone)
      if (!phone) throw fail.badRequest('Enter a valid phone number.', { reason: 'invalid_phone' })
      const label = name?.trim() || phone
      const offering = await getOffering(db, first.offeringId)
      if (!offering) throw fail.notFound('Session')
      const oneTime = !offering.repeatWeekdays?.length && offering.slotsPerDay === 1
      if (!oneTime) throw fail.badRequest('Phone invites are for one-time sessions.', { reason: 'series_not_supported', seriesScoped: false })
      const account = await playerWithPhone(db, phone)
      const blocked = account ? (await isBlocked(db, actor.providerId, account.userId!)) || (await eitherBlocked(db, actor.userId, account.userId!)) : false
      if (account?.userId && !(await phoneInviteAllowed(db, actor.userId, actor.providerId, account.userId))) {
        throw fail.forbidden('They can’t be reached by phone invites.', { reason: 'not_visible' })
      }
      if (account?.userId && reportV3Enabled()) await requirePairBookable(db, actor.userId, account.userId, account.displayName)
      const connected = account && !blocked ? await isConnected(db, actor.userId, account.userId!) : false
      const inviteId = await tx(async (t) => {
        const { inviteId, fresh } = await holdForPhone(t, actor.providerId, offering.id, phone, label, connected)
        if (fresh && connected && account) await inviteToLessons(t, offering, { ...account, displayName: label }, [sessionId], true)
        return inviteId
      })
      if (!connected) await textInvite(db, inviteId, account?.userId ?? null)
      return { inviteId, seriesScoped: false as const }
    },
  }),

  'bookings.approve': command({
    summary: 'Approve a player’s request to join (outside the level range or unrated).', access: 'provider', mutates: true,
    input: z.object({ bookingId: z.string() }),
    run: async ({ actor, db }, { bookingId }) => {
      const booking = await tx((t) => approveRequest(t, actor.providerId, bookingId))
      const payer = (await maybeOne<{ name: string }>(db, `SELECT display_name AS name FROM users WHERE id = $1`, [booking.bookedByUserId]))?.name ?? booking.playerName
      const session = await requireSession(db, booking.sessionId)
      const name = booking.playerName.trim().split(/\s+/)[0]
      const whenText = `${formatDateTime(session.startsAt, session.timezone, { hour: undefined, minute: undefined }).replace(', ', ' ')}, ${formatTime(session.startsAt, session.timezone)}`
      const outcome = booking.status === 'confirmed' ? 'confirmed' : booking.status === 'waitlisted' ? 'waitlisted' : 'offered'
      return {
        ...booking, message: (booking.status === 'waitlisted' ? ADMIT_COPY.firstInLine : ADMIT_COPY.inTold).replace('{name}', name).replace('{payer}', payer),
        outcome, whenText, confirmedLine: outcome === 'confirmed' ? ADMIT_COPY.inLine.replace(/\{(name|when)\}/g, (_, key: string) => (key === 'name' ? name : whenText)) : null,
      }
    },
  }),

  'bookings.decline': command({
    summary: 'Decline a player’s request to join.', access: 'provider', mutates: true,
    input: z.object({ bookingId: z.string() }),
    run: async ({ actor }, { bookingId }) => {
      const booking = await tx((t) => declineRequest(t, actor.providerId, bookingId))
      return { ...booking, message: ADMIT_COPY.declinedTold.replace('{name}', booking.playerName.trim().split(/\s+/)[0]) }
    },
  }),

  'bookings.attendance': command({
    summary: 'Mark a player attended or no-show. Pay-after bookings are charged when marked attended; no-shows follow your policy unless you waive the fee.',
    access: 'provider',
    mutates: true,
    input: z.object({ bookingId: z.string(), outcome: z.enum(['attended', 'no_show']), waiveFee: z.boolean().default(false) }),
    run: ({ actor, db }, { bookingId, outcome, waiveFee: waive }) =>
      withEffects(db, async (t) => {
        const { booking, effects } = await markAttendance(t, actor.providerId, bookingId, outcome, waive)
        return { result: booking, effects }
      }),
  }),

  'bookings.waiveFee': providerBookingAction('Waive a late-cancel or no-show fee (or an unpaid balance) for a booking.', waiveFee),

  'bookings.markPaid': command({
    summary: 'Record that a player paid you outside the app, and how (cash, Venmo, Zelle).',
    access: 'provider', mutates: true,
    input: z.object({ bookingId: z.string(), method: z.enum(['cash', 'venmo', 'zelle']).nullish() }),
    run: async ({ actor, db }, { bookingId, method }) => {
      const { booking, pages } = await tx(async (t) => {
        const pages = await cancelOpenCheckouts(t, { bookingId })
        return { booking: await markPaidExternally(t, actor.providerId, bookingId, method ?? null), pages }
      })
      await expireCheckouts(pages)
      await closeCheckouts(db, { bookingId })
      return { ...booking, message: MARK_PAID_COPY.done, undoLabel: MARK_PAID_COPY.undo, undoUntil: new Date(Date.now() + UNDO_MINUTES * 60_000) }
    },
  }),
  'bookings.unmarkPaid': command({
    summary: 'Undo Mark paid within 10 minutes, if nothing else happened to that money since (no refund or money sent back). The lesson shows as not paid again.',
    access: 'provider', mutates: true,
    input: z.object({ bookingId: z.string() }),
    run: async ({ actor }, { bookingId }) => ({ ...(await tx((t) => unmarkPaidExternally(t, actor.providerId, bookingId))), message: MARK_PAID_COPY.undone }),
  }),
  'bookings.changePaid': command({
    summary: 'Fix how a player paid you outside the app (any time after Mark paid). Writes a correcting entry; refused once money was sent back. The family isn’t told.',
    access: 'provider', mutates: true,
    input: z.object({ bookingId: z.string(), method: z.enum(['cash', 'venmo', 'zelle']) }),
    run: async ({ actor }, { bookingId, method }) => ({ ...(await tx((t) => changePaidMethod(t, actor.providerId, bookingId, method))), message: PAID_FIX_COPY.changed.replace('{method}', PAY_METHOD_LABELS[method]) }),
  }),
  'bookings.markNotPaid': command({
    summary: 'Put a lesson you marked paid back to not paid (any time). Writes a correcting entry; refused once money was sent back. The family isn’t told.',
    access: 'provider', mutates: true,
    input: z.object({ bookingId: z.string() }),
    run: async ({ actor }, { bookingId }) => ({ ...(await tx((t) => markNotPaid(t, actor.providerId, bookingId))), message: PAID_FIX_COPY.markedNotPaid }),
  }),
  'bookings.admit': providerBookingAction('Admit a player from the waitlist into a full session: adds one place and gives it to them, the same way as when a spot opens.', admitBooking),

  'bookings.markSent': command({
    summary: 'Tell the coach you sent what you owe by Venmo or Zelle. Pauses automatic payment reminders until they mark it paid or say it hasn’t arrived.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField, method: z.enum(SENT_METHODS) }),
    run: async ({ actor, db }, { bookingId, token, method }) => {
      await requirePlayerSide(db, actor, bookingId, token, 'say it was paid')
      await tx((t) => markBookingSent(t, bookingId, method))
      await closeCheckouts(db, { bookingId })
      return getBookingDetail(db, actor, bookingId, token)
    },
  }),

  'bookings.refundSent': command({
    summary: 'Mark a direct refund on your booking as sent (Venmo, Zelle or cash). Optional refundId limits the action to that refund; without it, marks all unsent refunds on the booking. The payer is told; repeating it does nothing.',
    access: 'provider', mutates: true,
    input: z.object({ bookingId: z.string(), refundId: z.string().min(1).max(100).optional() }),
    run: async ({ actor }, { bookingId, refundId }) => ({ sent: await tx((t) => bookingRefundSent(t, actor.providerId, bookingId, actor.userId, refundId)) }),
  }),

  'sessions.roster': command({
    summary: 'Who is booked, waitlisted, or requesting for one of your sessions, with payment status and contact.',
    access: 'provider',
    mutates: false,
    input: z.object({ sessionId: z.string() }),
    run: async ({ actor, db }, { sessionId }) => {
      await requireOwnSession(db, actor.providerId, sessionId)
      return listRoster(db, actor.providerId, sessionId)
    },
  }),

  'sessions.cancel': command({
    summary: 'Cancel one session (rain, illness): everyone booked is notified and refunded in full or has their credit returned.',
    access: 'provider',
    mutates: true,
    input: z.object({ sessionId: z.string(), reason: optionalText(300) }),
    run: ({ actor, db }, { sessionId, reason }) =>
      withEffects(db, async (t) => {
        const { notified, effects } = await cancelSession(t, actor.providerId, sessionId, reason, { announce: true })
        return { result: { cancelled: 1, notified, message: cancelDoneText(1, notified) }, effects }
      }),
  }),

  'sessions.cancelDay': command({
    summary: 'Rain-out: cancel all of your sessions on a date (YYYY-MM-DD, your time zone), notifying and refunding everyone.',
    access: 'provider',
    mutates: true,
    input: z.object({ date: z.iso.date(), reason: optionalText(300) }),
    run: async ({ actor, db }, { date, reason }) => {
      const tz = (await maybeOne<{ tz: string }>(db, `SELECT timezone AS tz FROM providers WHERE id = $1`, [actor.providerId]))!.tz
      const ids = (await db.query<{ id: string }>(
        `SELECT id FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at >= $2 AND starts_at < $3 AND starts_at > $4::timestamptz`,
        [actor.providerId, zonedToUtc(date, '00:00', tz), zonedToUtc(addDays(date, 1), '00:00', tz), businessNow()])).map((r) => r.id)
      let notified = 0
      for (const id of ids) {
        notified += await withEffects(db, async (t) => {
          const outcome = await cancelSession(t, actor.providerId, id, reason ?? 'Rained out', { announce: true })
          return { result: outcome.notified, effects: outcome.effects }
        })
      }
      return { cancelled: ids.length, notified, message: cancelDoneText(ids.length, notified) }
    },
  }),
}

async function tellAddedSeries(db: Db, first: SessionView, player: { id: string; userId: string | null; guardianUserId: string | null; displayName: string }, added: { sessionId: string; status: string; bookingId?: string }[]): Promise<void> {
  const userId = player.userId ?? player.guardianUserId!
  const sessions = await db.query<{ startsAt: Date }>(`SELECT starts_at AS "startsAt" FROM sessions WHERE id = ANY($1) ORDER BY starts_at`, [added.map((a) => a.sessionId)])
  const who = player.userId === userId ? 'you' : player.displayName.trim().split(/\s+/)[0] || player.displayName
  const { days, range } = spanText(sessions, first.timezone)
  const invited = added.filter((a) => a.status === 'invited').length
  const title = TOLD_COPY.addedSeriesNotice.replace('{coach}', first.providerName).replace('{who}', who).replace('{n}', String(added.length)).replace('{lessons}', lessonsNoun(first.kind)).replace('{days}', days).replace('{range}', range)
  const body = [first.priceCents > 0 ? `${formatMoney(first.priceCents)} each.` : '', invited ? `${BOOKING_COPY.confirmAll.replace('{n}', String(invited))}.` : ''].filter(Boolean).join(' ')
  await enqueue(db, { userId, kind: invited ? 'booking.invited' : 'booking.confirmed', title, body, link: bookingPath(added[0].bookingId!), dedupeKey: `added-series:${first.offeringId}:${player.id}:${added[0].sessionId}` })
}
