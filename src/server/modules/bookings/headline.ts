import { formatDateTime } from '@/lib/time'
import { collectionOf } from '@/lib/pay-methods'
import { BOOKING_COPY, HOLD_COPY, TO_PAY_COPY, formatMoney } from '@/lib/format'
import type { Booking } from './engine'
import { businessNow } from '../../business-clock'
import { cashWhen, dueAfterFailure, payDeadline } from './owed'
import type { SessionView } from '../schedule/sessions'

export const NEUTRAL_BOOKED = 'You’re booked'

export interface BookingHeadline {
  tone: 'good' | 'wait' | 'bad'
  title: string
  body: string | null
}

export function bookingHeadline(booking: Booking, session: SessionView, opts: { playerIsBooker?: boolean; claimText?: string | null; waitText?: string | null; requestText?: string | null; cardDueCents?: number | null; orCard?: { plainCents: number; how: string } | null; failedAt?: Date | null; owedCents?: number | null } = {}): BookingHeadline {
  const until = (d: Date | string | null) => (d ? formatDateTime(d, session.timezone) : 'soon')
  const good = (title: string, body: string | null = null): BookingHeadline => ({ tone: 'good', title, body })
  const wait = (title: string, body: string | null = null): BookingHeadline => ({ tone: 'wait', title, body })
  const bad = (title: string, body: string | null = null): BookingHeadline => ({ tone: 'bad', title, body })
  const owesDirect = booking.paymentStatus === 'due' && collectionOf(booking) === 'direct'
  const toPay = formatMoney(opts.cardDueCents ?? booking.priceCents + booking.processingFeeCents)
  const declined = () => opts.orCard
    ? bad(BOOKING_COPY.declinedTitle.replace('{amount}', formatMoney(opts.orCard.plainCents)), [`${opts.orCard.how.charAt(0).toUpperCase()}${opts.orCard.how.slice(1)}.`, dueLine()].filter(Boolean).join(' '))
    : bad(BOOKING_COPY.declinedTitle.replace('{amount}', toPay), [BOOKING_COPY.declinedBody.replace('{amount}', toPay).replace('{coach}', session.providerName.trim().split(/\s+/)[0] || session.providerName), dueLine()].filter(Boolean).join(' '))
  const dueLine = () => {
    if (!session.startsAt) return null
    const deadline = dueAfterFailure(payDeadline(session, session.cancelWindowHours ?? 0, booking.payMethod, booking.cardTiming), opts.failedAt)
    const day = formatDateTime(deadline, session.timezone, { hour: undefined, minute: undefined })
    return (deadline.getTime() > businessNow().getTime() ? BOOKING_COPY.payByDay : BOOKING_COPY.wasDueDay).replace('{when}', day)
  }
  switch (booking.status) {
    case 'confirmed':
      if ((booking.paymentStatus === 'failed' || owesDirect) && opts.claimText) return wait(BOOKING_COPY.claimPendingTitle.replace('{coach}', session.providerName.trim().split(/\s+/)[0] || session.providerName), opts.claimText)
      if (booking.paymentStatus === 'failed') return declined()
      if (owesDirect) {
        const deadline = payDeadline(session, session.cancelWindowHours, booking.payMethod, booking.cardTiming)
        if (deadline.getTime() > businessNow().getTime()) {
          const by = formatDateTime(deadline, session.timezone)
          const body = booking.payMethod === 'cash' ? `${TO_PAY_COPY.bringCash.replace('{amount}', formatMoney(opts.owedCents ?? booking.priceCents)).replace('{when}', cashWhen(session.startsAt, session.timezone))}.` : BOOKING_COPY.payByBody.replace('{when}', by)
          return wait(BOOKING_COPY.payByTitle.replace('{coach}', session.providerName).replace('{when}', by), body)
        }
        return wait(`You’re booked · pay ${session.providerName}`)
      }
      return good(booking.paymentStatus === 'due' && collectionOf(booking) === 'card_after' ? 'Booked; you’ll be charged afterwards' : NEUTRAL_BOOKED)
    case 'attended':
      if ((booking.paymentStatus === 'failed' || owesDirect) && opts.claimText) return wait(BOOKING_COPY.claimPendingTitle.replace('{coach}', session.providerName.trim().split(/\s+/)[0] || session.providerName), opts.claimText)
      if (owesDirect) return wait(`Done · pay ${session.providerName}`)
      if (booking.paymentStatus === 'failed') return declined()
      return good('Done')
    case 'held': return wait(collectionOf(booking) === 'card_now' ? 'Finish paying to confirm' : 'Save a card to confirm', `Your spot is held until ${until(booking.holdExpiresAt)}.`)
    case 'offered': return wait('A spot opened for you', `Take it by ${until(booking.offerExpiresAt)}.`)
    case 'invited': return wait(`${session.providerName} added ${opts.playerIsBooker === false ? booking.playerName.trim().split(/\s+/)[0] : 'you'}`, `${BOOKING_COPY.confirmBy.replace('{when}', until(booking.offerExpiresAt))}.`)
    case 'requested': return wait('Waiting for the coach to confirm', opts.requestText ?? 'We’ll text and email you as soon as they do.')
    case 'waitlisted': return wait('You’re on the waitlist', opts.waitText ?? 'If a spot opens we’ll let you know right away. Nothing is charged until then.')
    case 'no_show': return bad('Marked as a no-show')
    case 'declined': return bad('Not booked', 'Check the coach’s page for other times.')
    case 'expired': return bad(booking.waitlistedAt ? 'This hold expired' : HOLD_COPY.notHeld, booking.paymentStatus === 'refunded' ? 'The spot was taken; you were refunded in full.' : 'Book again any time.')
    default: return bad('Cancelled', booking.paymentStatus === 'refunded' ? 'Refunded.' : null)
  }
}
