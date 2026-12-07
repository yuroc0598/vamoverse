import { formatMoney } from '@/lib/format'
import type { MoneyLedgerRead, MoneyLedgerSegment } from '@/lib/money-ledger-read'

export interface MoneyTotals { receiveCents: number; payCents: number }

export const MONEY_TOTALS_COPY = {
  pending: { receive: 'To receive', pay: 'To pay' },
  completed: { receive: 'Received', pay: 'Paid' },
} as const

function sumRows(rows: readonly { amountCents: unknown }[]): MoneyTotals | null {
  let receiveCents = 0
  let payCents = 0
  for (const row of rows) {
    const cents = row.amountCents
    if (typeof cents !== 'number' || !Number.isSafeInteger(cents)) return null
    if (cents > 0) receiveCents += cents
    else payCents -= cents
  }
  return { receiveCents, payCents }
}

export function moneyTotals(read: MoneyLedgerRead, segment: MoneyLedgerSegment): MoneyTotals | null {
  const snapshot = read.snapshot
  if (read.first !== 'ready' || !snapshot) return null
  if (segment === 'pending') return snapshot.pendingIncomplete ? null : sumRows(snapshot.pending)
  if (read.older !== 'ready' || snapshot.nextBefore !== null) return null
  return sumRows(snapshot.completed.flatMap((month) => month.rows))
}

export interface MoneyTotalsView { cells: [{ label: string; text: string }, { label: string; text: string }] }

export function moneyTotalsView(read: MoneyLedgerRead, segment: MoneyLedgerSegment): MoneyTotalsView | null {
  const totals = moneyTotals(read, segment)
  if (!totals) return null
  const labels = MONEY_TOTALS_COPY[segment]
  return { cells: [{ label: labels.receive, text: formatMoney(totals.receiveCents) }, { label: labels.pay, text: formatMoney(totals.payCents) }] }
}
