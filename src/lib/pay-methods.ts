export type PayMethod = 'card' | 'venmo' | 'zelle' | 'cash'
export const PAY_METHODS: readonly PayMethod[] = ['card', 'venmo', 'zelle', 'cash']
export type CardTiming = 'at_booking' | 'after_session' | 'day_before'
export type OfferingCardTiming = 'at_booking' | 'after_session'
export const CARD_TIMINGS: readonly OfferingCardTiming[] = ['at_booking', 'after_session']

export type Collection = 'none' | 'card_now' | 'card_after' | 'direct'
export function collectionOf(choice: { payMethod: PayMethod | null; cardTiming?: CardTiming | null }): Collection {
  if (!choice.payMethod) return 'none'
  if (choice.payMethod !== 'card') return 'direct'
  return choice.cardTiming === 'after_session' || choice.cardTiming === 'day_before' ? 'card_after' : 'card_now'
}

export type DirectMethod = 'venmo' | 'zelle' | 'cash'
export type SentMethod = 'venmo' | 'zelle'
export const SENT_METHODS = ['venmo', 'zelle'] as const
