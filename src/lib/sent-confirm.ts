export function sentReportTitle(told: { amountText: string; coachName: string; itemTitle: string; playersText?: string | null; methodLabel?: string | null; method?: string | null }): string {
  const sent = told.method === 'cash' ? 'paid in cash' : told.methodLabel ? `sent by ${told.methodLabel}` : 'sent'
  const item = told.playersText ? `${told.itemTitle} · ${told.playersText}` : told.itemTitle
  return `Report ${told.amountText} ${sent} to ${told.coachName} for ${item}?`
}

export const SENT_REPORT_COPY = {
  body: 'No money moves here. Only report what you already sent.',
  report: 'Report payment sent',
  back: 'Back',
} as const

export function sentAmountChangedText(amountText: string): string {
  return `The amount changed to ${amountText}. Nothing was reported. Review it again.`
}

export const SENT_NOTHING_OWED = 'Nothing is owed any more. Nothing was reported.'

export function unsignedAmount(amountText: string): string {
  return amountText.replace(/^[\u2212-]/u, '')
}
