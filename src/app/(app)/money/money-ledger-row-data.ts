import type { LedgerRow } from '@/server/modules/payments/ledger'
import type { CommandName } from '@/server/commands/registry'

const actions = {
  pay: ['Pay by card', 'orders.payByCard', 'bookings.payBalance', 'events.payBalance'],
  iPaid: ['I paid', 'orders.markSent', 'bookings.markSent', 'events.markSent'],
  gotIt: ['Got it', 'orders.markPaid', 'bookings.markPaid', 'events.markPaid', 'money.refundGotIt'],
  iRefunded: ['I refunded', 'bookings.refundSent', 'events.refundSent'],
  remind: ['Remind', 'money.remind'],
  checkout: ['Pay by card', 'bookings.checkout', 'events.checkout'],
  letGo: ['Let go', 'checkout.letGo'],
  changeMethod: ['Change method', 'bookings.changeMethod'],
  changePaid: ['Change method', 'bookings.changePaid', 'events.changePaid'],
  markNotPaid: ['Mark not paid', 'bookings.markNotPaid', 'events.markNotPaid'],
} as const

type LedgerAction = Omit<LedgerRow['actions'][number], 'key'> & { key: string }
export type MoneyRowData = Omit<LedgerRow, 'at' | 'actions'> & { at: string; actions: LedgerAction[] }

export function ledgerActionLabel(action: LedgerAction): string | undefined {
  const entry = Object.hasOwn(actions, action.key) ? actions[action.key as keyof typeof actions] : undefined
  if (!entry) return undefined
  const [label, ...commands] = entry
  return commands.some((command) => command === action.command) ? label : undefined
}

export function ledgerActionIsPrimary(action: LedgerAction): boolean {
  return ledgerActionLabel(action) !== undefined && ['gotIt', 'pay', 'checkout', 'iRefunded'].includes(action.key)
}

export function ledgerActionRequest(action: LedgerAction, method?: string) {
  if (!ledgerActionLabel(action)) return null
  if (action.methods !== undefined ? !method || !action.methods.includes(method) : method !== undefined) return null
  return { command: action.command as CommandName, input: method === undefined ? action.input : { ...action.input, method } }
}

export function compactLedgerLabel(label: string): string {
  if (label === 'Waiting for payment') return 'Waiting'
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
