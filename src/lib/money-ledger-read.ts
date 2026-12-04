import { appendCompleted, startLedger, type LedgerPage, type LedgerState } from './ledger-pages'
import type { CommandOutput } from '@/server/commands/registry'

type LedgerCommand = CommandOutput<'money.ledger'>
export type MoneyLedgerRow = Omit<LedgerCommand['pending'][number], 'at'> & { at: string }
export type MoneyLedgerSegment = 'pending' | 'completed'
type MoneyLedgerPage = LedgerPage<MoneyLedgerRow> & { timezone: string }

export const MONEY_LEDGER_READ_COPY = {
  loading: 'Loading payments…',
  failed: 'I couldn’t load payments.',
  incomplete: 'Some payments aren’t shown yet.',
  retry: 'Try again',
  pending: 'Pending',
  completed: 'Completed',
  pendingEmpty: 'Nothing pending.',
  completedEmpty: 'No completed payments.',
} as const

type Snapshot = LedgerState<MoneyLedgerRow> & { timezone: string }
type PageStatus = 'ready' | 'failed' | 'loading'
export type MoneyLedgerRead = {
  snapshot: Snapshot | null
  first: PageStatus
  older: PageStatus
  request: number
}

export const initialMoneyLedgerRead: MoneyLedgerRead = { snapshot: null, first: 'loading', older: 'ready', request: 0 }

export function beginMoneyLedgerRead(state: MoneyLedgerRead, before: string | null): MoneyLedgerRead | null {
  if (before !== null && (state.first !== 'ready' || state.older === 'loading' || state.snapshot?.nextBefore !== before)) return null
  return before === null
    ? { ...state, first: 'loading', older: 'ready', request: state.request + 1 }
    : { ...state, older: 'loading', request: state.request + 1 }
}

function ledgerPage(value: unknown): MoneyLedgerPage | null {
  if (typeof value !== 'object' || value === null) return null
  const page = value as Partial<MoneyLedgerPage>
  const rowIsValid = (row: MoneyLedgerRow) => typeof row?.id === 'string' && typeof row.at === 'string' && Array.isArray(row.actions)
  if (!Array.isArray(page.pending) || !page.pending.every(rowIsValid) || page.pendingCount !== page.pending.length || typeof page.pendingIncomplete !== 'boolean' || !Array.isArray(page.completed) || !page.completed.every((month) => typeof month?.month === 'string' && typeof month.monthText === 'string' && Array.isArray(month.rows) && month.rows.length > 0 && month.rows.every(rowIsValid)) || typeof page.timezone !== 'string' || !(page.nextBefore === null || (typeof page.nextBefore === 'string' && /^\d{4}-\d{2}$/.test(page.nextBefore)))) return null
  return page as MoneyLedgerPage
}

export function finishMoneyLedgerRead(state: MoneyLedgerRead, request: number, before: string | null, response?: unknown): MoneyLedgerRead {
  if (state.request !== request) return state
  const page = ledgerPage(response)
  if (before === null && state.first === 'loading') {
    return page ? { ...state, first: 'ready', snapshot: { ...startLedger(page), timezone: page.timezone } } : { ...state, first: 'failed' }
  }
  if (before !== null && state.older === 'loading' && state.snapshot?.nextBefore === before) {
    if (page?.timezone === state.snapshot.timezone) {
      const merged = appendCompleted(state.snapshot, page, before)
      if (merged.status === 'applied') return { ...state, older: 'ready', snapshot: { ...merged.state, timezone: page.timezone } }
    }
    return { ...state, older: 'failed' }
  }
  return state
}

type MoneyLedgerStatus = 'loading' | 'failed' | 'incomplete' | 'empty' | 'loaded'

export function moneyLedgerStatus(state: MoneyLedgerRead, segment: MoneyLedgerSegment): MoneyLedgerStatus {
  if (state.first !== 'ready') return state.first
  const snapshot = state.snapshot
  if (!snapshot) return 'loading'
  if (segment === 'pending') return snapshot.pendingIncomplete ? 'incomplete' : snapshot.pending.length ? 'loaded' : 'empty'
  if (state.older === 'failed') return 'incomplete'
  if (state.older === 'loading' || (!snapshot.completed.length && snapshot.nextBefore !== null)) return 'loading'
  return snapshot.completed.length ? 'loaded' : 'empty'
}
