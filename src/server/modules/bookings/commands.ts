import { z } from 'zod'
import { PAY_METHODS, SENT_METHODS } from '@/lib/pay-methods'
import { payOptionsFor } from '../payments/payhow'
import { command } from '../../commands/define'
import { maybeOne, tx, type Db } from '../../db'
import { fail } from '../../errors'
import { optionalText } from '../../schemas'
import { runEffects } from '../payments/settlement'
import { requireOwnSession, requireSession, type SessionView } from '../schedule/sessions'
import type { Actor } from '../users/accounts'
import { hasLevel, listFamily, requireManagedPlayer, getPlayer, type Player } from '../users/players'
import { creditBalance } from '../packages/packages'
import { zonedToUtc, addDays } from '@/lib/time'
import { isClientOf, isClientUser } from '../clients/clients'
import { balanceCheckoutUrl, bookingCheckoutUrl } from './checkout'
import {
  acceptInvite, approveRequest, cancelBooking, cancelSession, declineInvite, declineRequest, lockSession, markAttendance,
  markPaidExternally, placeBooking, requireBooking, waiveFee, type Effects,
} from './engine'
import { bookingPath } from './links'
import { checkEligibility } from './eligibility'
import { bookingAccess, getBookingDetail, listMyBookings, listRoster } from './queries'
import { bookingNotReceived, bookingRefundSent, markBookingSent } from './sent'

async function withEffects<T>(db: Db, fn: (t: Db) => Promise<{ result: T; effects: Effects }>): Promise<T> {
  const { result, effects } = await tx(fn)
  await runEffects(db, effects)
  return result
}

async function assertCanSee(db: Db, session: SessionView, actor: Actor | null): Promise<void> {
  if (session.visibility === 'public') return
  if (session.visibility === 'clients' && actor && (actor.providerId === session.providerId || (await isClientUser(db, session.providerId, actor.userId)))) return
  throw fail.forbidden(session.visibility === 'invite' ? 'This session is by invitation from the coach.' : 'This session is for the coach’s current students.')
}

const tokenField = z.string().max(64).nullish()

async function requirePlayerSide(db: Db, actor: Actor, bookingId: string, token: string | null | undefined, verb: string) {
  const booking = await requireBooking(db, bookingId)
  if (await bookingAccess(db, actor, booking, token) === 'provider') throw fail.forbidden(`Only the player can ${verb}.`)
  return booking
}

