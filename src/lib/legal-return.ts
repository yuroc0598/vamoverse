export const LEGAL_HUB = '/settings/legal'

export const LEGAL_FROM_SETTINGS = 'settings'

export function legalReturnHref(from: unknown): string | null {
  return from === LEGAL_FROM_SETTINGS ? LEGAL_HUB : null
}

export function legalDocumentHref(path: '/terms' | '/privacy'): string {
  return `${path}?from=${LEGAL_FROM_SETTINGS}`
}
