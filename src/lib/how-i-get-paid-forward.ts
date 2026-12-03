const LEGACY = new Set(['#how', '#card', '#venmo', '#zelle', '#cash'])
export const HOW_I_GET_PAID_PATH = '/money/how-i-get-paid'

export function legacyHowTarget(search: string, hash: string): string | null {
  const returned = new URLSearchParams(search).get('returned')
  const query = returned ? `?returned=${encodeURIComponent(returned)}` : ''
  if (LEGACY.has(hash)) return `${HOW_I_GET_PAID_PATH}${query}${hash}`
  if (!hash && returned) return `${HOW_I_GET_PAID_PATH}${query}#card`
  return null
}
