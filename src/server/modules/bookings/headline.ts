import { formatDateTime } from '@/lib/time'
import { collectionOf } from '@/lib/pay-methods'
import { BOOKING_COPY } from '@/lib/format'
import type { Booking } from './engine'
import type { SessionView } from '../schedule/sessions'

export interface BookingHeadline {
  tone: 'good' | 'wait' | 'bad'
  title: string
  body: string | null
}

export function bookingHeadline(booking: Booking, session: SessionView): BookingHeadline {
  const until = (d: Date | string | null) => (d ? formatDateTime(d, session.timezone) : 'soon')
  const good = (title: string, body: string | null = null): BookingHeadline => ({ tone: 'good', title, body })
  const wait = (title: string, body: string | null = null): BookingHeadline => ({ tone: 'wait', title, body })
  const bad = (title: string, body: string | null = null): BookingHeadline => ({ tone: 'bad', title, body })
  const owesDirect = booking.paymentStatus === 'due' && collectionOf(booking) === 'direct'
  switch (booking.status) {
    case 'confirmed':
      if (booking.paymentStatus === 'failed') return wait('You’re booked', 'The payment didn’t go through. Update your card or pay another way below.')
      if (owesDirect) return wait(`You’re booked · pay ${session.providerName}`)
      return good(booking.paymentStatus === 'due' && collectionOf(booking) === 'card_after' ? 'Booked; you’ll be charged after the session' : 'You’re booked')
    case 'attended':
      if (owesDirect) return wait(`Session completed · pay ${session.providerName}`)
      return good('Session completed', booking.paymentStatus === 'failed' ? 'The payment didn’t go through. Update your card below.' : null)
    case 'held': return wait(collectionOf(booking) === 'card_now' ? 'Finish paying to confirm' : 'Save a card to confirm', `Your spot is held until ${until(booking.holdExpiresAt)}.`)
    case 'offered': return wait('A spot opened for you', `Claim it by ${until(booking.offerExpiresAt)}.`)
    case 'invited': return wait(`${session.providerName} added you`, `${BOOKING_COPY.confirmBy.replace('{when}', until(booking.offerExpiresAt))}.`)
    case 'requested': return wait('Waiting for the coach to confirm', 'We’ll text and email you as soon as they do.')
    case 'waitlisted': return wait('You’re on the waitlist', 'If a spot opens we’ll let you know right away. Nothing is charged until then.')
    case 'no_show': return bad('Marked as a no-show')
    case 'declined': return bad('Not booked', 'Check the coach’s page for other times.')
    case 'expired': return bad('This hold expired', booking.paymentStatus === 'refunded' ? 'The spot was taken; you were refunded in full.' : 'Book again any time.')
    default: return bad('Cancelled', booking.paymentStatus === 'refunded' ? 'Refunded.' : null)
  }
}
