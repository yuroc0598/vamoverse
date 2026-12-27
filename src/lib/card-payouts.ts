import type { PayoutStatus } from '@/api/types.gen'

export interface CardPayoutsView {
  connected: boolean
  last4: string | null
}

export function cardPayoutsView(status: PayoutStatus): CardPayoutsView {
  const connected = status.chargesEnabled && status.payoutsEnabled
  return { connected, last4: connected ? status.bankLast4 : null }
}
