export type OfferingKind = 'coach' | 'hitter'
export type OfferingStep = 'offer' | 'hours' | 'pay' | 'cancel' | 'page'

export const STEP_ORDER: OfferingStep[] = ['offer', 'hours', 'pay', 'cancel', 'page']

export const entryHref = (next?: string | null): string => `/settings/business?welcome=1${next ? `&next=${encodeURIComponent(next)}` : ''}`
export const stepHref = (forOffering: OfferingKind, step: OfferingStep, next?: string | null): string =>
  `/settings/business?welcome=1&for=${forOffering}&step=${step}${next ? `&next=${encodeURIComponent(next)}` : ''}`
