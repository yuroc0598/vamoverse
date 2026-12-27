import { unsignedAmount } from '@/lib/sent-confirm'

export const REFUND_COPY = {
  record: 'Record sent',
  back: 'Back',
} as const

export function recordRefundTitle({ amountText, firstName }: { amountText: string; firstName: string }): string {
  return `Record ${unsignedAmount(amountText)} refund to ${firstName}?`
}

export function lessonDateOf(whenText: string): string {
  return whenText.replace(/^[A-Za-z]+, /, '')
}

export function recordRefundBody({ whenText, kind, methodLabel, name, sessionKind }: { whenText: string; kind: string; methodLabel: string; name?: string; sessionKind?: string | null }): string {
  const noun = sessionKind === 'camp' || sessionKind === 'lesson' || sessionKind === 'session'
    ? sessionKind
    : kind === 'registration' ? 'camp' : name && !/lesson/i.test(name) ? 'session' : 'lesson'
  return `For the ${lessonDateOf(whenText)} ${noun} payment, by ${methodLabel}. Only record money you already sent.`
}
