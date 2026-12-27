export function campCancelSentence(refund: { fullRefundDaysBefore: number; lateRefundPct: number }): string {
  if (refund.lateRefundPct >= 100) return 'Free to cancel until it starts.'
  if (refund.fullRefundDaysBefore <= 0) return 'Free to cancel until the first day. Once it has started, it’s the full price.'
  const free = `Free to cancel until ${refund.fullRefundDaysBefore} ${refund.fullRefundDaysBefore === 1 ? 'day' : 'days'} before the first day.`
  if (refund.lateRefundPct === 50) return `${free} After that, the late fee is half the price. Once it has started, it’s the full price.`
  if (refund.lateRefundPct <= 0) return `${free} After that, the late fee is the full price. Once it has started, it’s the full price.`
  return `${free} After that, the late fee is ${100 - refund.lateRefundPct}% of the price. Once it has started, it’s the full price.`
}
