import { maybeOne, type Db } from '../../db'
import { fail } from '../../errors'
import type { SessionView } from '../schedule/sessions'
import { creditBalance, lockUsableCredit, spendCredit, type CreditTarget } from '../packages/packages'
import type { Booking } from './engine'

function prepaidTarget(session: SessionView): CreditTarget | null {
  if (session.kind === 'private' && session.capacity !== 1) return null
  if (session.kind !== 'private' && session.kind !== 'hitting') return { kind: session.kind, durationMinutes: null }
  const minutes = (new Date(session.endsAt).getTime() - new Date(session.startsAt).getTime()) / 60_000
  return Number.isInteger(minutes) ? { kind: session.kind, durationMinutes: minutes } : null
}

export function requirePrepaidChoice(session: SessionView, method: string | null | undefined, single: boolean): CreditTarget {
  if (method) throw fail.badRequest('Choose either a prepaid lesson or another way to pay.', { reason: 'prepaid_with_method' })
  const target = prepaidTarget(session)
  if (!single || !session.acceptsCredits || session.priceCents <= 0 || !target) throw fail.badRequest('Prepaid can only be used for one eligible lesson.', { reason: 'prepaid_not_eligible' })
  return target
}

export async function prepaidBalance(db: Db, userId: string, session: SessionView): Promise<number> {
  const target = prepaidTarget(session)
  return session.acceptsCredits && session.priceCents > 0 && target ? creditBalance(db, userId, session.providerId, target) : 0
}

export async function takePrepaidLesson(t: Db, userId: string, session: SessionView): Promise<string> {
  const target = requirePrepaidChoice(session, null, true)
  const credit = await lockUsableCredit(t, userId, session.providerId, target)
  if (!credit) throw fail.conflict('No eligible prepaid lessons left. Choose another way to pay.', { reason: 'prepaid_unavailable' })
  await spendCredit(t, credit)
  return credit
}

export function canUsePrepaidForBooking(booking: Booking, session: SessionView): boolean {
  return booking.orderId === null && booking.priceCents > 0 && booking.paymentStatus === 'due'
    && (booking.status === 'confirmed' || booking.status === 'attended') && session.status === 'scheduled'
    && session.acceptsCredits && prepaidTarget(session) !== null
}

export async function prepaidPaymentBlock(db: Db, bookingId: string): Promise<'claim_pending' | 'card_checkout_pending' | 'payment_in_progress' | null> {
  const state = await maybeOne<{ claimed: boolean; checkout: boolean; paid: boolean; partial: boolean }>(db, `SELECT
    b.sent_at IS NOT NULL AS claimed,
    EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.mode = 'checkout' AND p.status = 'pending') AS checkout,
    EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id AND p.purpose <> 'card_setup'
      AND p.status IN ('pending','succeeded','partially_refunded','refunded','disputed')) AS paid,
    b.balance_due_cents IS NOT NULL AS partial
    FROM bookings b WHERE b.id = $1`, [bookingId])
  if (state?.claimed) return 'claim_pending'
  if (state?.checkout) return 'card_checkout_pending'
  return state?.paid || state?.partial ? 'payment_in_progress' : null
}
