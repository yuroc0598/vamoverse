/**
 * Web-only Money deep link: chat update actions carry a plain `/money` path
 * (frozen server contract — old native clients match it exactly). The web
 * appends its own focus key from the update's additive ids so Money opens on
 * the exact ledger row (`ref = bookingId ?? registrationId`).
 */
export function moneyFocusHref(path: string | null, bookingId: string | null, registrationId: string | null): string | null {
  if (!path) return null
  if (path !== '/money') return path
  const ref = bookingId ?? registrationId
  return ref ? `/money?focus=${ref}` : path
}
