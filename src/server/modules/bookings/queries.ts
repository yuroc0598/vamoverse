import { maybeOne, type Db } from '../../db'
import { cardQuote, type CardQuote } from '@/lib/fees'
import { fail } from '../../errors'
import { SESSION_SELECT, getSession, type SessionView } from '../schedule/sessions'
import type { Actor } from '../users/accounts'
import { BOOKING_COLUMNS, cancellationTerms, requireBooking, type Booking, type CancellationTerms } from './engine'
import { bookingHeadline, type BookingHeadline } from './headline'
import { verifyBookingToken } from './links'
import { OPEN_STATUSES } from './status'
import type { Tier } from '@/lib/format'
import { playerRatings, type Rating } from '../users/players'
import { canRemind, getOwed, OWED_AMOUNT_SQL, OWED_SQL, PLAYER_OWES_SQL } from './owed'
import { claimFor, claimColumns, sentClaimOf, unclaimed, type ClaimColumns, type HowToPay, type SentClaim } from '../payments/direct'
import { refundsFor, refundSumsSql, refundViews, type RefundDue, type RefundSent, type RefundSums } from '../payments/refunds-due'
import { bookingHowToPay } from './sent'

export type BookingAccess = 'owner' | 'provider'

export async function bookingAccess(db: Db, actor: Actor, booking: Booking, token?: string | null): Promise<BookingAccess> {
  if (actor.providerId === booking.providerId) return 'provider'
  if (actor.userId === booking.bookedByUserId) return 'owner'
  const managed = booking.playerId && await maybeOne(db, `SELECT 1 FROM players WHERE id = $1 AND (user_id = $2 OR guardian_user_id = $2)`, [booking.playerId, actor.userId])
  if (managed) return 'owner'
  if (verifyBookingToken(booking.id, token)) {
    throw fail.forbidden('This booking belongs to another account. Sign in with the mobile number or email it was booked with.', { reason: 'booking_other_account' })
  }
  throw fail.notFound('Booking')
}

export interface BookingDetail {
  booking: Booking
  session: SessionView
  playerName: string
  pendingPayment: boolean
  refundedCents: number
  cancelTerms: CancellationTerms | null
  access: BookingAccess
  headline: BookingHeadline
  balanceDueCents: number
  canPayBalance: boolean
  payByCard: CardQuote | null
  howToPay: HowToPay | null
  refundDirect: RefundDue | null
  refundSent: RefundSent | null
  paidCents: number
}

export async function getBookingDetail(db: Db, actor: Actor, bookingId: string, token?: string | null): Promise<BookingDetail> {
  const booking = await requireBooking(db, bookingId)
  const access = await bookingAccess(db, actor, booking, token)
  const [session, pending, payment, paid] = await Promise.all([
    getSession(db, booking.sessionId),
    maybeOne(db, `SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'pending' AND mode = 'checkout'`, [booking.id]),
    maybeOne<{ n: number }>(db, `SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS n FROM payments WHERE booking_id = $1`, [booking.id]),
    maybeOne<{ n: number }>(db, `SELECT COALESCE(sum(amount_cents + processing_fee_cents), 0)::int AS n FROM payments WHERE booking_id = $1 AND status IN ('succeeded','partially_refunded','refunded','disputed')`, [booking.id]),
  ])
  const open = OPEN_STATUSES.includes(booking.status) && new Date(session!.startsAt).getTime() > Date.now()
  const owed = await getOwed(db, booking.id)
  return {
    balanceDueCents: owed ? unclaimed(owed.amountCents, sentClaimOf(owed)) : 0,
    canPayBalance: Boolean(owed?.canPayByCard) && access !== 'provider' && !sentClaimOf(owed!),
    payByCard: owed?.canPayByCard && access !== 'provider' && !sentClaimOf(owed) ? cardQuote(owed.amountCents) : null,
    howToPay: access === 'provider' ? null : await bookingHowToPay(db, booking, owed),
    ...(access === 'provider' ? { refundDirect: null, refundSent: null } : await refundsFor(db, { bookingId: booking.id }, { playerName: booking.playerName, payeeName: session!.providerName, timeZone: session!.timezone })),
    paidCents: paid?.n ?? 0,
    booking, session: session!, playerName: booking.playerName, pendingPayment: Boolean(pending), refundedCents: payment?.n ?? 0, access,
    cancelTerms: open ? cancellationTerms(booking, session!, { byProvider: access === 'provider', claim: sentClaimOf((await claimFor(db, 'bookings', booking.id))!) }) : null,
    headline: bookingHeadline(booking, session!),
  }
}

export interface MyBooking extends Booking { session: SessionView }

export async function listMyBookings(db: Db, userId: string, scope: 'upcoming' | 'past'): Promise<MyBooking[]> {
  const rows = await db.query<Booking>(
    `SELECT ${BOOKING_COLUMNS} FROM bookings b
     LEFT JOIN players p ON p.id = b.player_id JOIN sessions s ON s.id = b.session_id
     WHERE (b.booked_by_user_id = $1 OR p.user_id = $1 OR p.guardian_user_id = $1)
       AND ${scope === 'upcoming' ? `s.ends_at > now() AND b.status = ANY($2)` : `(s.ends_at <= now() OR NOT (b.status = ANY($2)))`}
     ORDER BY s.starts_at ${scope === 'upcoming' ? 'ASC' : 'DESC'} LIMIT 100`, [userId, OPEN_STATUSES])
  if (!rows.length) return []
  const sessions = await db.query<SessionView>(`${SESSION_SELECT} WHERE s.id = ANY($1)`, [[...new Set(rows.map((r) => r.sessionId))]])
  const byId = new Map(sessions.map((s) => [s.id, s]))
  return rows.map((r) => ({ ...r, session: byId.get(r.sessionId)! }))
}

