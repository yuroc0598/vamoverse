import { appendCompleted, startLedger, type LedgerMonth, type LedgerPage, type LedgerState } from './ledger-pages'
import type { LedgerRow } from '@/api/types.gen'

export type MoneyLedgerRow = Omit<LedgerRow, 'at'> & { at: string }
export type MoneyLedgerSegment = 'pending' | 'completed'
type MoneyLedgerPage = LedgerPage<MoneyLedgerRow> & { timezone: string }

export const MONEY_LEDGER_READ_COPY = {
  loading: 'Loading payments…',
  failed: 'Couldn’t load payments.',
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

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function ledgerRow(value: unknown): MoneyLedgerRow | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !Array.isArray(value.actions)) return null
  if (typeof value.at !== 'string' && !(value.at instanceof Date)) return null
  return { ...(value as MoneyLedgerRow), at: value.at instanceof Date ? value.at.toISOString() : value.at }
}

function ledgerMonth(value: unknown): LedgerMonth<MoneyLedgerRow> | null {
  if (!isRecord(value) || typeof value.month !== 'string' || typeof value.monthText !== 'string' || !Array.isArray(value.rows) || value.rows.length === 0) return null
  const rows: MoneyLedgerRow[] = []
  for (const row of value.rows) {
    const valid = ledgerRow(row)
    if (!valid) return null
    rows.push(valid)
  }
  return { month: value.month, monthText: value.monthText, rows }
}

function ledgerPage(value: unknown): MoneyLedgerPage | null {
  if (!isRecord(value)) return null
  if (!Array.isArray(value.pending)) return null
  const pending: MoneyLedgerRow[] = []
  for (const row of value.pending) {
    const valid = ledgerRow(row)
    if (!valid) return null
    pending.push(valid)
  }
  if (value.pendingCount !== pending.length || typeof value.pendingIncomplete !== 'boolean') return null
  if (!Array.isArray(value.completed)) return null
  const completed: LedgerMonth<MoneyLedgerRow>[] = []
  for (const month of value.completed) {
    const valid = ledgerMonth(month)
    if (!valid) return null
    completed.push(valid)
  }
  if (typeof value.timezone !== 'string' || !(value.nextBefore === null || (typeof value.nextBefore === 'string' && /^\d{4}-\d{2}$/.test(value.nextBefore)))) return null
  return { pending, pendingCount: pending.length, pendingIncomplete: value.pendingIncomplete, completed, nextBefore: value.nextBefore, timezone: value.timezone }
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
