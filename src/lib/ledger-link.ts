export interface LedgerLinkRow { kind: 'order' | 'booking' | 'registration' | 'purchase' | 'payment'; ref: string }

export function ledgerRowHref(row: LedgerLinkRow): string | null {
  if (row.kind === 'booking') return `/b/${row.ref}`
  if (row.kind === 'registration') return `/r/${row.ref}`
  return null
}