function familyEligibility(session: SessionView, player: Player) {
  if (!hasLevel(player)) return { eligible: false, needsApproval: false, reason: 'rating_or_tier_missing', message: `Add a rating or level to ${player.displayName}’s profile first.` }
  const e = checkEligibility(session, player)
  return e.ok
    ? { eligible: true, needsApproval: e.needsApproval, reason: null, message: e.reason ?? null }
    : { eligible: false, needsApproval: false, reason: 'not_eligible', message: e.reason }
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
           ORDER BY b.created_at DESC`, [sessionId, actor.userId])
        : []
      if (!mine.length && actor?.providerId !== session.providerId) await assertCanSee(db, session, actor)
      return {
        session: { ...session, payOptions: payOptionsFor(session) },
        family: actor ? (await listFamily(db, actor)).map((p) => ({ ...p, eligibility: familyEligibility(session, p) })) : [],
        bookings: mine,
        credits: actor && session.acceptsCredits ? await creditBalance(db, actor.userId, session.providerId, session.kind) : 0,
        isOwner: actor?.providerId === session.providerId,
        bookable: session.status === 'scheduled' && session.offeringStatus === 'active' && new Date(session.startsAt).getTime() > Date.now(),
      }
    },
  }),

  'bookings.create': command({
    summary: 'Book a session for yourself or a junior you manage. `method` is one of the session’s payOptions (needed when there are several, unless a package credit pays). Card returns a checkout link when payment is needed; Venmo, Zelle and cash book right away and are paid to the coach.',
    access: 'public',
    verifiedPhone: 'required',
    mutates: true,
    input: z.object({
      sessionId: z.string(),
      playerId: z.string().optional(),
      useCredit: z.boolean().default(true),
      method: z.enum(PAY_METHODS).nullish(),
    }),
    run: async ({ actor, db }, input) => {
      if (!actor) throw fail.unauthorized('Sign in to book. It takes a minute with your mobile number.', { reason: 'sign_in_required' })
      const player = await requireManagedPlayer(db, actor, input.playerId ?? actor.playerId)
      requireLevel(player)
      const placed = await tx(async (t) => {
        const session = await lockSession(t, input.sessionId)
        await assertCanSee(t, session, actor)
        return placeBooking(t, { session, player, bookedByUserId: actor.userId, useCredit: input.useCredit, method: input.method })
      })
      const checkoutUrl = placed.paymentId ? await bookingCheckoutUrl(db, placed.booking.id) : null
      return { booking: placed.booking, message: placed.message, checkoutUrl, manageUrl: bookingPath(placed.booking.id) }
    },
  }),

  'bookings.mine': command({
    summary: 'Your bookings (and your juniors’): upcoming or past.',
    access: 'user',
    mutates: false,
    input: z.object({ scope: z.enum(['upcoming', 'past']).default('upcoming') }),
    run: ({ actor, db }, { scope }) => listMyBookings(db, actor.userId, scope),
  }),

  'bookings.get': command({
    summary: 'Get one booking with its session, payment state, and what cancelling would cost.',
    access: 'user',
    mutates: false,
    input: z.object({ bookingId: z.string(), token: tokenField }),
    run: ({ actor, db }, { bookingId, token }) => getBookingDetail(db, actor, bookingId, token),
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
      return { checkoutUrl: await bookingCheckoutUrl(db, bookingId) }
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
      return { checkoutUrl: await balanceCheckoutUrl(db, bookingId) }
    },
  }),

  'bookings.acceptInvite': command({
    summary: 'Accept a coach’s invitation (optionally every invite in that series), choosing how you’ll pay (`method`) when the session offers several. Uses a credit or saved card when available; otherwise returns a payment link.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField, allInSeries: z.boolean().default(false), method: z.enum(PAY_METHODS).nullish() }),
    run: async ({ actor, db }, { bookingId, token, allInSeries, method }) => {
      const booking = await requirePlayerSide(db, actor, bookingId, token, 'accept')
      if (booking.playerId) requireLevel((await getPlayer(db, booking.playerId))!)
      const ids = allInSeries
        ? (await db.query<{ id: string }>(`SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id
            WHERE b.offering_id = $1 AND b.player_id = $2 AND b.status = 'invited' ORDER BY s.starts_at`, [booking.offeringId, booking.playerId])).map((r) => r.id)
        : [bookingId]
      let firstCheckout: string | null = null
      let confirmed = 0
      for (const id of ids) {
        const result = await tx((t) => acceptInvite(t, id, method))
        if (result.booking.status === 'confirmed') confirmed++
        else if (!firstCheckout && result.needsPayment) firstCheckout = id
      }
      return { confirmed, checkoutUrl: firstCheckout ? await bookingCheckoutUrl(db, firstCheckout) : null }
    },
  }),

  'bookings.cancel': command({
    summary: 'Cancel a booking. Players get refunds/credits per the cancellation policy; coaches removing a player always refund in full.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField, waiveFee: z.boolean().default(false) }),
    run: async ({ actor, db }, { bookingId, token, waiveFee: waive }) => {
      const access = await bookingAccess(db, actor, await requireBooking(db, bookingId), token)
      return withEffects(db, async (t) => {
        const { booking, terms, effects } = await cancelBooking(t, bookingId, { byProvider: access === 'provider', waiveFee: access === 'provider' && waive })
        return { result: { booking, summary: terms.summary }, effects }
      })
    },
  }),

  'bookings.declineInvite': command({
    summary: 'Decline a coach’s invitation to a session.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField }),
    run: async ({ actor, db }, { bookingId, token }) => {
      await requirePlayerSide(db, actor, bookingId, token, 'decline')
      return tx((t) => declineInvite(t, bookingId))
    },
  }),

  'bookings.addPlayer': command({
    summary: 'Add one of your students (or their junior) to a session — optionally every future session in the series (e.g. “book Maya Thursdays at 3”).',
    access: 'provider',
    mutates: true,
    input: z.object({ sessionId: z.string(), playerId: z.string(), allFuture: z.boolean().default(false) }),
    run: async ({ actor, db }, { sessionId, playerId, allFuture }) => {
      const first = await requireOwnSession(db, actor.providerId, sessionId)
      const player = await getPlayer(db, playerId)
      if (!player || !(await isClientOf(db, actor.providerId, playerId))) {
        throw fail.notFound('Student')
      }
      const sessionIds = allFuture
        ? (await db.query<{ id: string }>(`SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at >= $2 ORDER BY starts_at`, [first.offeringId, first.startsAt])).map((r) => r.id)
        : [sessionId]
      const results = []
      for (const id of sessionIds) {
        results.push(await tx(async (t) => {
          const session = await lockSession(t, id)
          const placed = await placeBooking(t, { session, player, bookedByUserId: player.userId ?? player.guardianUserId!, useCredit: true, byProvider: true })
          return { sessionId: id, status: placed.booking.status }
        }).catch((error) => ({ sessionId: id, status: 'skipped' as const, reason: error instanceof Error ? error.message : 'Could not add' })))
      }
      return { added: results.filter((r) => r.status !== 'skipped').length, results }
    },
  }),

  'bookings.approve': providerBookingAction('Approve a player’s request to join (outside the level range or unrated).', approveRequest),

  'bookings.decline': providerBookingAction('Decline a player’s request to join.', declineRequest),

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

  'bookings.markPaid': providerBookingAction('Record that a player paid you outside the app (cash, Venmo, Zelle).', markPaidExternally),

  'bookings.markSent': command({
    summary: 'Tell the coach you sent what you owe by Venmo or Zelle. Pauses automatic payment reminders until they mark it paid or say it hasn’t arrived.',
    access: 'user',
    mutates: true,
    input: z.object({ bookingId: z.string(), token: tokenField, method: z.enum(SENT_METHODS) }),
    run: async ({ actor, db }, { bookingId, token, method }) => {
      await requirePlayerSide(db, actor, bookingId, token, 'say it was paid')
      await tx((t) => markBookingSent(t, bookingId, method))
      return getBookingDetail(db, actor, bookingId, token)
    },
  }),

  'bookings.refundSent': command({
    summary: 'Mark the money you were told to give back directly (Venmo, Zelle or cash) as sent. The player is told; repeating it does nothing.',
    access: 'provider', mutates: true,
    input: z.object({ bookingId: z.string() }),
    run: async ({ actor }, { bookingId }) => ({ sent: await tx((t) => bookingRefundSent(t, actor.providerId, bookingId, actor.userId)) }),
  }),

  'bookings.notReceived': providerBookingAction('Tell a player their Venmo or Zelle payment hasn’t arrived yet. Payment reminders start again.', bookingNotReceived),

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
        const { notified, effects } = await cancelSession(t, actor.providerId, sessionId, reason)
        return { result: { cancelled: 1, notified }, effects }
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
        `SELECT id FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at >= $2 AND starts_at < $3 AND starts_at > now()`,
        [actor.providerId, zonedToUtc(date, '00:00', tz), zonedToUtc(addDays(date, 1), '00:00', tz)])).map((r) => r.id)
      let notified = 0
      for (const id of ids) {
        notified += await withEffects(db, async (t) => {
          const outcome = await cancelSession(t, actor.providerId, id, reason ?? 'Rained out')
          return { result: outcome.notified, effects: outcome.effects }
        })
      }
      return { cancelled: ids.length, notified }
    },
  }),
}
