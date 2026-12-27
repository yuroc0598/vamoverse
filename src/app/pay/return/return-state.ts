export type ReturnState = 'paid' | 'cancelled' | 'checking'

export function returnStateOf(status: string | undefined): ReturnState {
  if (status === 'paid' || status === 'card_saved') return 'paid'
  if (status === 'cancelled') return 'cancelled'
  return 'checking'
}

export function returnTarget(to: string, state: ReturnState): string {
  if (state === 'paid') return to
  const url = new URL(to, 'https://app.invalid')
  url.searchParams.set('checkout', state === 'cancelled' ? 'cancelled' : 'checking')
  return `${url.pathname}${url.search}${url.hash}`
}

export type CheckoutNotice = 'cancelled' | 'checking' | null

export function checkoutNoticeOf(query: { checkout?: string; cancelled?: string }): CheckoutNotice {
  if (query.checkout === 'checking') return 'checking'
  if (query.checkout === 'cancelled' || query.cancelled) return 'cancelled'
  return null
}
