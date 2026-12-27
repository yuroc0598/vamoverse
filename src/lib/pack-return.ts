export interface PackReturnStopped {
  reason: string
  lines: string[]
}

export interface PackReturnPurchase {
  id: string
  packageId: string
  paymentStopped: PackReturnStopped | null
}

export interface PackReturnLedger {
  title: string
  lessonsLeft: number | null
}

export type PackReturnState =
  | { state: 'closed' }
  | { state: 'changed'; stopped: PackReturnStopped }
  | { state: 'checking' }
  | { state: 'paid'; name: string; left: number }

export function resolvePackReturn(cancelled: boolean, purchase: PackReturnPurchase | null, ledger: PackReturnLedger | null): PackReturnState | null {
  if (purchase) {
    if (cancelled) return { state: 'closed' }
    if (purchase.paymentStopped && purchase.paymentStopped.lines.length > 0) return { state: 'changed', stopped: purchase.paymentStopped }
    return { state: 'checking' }
  }
  if (cancelled) return null
  if (ledger && ledger.lessonsLeft !== null) return { state: 'paid', name: ledger.title, left: ledger.lessonsLeft }
  return null
}
