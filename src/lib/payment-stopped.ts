export type PaymentStoppedReason = 'total_changed' | 'refund_changed' | 'terms_changed' | 'deadline_changed' | 'version_changed' | 'unverifiable'

export type PaymentStopped = {
  at: string
  reason: PaymentStoppedReason
  lines: string[]
  oldTotalCents: number
  newTotalCents: number
}

export function detailStopped(d: unknown): PaymentStopped | null {
  const v = d as { paymentStopped?: PaymentStopped | null; order?: { paymentStopped?: PaymentStopped | null } | null }
  return v?.paymentStopped ?? v?.order?.paymentStopped ?? null
}
