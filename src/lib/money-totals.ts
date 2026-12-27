import { formatMoney } from '@/lib/format'
import type { MoneyLedgerRead, MoneyLedgerSegment } from '@/lib/money-ledger-read'

export interface MoneyTotals { receiveCents: number; payCents: number }

export const MONEY_TOTALS_COPY = {
  pending: { receive: 'To receive', pay: 'To pay' },
  completed: { receive: 'Received', pay: 'Paid' },
} as const

function sumRows(rows: readonly { amountCents: unknown; state?: unknown; chargeAt?: unknown }[], pending: boolean): MoneyTotals | null {
  let receiveCents = 0
  let payCents = 0
  for (const row of rows) {
    const cents = row.amountCents
    if (typeof cents !== 'number' || !Number.isSafeInteger(cents)) return null
    if (cents > 0) receiveCents += cents
    else if ((!pending || row.state !== 'sent') && !row.chargeAt) payCents -= cents
  }
  return { receiveCents, payCents }
}

function refundedCents(rows: readonly { amountCents: unknown; state?: unknown }[]): number {
  let total = 0
  for (const row of rows) {
    if (row.state === 'refunded' && typeof row.amountCents === 'number' && Number.isSafeInteger(row.amountCents) && row.amountCents < 0) total -= row.amountCents
  }
  return total
}

export function moneyTotals(read: MoneyLedgerRead, segment: MoneyLedgerSegment): MoneyTotals | null {
  const snapshot = read.snapshot
  if (read.first !== 'ready' || !snapshot) return null
  if (segment === 'pending') return snapshot.pendingIncomplete ? null : sumRows(snapshot.pending, true)
  if (read.older !== 'ready' || snapshot.nextBefore !== null) return null
  return sumRows(snapshot.completed.flatMap((month) => month.rows), false)
}

export function completedRefundedCents(read: MoneyLedgerRead): number | null {
  const snapshot = read.snapshot
  if (read.first !== 'ready' || !snapshot || read.older !== 'ready' || snapshot.nextBefore !== null) return null
  return refundedCents(snapshot.completed.flatMap((month) => month.rows))
}

export function pendingScheduledCents(read: MoneyLedgerRead): number | null {
  const snapshot = read.snapshot
  if (read.first !== 'ready' || !snapshot || snapshot.pendingIncomplete) return null
  let total = 0
  for (const row of snapshot.pending) {
    if (typeof row.amountCents !== 'number' || !Number.isSafeInteger(row.amountCents)) return null
    if (row.amountCents < 0 && (row as { chargeAt?: unknown }).chargeAt) total -= row.amountCents
  }
  return total
}

export interface MoneyTotalsView { cells: [{ label: string; text: string }, { label: string; text: string }] }

export function moneyTotalsView(read: MoneyLedgerRead, segment: MoneyLedgerSegment): MoneyTotalsView | null {
  const snapshot = read.snapshot
  const totals = moneyTotals(read, segment)
  if (!totals || !snapshot) return null
  const labels = MONEY_TOTALS_COPY[segment]
  let payLabel: string = labels.pay
  if (segment === 'completed') {
    const refunded = refundedCents(snapshot.completed.flatMap((month) => month.rows))
    if (refunded > 0) payLabel = `Paid, incl. ${formatMoney(refunded)} refunded`
  } else {
    const scheduled = pendingScheduledCents(read)
    if (scheduled !== null && scheduled > 0) payLabel = `To pay · ${formatMoney(scheduled)} more is scheduled`
  }
  return { cells: [{ label: labels.receive, text: formatMoney(totals.receiveCents) }, { label: payLabel, text: formatMoney(totals.payCents) }] }
}
