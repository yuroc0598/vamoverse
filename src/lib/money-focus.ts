import { ANY_REFUND, paymentDetailsPath } from '@/lib/payment-details'

/**
 * Chat lines about money carry a plain `/money` path (old native clients
 * match it exactly). The web opens the payment itself, or its refund, from
 * the ids of the line.
 */
export function moneyFocusHref(path: string | null, bookingId: string | null, registrationId: string | null, refund = false): string | null {
  if (path !== '/money') return path
  if (bookingId) return paymentDetailsPath('booking', bookingId, refund ? ANY_REFUND : null)
  return registrationId ? paymentDetailsPath('registration', registrationId, refund ? ANY_REFUND : null) : path
}
