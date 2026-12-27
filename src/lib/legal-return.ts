export const LEGAL_HUB = '/settings/legal'

export const LEGAL_FROM_SETTINGS = 'settings'

export const LEGAL_FROM_HUB = 'legal'

export function legalReturnHref(from: unknown): string | null {
  if (from === LEGAL_FROM_HUB) return LEGAL_HUB
  if (from === LEGAL_FROM_SETTINGS) return '/settings'
  return null
}

export function legalDocumentHref(path: '/terms' | '/privacy', from: 'settings' | 'legal' = 'settings'): string {
  return `${path}?from=${from === 'legal' ? LEGAL_FROM_HUB : LEGAL_FROM_SETTINGS}`
}
