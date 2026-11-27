import { PAY_COPY, PAY_METHOD_LABELS, formatMoney } from '@/lib/format'
import { formatDateTime } from '@/lib/time'
import type { SentClaim } from '@/server/modules/payments/direct'

export function sentClaimText(claim: SentClaim, timeZone: string): string {
  return PAY_COPY.sentClaim
    .replace('{amount}', formatMoney(claim.amountCents))
    .replace('{method}', PAY_METHOD_LABELS[claim.method])
    .replace('{when}', formatDateTime(claim.at, timeZone, { weekday: undefined }))
}

export function SentClaimLine({ claim, timeZone }: { claim: SentClaim | null; timeZone: string }) {
  if (!claim) return null
  return <span className="text-xs font-medium text-blue-700">{sentClaimText(claim, timeZone)}</span>
}

export function lapsedClaimText(claim: SentClaim): string {
  return PAY_COPY.lapsedClaim.replace('{amount}', formatMoney(claim.amountCents)).replace('{method}', PAY_METHOD_LABELS[claim.method])
}

export function markPaidPrompt(lapsed: SentClaim | null, owedCents: number): string | null {
  if (!lapsed) return null
  const amount = formatMoney(owedCents)
  return PAY_COPY.markPaidLapsedConfirm.replace('{claimed}', formatMoney(lapsed.amountCents)).replace('{method}', PAY_METHOD_LABELS[lapsed.method]).replaceAll('{amount}', amount)
}

export function LapsedClaimLine({ claim }: { claim: SentClaim | null }) {
  if (!claim) return null
  return <span className="text-xs font-medium text-amber-700">{lapsedClaimText(claim)}</span>
}