export interface RosterEntry {
  bookingId: string
  playerId: string | null
  playerName: string
  junior: boolean
  contactName: string
  status: Booking['status']
  payMethod: Booking['payMethod']
  paymentStatus: Booking['paymentStatus']
  priceCents: number
  waitlistedAt: Date | null
  ratings: Rating[]
  tier: Tier | null
  owedCents: number
  lastRemindedAt: Date | null
  canRemind: boolean
  sentClaim: SentClaim | null
  refundDirect: RefundDue | null
  refundSent: RefundSent | null
  actions: RosterActions
}

interface RosterActions {
  markPaid: boolean
  waive: boolean
  remind: boolean
  remove: boolean
  approve: boolean
  decline: boolean
  attendance: boolean
  notReceived: boolean
  refundSent: boolean
}

type RosterRow = Omit<RosterEntry, 'owedCents' | 'canRemind' | 'actions' | 'ratings' | 'sentClaim' | 'refundDirect' | 'refundSent'> & { owed: boolean; playerOwes: boolean; owedAmount: number }
type RosterLevel = { utrSingles: number | null; utrDoubles: number | null; ntrp: number | null; wtn: number | null; utrProfileId: string | null }

function rosterActions(r: RosterRow, started: boolean, remindable: boolean, claimed: boolean): Omit<RosterActions, 'refundSent'> {
  const settledOnline = r.payMethod === 'card' || r.paymentStatus === 'credit'
  return {
    markPaid: r.owed,
    waive: r.owed && r.status !== 'confirmed',
    remind: r.owed && remindable,
    remove: !started && ['confirmed', 'held', 'invited', 'offered', 'waitlisted'].includes(r.status),
    approve: r.status === 'requested',
    decline: r.status === 'requested',
    attendance: started && (r.status === 'confirmed' || ((r.status === 'attended' || r.status === 'no_show') && !settledOnline)),
    notReceived: claimed,
  }
}

export async function listRoster(db: Db, providerId: string, sessionId: string): Promise<RosterEntry[]> {
  const rows = await db.query<RosterRow & RosterLevel & ClaimColumns & RefundSums>(
    `SELECT b.id AS "bookingId", b.player_id AS "playerId", b.player_name AS "playerName", p.guardian_user_id IS NOT NULL AS junior,
       p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn, p.utr_profile_id AS "utrProfileId", p.tier,
       u.display_name AS "contactName",
       b.status, b.pay_method AS "payMethod", b.payment_status AS "paymentStatus", b.price_cents AS "priceCents", b.waitlisted_at AS "waitlistedAt",
       (${OWED_SQL}) AS owed, ${PLAYER_OWES_SQL} AS "playerOwes", ${OWED_AMOUNT_SQL} AS "owedAmount", ${claimColumns('b')},
       (SELECT max(r.sent_at) FROM payment_reminders r WHERE r.booking_id = b.id AND NOT r.skipped) AS "lastRemindedAt",
       ${refundSumsSql('booking_id', 'b.id')}
     FROM bookings b JOIN sessions s ON s.id = b.session_id LEFT JOIN players p ON p.id = b.player_id JOIN users u ON u.id = b.booked_by_user_id
     WHERE b.session_id = $1 AND b.provider_id = $2 AND b.status NOT IN ('expired')
     ORDER BY CASE b.status WHEN 'confirmed' THEN 0 WHEN 'attended' THEN 0 WHEN 'held' THEN 1 WHEN 'invited' THEN 1 WHEN 'offered' THEN 1
       WHEN 'requested' THEN 2 WHEN 'waitlisted' THEN 3 ELSE 4 END, b.waitlisted_at NULLS FIRST, b.created_at`,
    [sessionId, providerId])
  const session = await getSession(db, sessionId)
  const started = Boolean(session) && new Date(session!.startsAt).getTime() <= Date.now()
  return rows.map(({ owed, playerOwes, owedAmount, utrSingles, utrDoubles, ntrp, wtn, utrProfileId, sentMethod, sentAt, sentCents, sentBackCents, notReceivedAt, refundOpenCents, refundOpenMethod, refundSentCents, refundSentMethod, refundSentAt, ...r }) => {
    const remindable = owed && canRemind({ ...r, playerOwes })
    const claim = { sentMethod, sentAt, sentCents, sentBackCents, notReceivedAt }
    const sentClaim = owed && playerOwes ? sentClaimOf(claim) : null
    return {
      ...r, ratings: playerRatings({ utrSingles, utrDoubles, ntrp, wtn, utrProfileId }),
      owedCents: owed ? unclaimed(owedAmount, sentClaim) : 0, canRemind: remindable, sentClaim,
      ...refundViews({ refundOpenCents, refundOpenMethod, refundSentCents, refundSentMethod, refundSentAt }, { playerName: r.playerName, payeeName: session?.providerName ?? '', timeZone: session?.timezone ?? 'UTC' }),
      actions: { ...rosterActions({ ...r, owed, playerOwes, owedAmount }, started, remindable, Boolean(sentClaim)), refundSent: refundOpenCents > 0 },
    }
  })
}
