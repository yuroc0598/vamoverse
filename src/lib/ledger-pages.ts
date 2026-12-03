export interface LedgerMonth<Row> { month: string; monthText: string; rows: Row[] }

export interface LedgerPage<Row> {
  pending: Row[]
  pendingCount: number
  pendingIncomplete: boolean
  completed: LedgerMonth<Row>[]
  nextBefore: string | null
}

export interface LedgerState<Row> {
  pending: Row[]
  pendingCount: number
  pendingIncomplete: boolean
  completed: LedgerMonth<Row>[]
  nextBefore: string | null
}

export function startLedger<Row>(first: LedgerPage<Row>): LedgerState<Row> {
  return { pending: first.pending, pendingCount: first.pendingCount, pendingIncomplete: first.pendingIncomplete, completed: first.completed, nextBefore: first.nextBefore }
}

export function appendCompleted<Row>(state: LedgerState<Row>, older: LedgerPage<Row>, requestedBefore: string | null): LedgerState<Row> {
  if (state.nextBefore === null || requestedBefore !== state.nextBefore) return state
  const have = new Set(state.completed.map((m) => m.month))
  const added = older.completed.filter((m) => m.month < requestedBefore && !have.has(m.month))
  const completed = [...state.completed, ...added].sort((x, y) => (x.month < y.month ? 1 : x.month > y.month ? -1 : 0))
  return { ...state, completed, nextBefore: older.nextBefore }
}

export type PendingView<Row> =
  | { status: 'listed'; rows: Row[]; partial: boolean }
  | { status: 'incomplete'; rows: [] }
  | { status: 'none_listed'; rows: [] }

export function pendingView<Row>(state: LedgerState<Row>): PendingView<Row> {
  if (state.pending.length) return { status: 'listed', rows: state.pending, partial: state.pendingIncomplete }
  return state.pendingIncomplete ? { status: 'incomplete', rows: [] } : { status: 'none_listed', rows: [] }
}
