import type { ActionRequest, LedgerRow, StatusAction } from '@/api/types.gen'

const labels: Record<string, string> = {
  pay: 'Pay',
  tryAgain: 'Try again',
  iPaid: 'I paid',
  gotIt: 'Got it',
  iRefunded: 'Record refund',
  remind: 'Remind',
  checkout: 'Pay',
  letGo: 'Let go',
  changeMethod: 'Change method',
  changePaid: 'Change method',
  markNotPaid: 'Mark not paid',
}

type LedgerAction = Omit<StatusAction, 'key'> & { key: string }
export type MoneyRowData = Omit<LedgerRow, 'at' | 'actions'> & { at: string; actions: LedgerAction[] }

export function ledgerActionLabel(action: LedgerAction): string | undefined {
  return labels[action.key]
}

export function ledgerActionIsPrimary(action: LedgerAction): boolean {
  return ledgerActionLabel(action) !== undefined && ['gotIt', 'pay', 'tryAgain', 'checkout', 'iRefunded'].includes(action.key)
}

export const CARD_FAILED_LINE = "Card didn't go through"

export function refundGotItDirect(action: LedgerAction): boolean {
  return action.key === 'gotIt' && (action as unknown as { command?: string }).command === 'money.refundGotIt'
}

export function ledgerActionRequest(action: LedgerAction, method?: string): ActionRequest | null {
  if (!ledgerActionLabel(action)) return null
  if (action.methods !== undefined ? !method || !action.methods.includes(method) : method !== undefined) return null
  return method === undefined ? action.request : { ...action.request, body: { ...action.request.body, method } }
}

export function reportPresetOf(method: string | null | undefined, methods: string[] | null | undefined): string | null {
  if (method !== 'venmo' && method !== 'zelle' && method !== 'cash') return null
  return !methods || methods.includes(method) ? method : null
}

export function compactLedgerLabel(label: string): string {
  if (label === 'Waiting for payment') return 'Waiting'
  if (label === 'Received') return 'Paid'
  return /^Refunded to /u.test(label) ? 'Refunded' : label
}

export function pendingAmountSpeech(amountText: string): string {
  if (amountText.startsWith('+')) return `Pending plus ${amountText.slice(1)}`
  if (amountText.startsWith('−') || amountText.startsWith('-')) return `Pending minus ${amountText.slice(1)}`
  return `Pending ${amountText}`
}

export function moneyMethodLabel(method: string): string {
  switch (method) {
    case 'cash': return 'Cash at court'
    case 'card': return 'Card'
    case 'venmo': return 'Venmo'
    case 'zelle': return 'Zelle'
    default: return method
  }
}
