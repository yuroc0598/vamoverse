export function processingFeeCents(priceCents: number): number {
  if (priceCents <= 0) return 0
  return Math.floor(((priceCents + 30) * 1000 + 970) / 971) - priceCents
}

export function cardFeeNow(amountCents: number, booking: { priceCents: number; feeShareCents: number | null } | null = null): number {
  return booking && booking.feeShareCents != null && amountCents === booking.priceCents ? booking.feeShareCents : processingFeeCents(amountCents)
}

export interface CardQuote { amountCents: number; processingFeeCents: number; totalCents: number }

export function cardQuote(amountCents: number): CardQuote {
  const fee = processingFeeCents(amountCents)
  return { amountCents, processingFeeCents: fee, totalCents: amountCents + fee }
}

export const processingFeeSql = (priceCol: string) =>
  `(CASE WHEN ${priceCol} > 0 THEN floor(((${priceCol} + 30) * 1000 + 970) / 971)::int - ${priceCol} ELSE 0 END)`
