export const SPEC_SCOPE = {
  name: 'chat interval end and reschedule spec',
  kind: 'model-only',
  proves: [
    'the stored old/new end rule and the writer request rule as two separate executable oracles',
    'the close versus end-adjustment split, immutable fields and whole-statement all-or-nothing, independent of row order',
    'the one-use token bound to interval, value, draw and the ledger-supplied boundary',
    'required adjustments roll back together with staged domain, notice and outbox effects, with a commit control and full pre/post state equality',
    'the target set is re-resolved fresh, and only denied, closed or expired may skip',
  ],
  doesNotProve: [
    'any behavior of a SQL trigger, writer function, lock or pg_locks',
    'statement-level atomicity of a multi-row UPDATE on a real database',
    'database clock injection, transaction-local marker behavior across savepoints, pooled connections or disconnects',
    'foreign key catalog, cascade or incoming-constraint behavior',
    'stamp draw cost or contention',
    'how an ordinary lapse or a combined cancellation interacts with a reschedule (flagged as a policy gap, modeled only as filtered)',
    'the production order in which affected intervals are processed (the model iterates by interval id only as a deterministic harness choice)',
  ],
} as const

export type End = number | null
export type Reject = 'unknown_interval' | 'closed' | 'expired' | 'new_end_below_boundary' | 'immutable_field' | 'combined_change' | 'close_not_after_grant' | 'token_missing' | 'token_mismatch' | 'token_used'
export type Skip = 'skipped:denied' | 'skipped:closed' | 'skipped:expired'
export type HardFailure = 'lock_timeout' | 'invariant'

export interface Interval {
  id: string
  conversation: string
  user: string
  provider: string
  source: string
  grantSeq: number
  startStamp: number
  endsAt: End
  revokeSeq: number | null
}

export const IMMUTABLE_FIELDS = ['id', 'conversation', 'user', 'provider', 'source', 'grantSeq', 'startStamp'] as const

export const BOUNDARY = 1_000_000

export const drawStamp = (lastStamp: number, now: number): number => Math.max(now, lastStamp + 1)

export function storedStateRule(interval: Pick<Interval, 'endsAt' | 'revokeSeq'>, boundary: number, proposedNewEnd: End): Reject | null {
  if (interval.revokeSeq !== null) return 'closed'
  if (interval.endsAt !== null && interval.endsAt <= boundary) return 'expired'
  if (proposedNewEnd !== null && proposedNewEnd < boundary) return 'new_end_below_boundary'
  return null
}

export type WriterResult = { ok: true; end: End } | { ok: false; reason: Reject }

export function writerRequest(interval: Pick<Interval, 'endsAt' | 'revokeSeq'>, boundary: number, requested: End): WriterResult {
  if (interval.revokeSeq !== null) return { ok: false, reason: 'closed' }
  if (interval.endsAt !== null && interval.endsAt <= boundary) return { ok: false, reason: 'expired' }
  return { ok: true, end: requested !== null && requested < boundary ? boundary : requested }
}

export function closeRule(interval: Pick<Interval, 'grantSeq' | 'revokeSeq'>, closeSeq: number): Reject | null {
  if (interval.revokeSeq !== null) return 'closed'
  return closeSeq <= interval.grantSeq ? 'close_not_after_grant' : null
}

export function visibleUnder(interval: Pick<Interval, 'grantSeq' | 'revokeSeq' | 'endsAt'>, message: { seq: number; stamp: number }): boolean {
  if (message.seq < interval.grantSeq) return false
  if (interval.revokeSeq !== null && message.seq >= interval.revokeSeq) return false
  return interval.endsAt === null || message.stamp < interval.endsAt
}

export interface Token { intervalId: string; newEnd: End; boundary: number; draw: number }
export interface RowChange { intervalId: string; newEnd?: End; closeSeq?: number; immutable?: Partial<Pick<Interval, (typeof IMMUTABLE_FIELDS)[number]>> }

export class ModelLedger {
  private last: number
  private drawCount = 0
  private currentDraw = 0
  private boundaryOf = new Map<number, number>()
  private used = new Set<number>()
  consumedDraws(): number[] { return [...this.used].sort((a, b) => a - b) }
  readonly intervals = new Map<string, Interval>()
  fences: { provider: number; thread: number }
  chatRows = 0

  constructor(lastStamp: number, private now: number, intervals: Interval[], fences = { provider: 0, thread: 0 }) {
    this.last = lastStamp
    this.fences = { ...fences }
    for (const interval of intervals) this.intervals.set(interval.id, { ...interval })
  }

  snapshot() {
    return { last: this.last, used: [...this.used], intervals: [...this.intervals.values()].map((i) => ({ ...i })), fences: { ...this.fences }, chatRows: this.chatRows }
  }

  restore(snap: ReturnType<ModelLedger['snapshot']>) {
    this.last = snap.last
    this.used = new Set(snap.used)
    this.currentDraw = 0
    this.boundaryOf.clear()
    this.intervals.clear()
    for (const interval of snap.intervals) this.intervals.set(interval.id, { ...interval })
    this.fences = { ...snap.fences }
    this.chatRows = snap.chatRows
  }

  draw(): { boundary: number; draw: number } {
    this.last = drawStamp(this.last, this.now)
    this.drawCount += 1
    this.currentDraw = this.drawCount
    this.boundaryOf.set(this.drawCount, this.last)
    return { boundary: this.last, draw: this.drawCount }
  }

  issue(intervalId: string, newEnd: End, drawn: { boundary: number; draw: number }): Token {
    return { intervalId, newEnd, boundary: drawn.boundary, draw: drawn.draw }
  }

  statement(rows: RowChange[], token: Token | null): (Reject | 'ok')[] {
    const consumed = new Set<number>()
    const decisions = rows.map((row): Reject | 'ok' => {
      const interval = this.intervals.get(row.intervalId)
      if (!interval) return 'unknown_interval'
      for (const [field, value] of Object.entries(row.immutable ?? {})) if (interval[field as keyof Interval] !== value) return 'immutable_field'
      if (row.closeSeq !== undefined && row.newEnd !== undefined) return 'combined_change'
      if (row.closeSeq !== undefined) return closeRule(interval, row.closeSeq) ?? 'ok'
      if (row.newEnd === undefined) return 'ok'
      if (!token) return 'token_missing'
      const authoritative = this.boundaryOf.get(token.draw)
      if (authoritative === undefined || token.boundary !== authoritative || token.draw !== this.currentDraw || token.intervalId !== row.intervalId || token.newEnd !== row.newEnd) return 'token_mismatch'
      if (this.used.has(token.draw) || consumed.has(token.draw)) return 'token_used'
      const rejected = storedStateRule(interval, authoritative, row.newEnd)
      if (rejected) return rejected
      consumed.add(token.draw)
      return 'ok'
    })
    if (decisions.every((decision) => decision === 'ok')) {
      for (const row of rows) {
        const interval = this.intervals.get(row.intervalId)!
        if (row.closeSeq !== undefined) interval.revokeSeq = row.closeSeq
        else if (row.newEnd !== undefined) interval.endsAt = row.newEnd
      }
      for (const draw of consumed) this.used.add(draw)
    }
    return decisions
  }
}

export const intervalFixture = (over: Partial<Interval> = {}): Interval => ({
  id: 'int_1', conversation: 'cnv_1', user: 'usr_a', provider: 'pro_1', source: 'booking:bkg_1', grantSeq: 5, startStamp: 900_000, endsAt: null, revokeSeq: null, ...over,
})


export interface StoredCase { name: string; closed: boolean; oldEnd: number | 'NULL'; newEnd: number | 'NULL'; expected: 'ok' | Reject }

export const STORED_STATE_MATRIX: StoredCase[] = [
  { name: 'open indefinite to indefinite', closed: false, oldEnd: 'NULL', newEnd: 'NULL', expected: 'ok' },
  { name: 'open indefinite to a proposed end below the boundary', closed: false, oldEnd: 'NULL', newEnd: -1, expected: 'new_end_below_boundary' },
  { name: 'open indefinite to a proposed end at the boundary', closed: false, oldEnd: 'NULL', newEnd: 0, expected: 'ok' },
  { name: 'open indefinite to a proposed end after the boundary', closed: false, oldEnd: 'NULL', newEnd: 1, expected: 'ok' },
  { name: 'expired by one tick, any proposed end', closed: false, oldEnd: -1, newEnd: 1, expected: 'expired' },
  { name: 'expired by one tick, proposed indefinite', closed: false, oldEnd: -1, newEnd: 'NULL', expected: 'expired' },
  { name: 'expired by one tick, proposed below the boundary', closed: false, oldEnd: -1, newEnd: -2, expected: 'expired' },
  { name: 'old end equal to the boundary is expired, proposed after', closed: false, oldEnd: 0, newEnd: 1, expected: 'expired' },
  { name: 'old end equal to the boundary is expired, proposed equal', closed: false, oldEnd: 0, newEnd: 0, expected: 'expired' },
  { name: 'old end equal to the boundary is expired, proposed indefinite', closed: false, oldEnd: 0, newEnd: 'NULL', expected: 'expired' },
  { name: 'unexpired to indefinite', closed: false, oldEnd: 1, newEnd: 'NULL', expected: 'ok' },
  { name: 'unexpired, proposed end below the boundary is refused by the stored check', closed: false, oldEnd: 1, newEnd: -1, expected: 'new_end_below_boundary' },
  { name: 'unexpired, proposed end at the boundary', closed: false, oldEnd: 1, newEnd: 0, expected: 'ok' },
  { name: 'unexpired, proposed end far after', closed: false, oldEnd: 1, newEnd: 86_400_000, expected: 'ok' },
  { name: 'closed, otherwise valid', closed: true, oldEnd: 5, newEnd: 9, expected: 'closed' },
  { name: 'closed and expired reports closed first', closed: true, oldEnd: -1, newEnd: 3, expected: 'closed' },
]

export interface WriterCase { name: string; closed: boolean; oldEnd: number | 'NULL'; requested: number | 'NULL'; expected: WriterResultLiteral }
export type WriterResultLiteral = { ok: true; end: number | 'NULL' } | { ok: false; reason: Reject }

export const WRITER_MATRIX: WriterCase[] = [
  { name: 'an eligible request below the boundary clamps to the boundary and stores it', closed: false, oldEnd: 1000, requested: -500, expected: { ok: true, end: 0 } },
  { name: 'an eligible request just below the boundary clamps to the boundary', closed: false, oldEnd: 1000, requested: -1, expected: { ok: true, end: 0 } },
  { name: 'a request at the boundary is stored as is', closed: false, oldEnd: 1000, requested: 0, expected: { ok: true, end: 0 } },
  { name: 'a request after the boundary is stored as is', closed: false, oldEnd: 1000, requested: 4000, expected: { ok: true, end: 4000 } },
  { name: 'an indefinite request stays indefinite', closed: false, oldEnd: 1000, requested: 'NULL', expected: { ok: true, end: 'NULL' } },
  { name: 'an indefinite grant requested below the boundary clamps to the boundary', closed: false, oldEnd: 'NULL', requested: -9, expected: { ok: true, end: 0 } },
  { name: 'an expired grant is refused, never clamped up', closed: false, oldEnd: -50, requested: -9, expected: { ok: false, reason: 'expired' } },
  { name: 'a grant ending exactly at the boundary is expired', closed: false, oldEnd: 0, requested: 4000, expected: { ok: false, reason: 'expired' } },
  { name: 'a closed grant is refused', closed: true, oldEnd: 1000, requested: 4000, expected: { ok: false, reason: 'closed' } },
]

export type TokenCaseName = 'accepted' | 'second_use' | 'no_token' | 'changed_target' | 'changed_value_null' | 'changed_value_time' | 'stale_draw' | 'forged_boundary_lower' | 'forged_boundary_higher' | 'multi_row_good_first' | 'multi_row_bad_first'
export interface TokenOutcome { decisions: (Reject | 'ok')[]; changed: string[] }
export interface TokenCase { name: TokenCaseName; expected: { rejected: boolean; reason: Reject | null; changed: string[] } }

export const TOKEN_MATRIX: TokenCase[] = [
  { name: 'accepted', expected: { rejected: false, reason: null, changed: ['int_a'] } },
  { name: 'second_use', expected: { rejected: true, reason: 'token_used', changed: ['int_a'] } },
  { name: 'no_token', expected: { rejected: true, reason: 'token_missing', changed: [] } },
  { name: 'changed_target', expected: { rejected: true, reason: 'token_mismatch', changed: [] } },
  { name: 'changed_value_null', expected: { rejected: true, reason: 'token_mismatch', changed: [] } },
  { name: 'changed_value_time', expected: { rejected: true, reason: 'token_mismatch', changed: [] } },
  { name: 'stale_draw', expected: { rejected: true, reason: 'token_mismatch', changed: [] } },
  { name: 'forged_boundary_lower', expected: { rejected: true, reason: 'token_mismatch', changed: [] } },
  { name: 'forged_boundary_higher', expected: { rejected: true, reason: 'token_mismatch', changed: [] } },
  { name: 'multi_row_good_first', expected: { rejected: true, reason: 'token_mismatch', changed: [] } },
  { name: 'multi_row_bad_first', expected: { rejected: true, reason: 'token_mismatch', changed: [] } },
]

export interface StatementCase { name: string; rows: RowChange[]; expected: Reject }

export const STATEMENT_MATRIX: StatementCase[] = [
  { name: 'close and end change in one update', rows: [{ intervalId: 'int_1', closeSeq: 9, newEnd: BOUNDARY + 50 }], expected: 'combined_change' },
  { name: 'close and clearing the end in one update', rows: [{ intervalId: 'int_1', closeSeq: 9, newEnd: null }], expected: 'combined_change' },
  { name: 'an end change that also changes the grant sequence', rows: [{ intervalId: 'int_1', newEnd: BOUNDARY + 50, immutable: { grantSeq: 6 } }], expected: 'immutable_field' },
  { name: 'a close that also changes the user', rows: [{ intervalId: 'int_1', closeSeq: 9, immutable: { user: 'usr_b' } }], expected: 'immutable_field' },
  { name: 'a change to the stored provider', rows: [{ intervalId: 'int_1', immutable: { provider: 'pro_2' } }], expected: 'immutable_field' },
  { name: 'a change to the start stamp', rows: [{ intervalId: 'int_1', immutable: { startStamp: 1 } }], expected: 'immutable_field' },
]

export const CLOSE_MATRIX = [
  { name: 'an open interval closes after its grant', closeSeq: 9, grantSeq: 5, closed: false, expected: 'ok' as const },
  { name: 'a close at the grant sequence is refused', closeSeq: 5, grantSeq: 5, closed: false, expected: 'close_not_after_grant' as const },
  { name: 'a close before the grant sequence is refused', closeSeq: 3, grantSeq: 5, closed: false, expected: 'close_not_after_grant' as const },
  { name: 'a closed interval cannot be closed again', closeSeq: 12, grantSeq: 5, closed: true, expected: 'closed' as const },
]

export interface AdjustDriver {
  storedCheck(input: StoredCase): Promise<'ok' | Reject>
  writer(input: WriterCase): Promise<WriterResultLiteral>
  close(input: (typeof CLOSE_MATRIX)[number]): Promise<'ok' | Reject>
  statement(input: StatementCase): Promise<{ decisions: (Reject | 'ok')[]; unchanged: boolean }>
  token(input: TokenCase): Promise<TokenOutcome>
  reschedule(input: RescheduleScenario): Promise<RescheduleOutcome>
}

export interface ScenarioInterval { id: string; user: string; endsAt: End; closed?: boolean; session?: string }
export interface ScenarioMember { entitled: boolean; denied: boolean }
export interface RescheduleScenario {
  name: string
  lastStamp: number
  now: number
  sessionStart: number
  newStart: number
  intervals: ScenarioInterval[]
  members: Record<string, ScenarioMember>
  external?: { deny?: string[]; add?: ScenarioInterval[]; detach?: string[] }
  notice: boolean
  failure?: { atTargetIndex: number; kind: HardFailure }
  fences: { provider: number; thread: number }
}
export interface State {
  sessionStart: number
  intervals: Record<string, { endsAt: End; revokeSeq: number | null; source: string }>
  fences: { provider: number; thread: number }
  chatRows: number
  outboxRows: number
}
export interface RescheduleOutcome {
  committed: boolean
  error: HardFailure | null
  results: Record<string, 'applied' | Skip>
  boundaries: number[]
  staged: string[]
  collected: string[]
  resolved: string[]
  filtered: string[]
  peak: Pick<State, 'chatRows' | 'outboxRows' | 'sessionStart'>
  consumedPeak: number[]
  consumed: number[]
  preState: State
  state: State
}

const RESCHEDULED_SESSION = 's1'

export function runReschedule(scenario: RescheduleScenario): RescheduleOutcome {
  const sessionOf = (i: ScenarioInterval) => i.session ?? RESCHEDULED_SESSION
  const toInterval = (i: ScenarioInterval) => intervalFixture({ id: i.id, user: i.user, endsAt: i.endsAt, revokeSeq: i.closed ? 9 : null, source: `session:${sessionOf(i)}` })
  const ledger = new ModelLedger(scenario.lastStamp, scenario.now, scenario.intervals.map(toInterval), scenario.fences)
  const members: Record<string, ScenarioMember> = Object.fromEntries(Object.entries(scenario.members).map(([k, v]) => [k, { ...v }]))
  const db = { sessionStart: scenario.sessionStart, outboxRows: 0 }
  const readState = (): State => ({
    sessionStart: db.sessionStart,
    intervals: Object.fromEntries([...ledger.intervals.values()].map((i) => [i.id, { endsAt: i.endsAt, revokeSeq: i.revokeSeq, source: i.source }])),
    fences: { ...ledger.fences }, chatRows: ledger.chatRows, outboxRows: db.outboxRows,
  })
  const collected = scenario.intervals.filter((i) => sessionOf(i) === RESCHEDULED_SESSION && i.endsAt !== null).map((i) => i.id)

  for (const user of scenario.external?.deny ?? []) { members[user] = { ...members[user], denied: true }; ledger.fences.thread += 1 }
  for (const added of scenario.external?.add ?? []) ledger.intervals.set(added.id, toInterval(added))
  for (const id of scenario.external?.detach ?? []) ledger.intervals.get(id)!.source = 'session:other'

  const preState = readState()
  const snapshot = { ledger: ledger.snapshot(), sessionStart: db.sessionStart, outboxRows: db.outboxRows }
  const staged: string[] = []
  const results: Record<string, 'applied' | Skip> = {}
  const boundaries: number[] = []
  let resolved: string[] = []
  let filtered: string[] = []
  let peak: RescheduleOutcome['peak'] = { chatRows: 0, outboxRows: 0, sessionStart: db.sessionStart }
  try {
    db.sessionStart = scenario.newStart
    staged.push('domain:session_start')
    if (scenario.notice) {
      ledger.chatRows += 1
      db.outboxRows += 1
      staged.push('chat:notice', 'outbox:notice')
    }
    const affected = [...ledger.intervals.values()].filter((i) => i.source === `session:${RESCHEDULED_SESSION}` && i.endsAt !== null).sort((x, y) => x.id.localeCompare(y.id))
    const qualifies = (i: Interval) => members[i.user]?.denied === true || members[i.user]?.entitled === true
    filtered = affected.filter((i) => !qualifies(i)).map((i) => i.id)
    const targets = affected.filter(qualifies)
    resolved = targets.map((i) => i.id)
    targets.forEach((interval, index) => {
      if (scenario.failure && scenario.failure.atTargetIndex === index) throw new Error(scenario.failure.kind)
      if (members[interval.user].denied) { results[interval.id] = 'skipped:denied'; return }
      if (interval.revokeSeq !== null) { results[interval.id] = 'skipped:closed'; return }
      const drawn = ledger.draw()
      boundaries.push(drawn.boundary)
      if (interval.endsAt !== null && interval.endsAt <= drawn.boundary) { results[interval.id] = 'skipped:expired'; return }
      const token = ledger.issue(interval.id, scenario.newStart, drawn)
      if (ledger.statement([{ intervalId: interval.id, newEnd: scenario.newStart }], token)[0] !== 'ok') throw new Error('invariant')
      results[interval.id] = 'applied'
      staged.push(`adjust:${interval.id}`)
    })
  } catch (error) {
    const kind: HardFailure = (error as Error).message === 'lock_timeout' ? 'lock_timeout' : 'invariant'
    peak = { chatRows: ledger.chatRows, outboxRows: db.outboxRows, sessionStart: db.sessionStart }
    const consumedPeak = ledger.consumedDraws()
    const stagedBeforeFailure = [...staged]
    ledger.restore(snapshot.ledger)
    db.sessionStart = snapshot.sessionStart
    db.outboxRows = snapshot.outboxRows
    return { committed: false, error: kind, results: {}, boundaries: [], staged: stagedBeforeFailure, collected, resolved: [], filtered: [], peak, consumedPeak, consumed: ledger.consumedDraws(), preState, state: readState() }
  }
  peak = { chatRows: ledger.chatRows, outboxRows: db.outboxRows, sessionStart: db.sessionStart }
  return { committed: true, error: null, results, boundaries, staged: [], collected, resolved, filtered, peak, consumedPeak: ledger.consumedDraws(), consumed: ledger.consumedDraws(), preState, state: readState() }
}

const toEnd = (value: number | 'NULL'): End => (value === 'NULL' ? null : BOUNDARY + value)

export const modelDriver: AdjustDriver = {
  async storedCheck(input) {
    const ledger = new ModelLedger(BOUNDARY - 500, BOUNDARY, [intervalFixture({ endsAt: toEnd(input.oldEnd), revokeSeq: input.closed ? 9 : null })])
    const drawn = ledger.draw()
    const end = toEnd(input.newEnd)
    return ledger.statement([{ intervalId: 'int_1', newEnd: end }], ledger.issue('int_1', end, drawn))[0]
  },
  async writer(input) {
    const interval = intervalFixture({ endsAt: toEnd(input.oldEnd), revokeSeq: input.closed ? 9 : null })
    const ledger = new ModelLedger(BOUNDARY - 500, BOUNDARY, [interval])
    const drawn = ledger.draw()
    const result = writerRequest(interval, drawn.boundary, toEnd(input.requested))
    if (!result.ok) return result
    const decision = ledger.statement([{ intervalId: 'int_1', newEnd: result.end }], ledger.issue('int_1', result.end, drawn))[0]
    if (decision !== 'ok') return { ok: false, reason: decision as Reject }
    const stored = ledger.intervals.get('int_1')!.endsAt
    return { ok: true, end: stored === null ? 'NULL' : stored - BOUNDARY }
  },
  async close(input) {
    const ledger = new ModelLedger(0, 0, [intervalFixture({ grantSeq: input.grantSeq, revokeSeq: input.closed ? 9 : null })])
    return ledger.statement([{ intervalId: 'int_1', closeSeq: input.closeSeq }], null)[0]
  },
  async statement(input) {
    const ledger = new ModelLedger(BOUNDARY - 500, BOUNDARY, [intervalFixture({ endsAt: BOUNDARY + 100 })])
    const before = ledger.snapshot().intervals
    const decisions = ledger.statement(input.rows, null)
    return { decisions, unchanged: JSON.stringify(ledger.snapshot().intervals) === JSON.stringify(before) }
  },
  async token(input) {
    const a = intervalFixture({ id: 'int_a', endsAt: BOUNDARY + 5000 })
    const b = intervalFixture({ id: 'int_b', endsAt: BOUNDARY + 5000 })
    const ledger = new ModelLedger(BOUNDARY - 500, BOUNDARY, [a, b])
    const drawn = ledger.draw()
    const token = ledger.issue('int_a', BOUNDARY + 9000, drawn)
    const rowA: RowChange = { intervalId: 'int_a', newEnd: BOUNDARY + 9000 }
    const rowB: RowChange = { intervalId: 'int_b', newEnd: BOUNDARY + 9000 }
    const run = (): (Reject | 'ok')[] => {
      switch (input.name) {
        case 'accepted': return ledger.statement([rowA], token)
        case 'second_use': ledger.statement([rowA], token); return ledger.statement([rowA], token)
        case 'no_token': return ledger.statement([rowA], null)
        case 'changed_target': return ledger.statement([{ ...rowA, intervalId: 'int_b' }], token)
        case 'changed_value_null': return ledger.statement([{ ...rowA, newEnd: null }], token)
        case 'changed_value_time': return ledger.statement([{ ...rowA, newEnd: BOUNDARY + 9001 }], token)
        case 'stale_draw': ledger.draw(); return ledger.statement([rowA], token)
        case 'forged_boundary_lower': return ledger.statement([rowA], { ...token, boundary: drawn.boundary - 1000 })
        case 'forged_boundary_higher': return ledger.statement([rowA], { ...token, boundary: drawn.boundary + 1000 })
        case 'multi_row_good_first': return ledger.statement([rowA, rowB], token)
        case 'multi_row_bad_first': return ledger.statement([rowB, rowA], token)
      }
    }
    const decisions = run()
    return { decisions, changed: ['int_a', 'int_b'].filter((id) => ledger.intervals.get(id)!.endsAt !== BOUNDARY + 5000) }
  },
  async reschedule(input) {
    return runReschedule(input)
  },
}

const NOW = 5_000_000
const OLD_START = NOW + 4000
const NEW_START = NOW + 5000
const BASE = { lastStamp: NOW - 500, now: NOW, sessionStart: OLD_START, notice: true, fences: { provider: 3, thread: 7 } }
const entitled: ScenarioMember = { entitled: true, denied: false }
const day = 86_400_000

export interface RescheduleCase {
  scenario: RescheduleScenario
  expected: Omit<RescheduleOutcome, 'preState' | 'state' | 'consumedPeak' | 'consumed'> & { final: { sessionStart: number; ends: Record<string, End>; fences: State['fences']; chatRows: number; outboxRows: number } }
}

const done = (over: Partial<RescheduleCase['expected']> & { final: RescheduleCase['expected']['final'] }): RescheduleCase['expected'] => ({
  committed: true, error: null, results: {}, boundaries: [], staged: [], collected: [], resolved: [], filtered: [],
  peak: { chatRows: over.final.chatRows, outboxRows: over.final.outboxRows, sessionStart: over.final.sessionStart }, ...over,
})
const undone = (over: Partial<RescheduleCase['expected']> & { final: RescheduleCase['expected']['final'] }): RescheduleCase['expected'] => ({
  committed: false, error: null, results: {}, boundaries: [], staged: [], collected: [], resolved: [], filtered: [],
  peak: { chatRows: 1, outboxRows: 1, sessionStart: NEW_START }, ...over,
})
const fin = (ends: Record<string, End>, over: Partial<RescheduleCase['expected']['final']> = {}) => ({
  sessionStart: NEW_START, ends, fences: { provider: 3, thread: 7 }, chatRows: 1, outboxRows: 1, ...over,
})
const two = [{ id: 'a', user: 'ua', endsAt: NOW + 2000 }, { id: 'b', user: 'ub', endsAt: NOW + 2000 }]

export const RESCHEDULE_MATRIX: RescheduleCase[] = [
  {
    scenario: { ...BASE, name: 'extend one grant and shorten another before expiry; fences are untouched by adjustments', newStart: NEW_START, intervals: [{ id: 'a', user: 'ua', endsAt: NOW + 2000 }, { id: 'b', user: 'ub', endsAt: NOW + 8000 }], members: { ua: entitled, ub: entitled } },
    expected: done({ final: fin({ a: NEW_START, b: NEW_START }), results: { a: 'applied', b: 'applied' }, boundaries: [NOW, NOW + 1], collected: ['a', 'b'], resolved: ['a', 'b'] }),
  },
  {
    scenario: { ...BASE, name: 'live denial skips only that member and draws no boundary for it', newStart: NEW_START, intervals: two, members: { ua: entitled, ub: { entitled: true, denied: true } } },
    expected: done({ final: fin({ a: NEW_START, b: NOW + 2000 }), results: { a: 'applied', b: 'skipped:denied' }, boundaries: [NOW], collected: ['a', 'b'], resolved: ['a', 'b'] }),
  },
  {
    scenario: { ...BASE, name: 'a deny committed by another transaction after collection is seen at flush and, unlike an adjustment, advances the fence', newStart: NEW_START, intervals: two, members: { ua: entitled, ub: entitled }, external: { deny: ['ub'] } },
    expected: done({ final: fin({ a: NEW_START, b: NOW + 2000 }, { fences: { provider: 3, thread: 8 } }), results: { a: 'applied', b: 'skipped:denied' }, boundaries: [NOW], collected: ['a', 'b'], resolved: ['a', 'b'] }),
  },
  {
    scenario: { ...BASE, name: 'the target set is re-resolved fresh: a grant opened under the old end is adjusted, a detached one and unrelated ones are left alone', newStart: NEW_START, intervals: [...two, { id: 'u', user: 'uu', endsAt: NOW + 2000, session: 's2' }, { id: 'z', user: 'uz', endsAt: null }], members: { ua: entitled, ub: entitled, uc: entitled, uu: entitled, uz: entitled }, external: { add: [{ id: 'c', user: 'uc', endsAt: OLD_START }], detach: ['b'] } },
    expected: done({ final: fin({ a: NEW_START, b: NOW + 2000, c: NEW_START, u: NOW + 2000, z: null }), results: { a: 'applied', c: 'applied' }, boundaries: [NOW, NOW + 1], collected: ['a', 'b'], resolved: ['a', 'c'] }),
  },
  {
    scenario: { ...BASE, name: 'a closed interval is skipped before any boundary is drawn and is unchanged', newStart: NEW_START, intervals: [{ id: 'a', user: 'ua', endsAt: NOW + 2000 }, { id: 'b', user: 'ub', endsAt: NOW + 2000, closed: true }], members: { ua: entitled, ub: entitled } },
    expected: done({ final: fin({ a: NEW_START, b: NOW + 2000 }), results: { a: 'applied', b: 'skipped:closed' }, boundaries: [NOW], collected: ['a', 'b'], resolved: ['a', 'b'] }),
  },
  {
    scenario: { ...BASE, name: 'an interval already expired at its own boundary is skipped after drawing it, never extended', newStart: NEW_START, intervals: [{ id: 'a', user: 'ua', endsAt: NOW + 2000 }, { id: 'b', user: 'ub', endsAt: NOW - 100 }], members: { ua: entitled, ub: entitled } },
    expected: done({ final: fin({ a: NEW_START, b: NOW - 100 }), results: { a: 'applied', b: 'skipped:expired' }, boundaries: [NOW, NOW + 1], collected: ['a', 'b'], resolved: ['a', 'b'] }),
  },
  {
    scenario: { ...BASE, name: 'a single interval ending exactly at its own drawn boundary is expired and left alone', newStart: NEW_START, intervals: [{ id: 'a', user: 'ua', endsAt: NOW }], members: { ua: entitled } },
    expected: done({ final: fin({ a: NOW }), results: { a: 'skipped:expired' }, boundaries: [NOW], collected: ['a'], resolved: ['a'] }),
  },
  {
    scenario: { ...BASE, name: 'a single interval ending one tick after its own drawn boundary is adjusted', newStart: NEW_START, intervals: [{ id: 'a', user: 'ua', endsAt: NOW + 1 }], members: { ua: entitled } },
    expected: done({ final: fin({ a: NEW_START }), results: { a: 'applied' }, boundaries: [NOW], collected: ['a'], resolved: ['a'] }),
  },
  {
    scenario: { ...BASE, name: 'quiet thread: last message 30 days old, grant ended 10 days ago', lastStamp: NOW - 30 * day, newStart: NEW_START, intervals: [{ id: 'a', user: 'ua', endsAt: NOW - 10 * day }], members: { ua: entitled } },
    expected: done({ final: fin({ a: NOW - 10 * day }), results: { a: 'skipped:expired' }, boundaries: [NOW], collected: ['a'], resolved: ['a'] }),
  },
  {
    scenario: { ...BASE, name: 'commit control: the same two adjustments with no failure commit and change state', newStart: NEW_START, intervals: two, members: { ua: entitled, ub: entitled } },
    expected: done({ final: fin({ a: NEW_START, b: NEW_START }), results: { a: 'applied', b: 'applied' }, boundaries: [NOW, NOW + 1], collected: ['a', 'b'], resolved: ['a', 'b'] }),
  },
  {
    scenario: { ...BASE, name: 'lock timeout on the second adjustment undoes the staged session change, notice, outbox row and first adjustment', newStart: NEW_START, intervals: two, members: { ua: entitled, ub: entitled }, failure: { atTargetIndex: 1, kind: 'lock_timeout' } },
    expected: undone({ error: 'lock_timeout', final: fin({ a: NOW + 2000, b: NOW + 2000 }, { sessionStart: OLD_START, chatRows: 0, outboxRows: 0 }), collected: ['a', 'b'], staged: ['domain:session_start', 'chat:notice', 'outbox:notice', 'adjust:a'] }),
  },
  {
    scenario: { ...BASE, name: 'invariant failure on the first adjustment undoes the staged session change, notice and outbox row', newStart: NEW_START, intervals: [{ id: 'a', user: 'ua', endsAt: NOW + 2000 }], members: { ua: entitled }, failure: { atTargetIndex: 0, kind: 'invariant' } },
    expected: undone({ error: 'invariant', final: fin({ a: NOW + 2000 }, { sessionStart: OLD_START, chatRows: 0, outboxRows: 0 }), collected: ['a'], staged: ['domain:session_start', 'chat:notice', 'outbox:notice'] }),
  },
  {
    scenario: { ...BASE, name: 'UNCONFIRMED POLICY: an open interval whose member no longer qualifies (not denied) is filtered from the target set, neither adjusted nor a failure', newStart: NEW_START, intervals: two, members: { ua: entitled, ub: { entitled: false, denied: false } } },
    expected: done({ final: fin({ a: NEW_START, b: NOW + 2000 }), results: { a: 'applied' }, boundaries: [NOW], collected: ['a', 'b'], resolved: ['a'], filtered: ['b'] }),
  },
  {
    scenario: { ...BASE, name: 'indefinite intervals are not adjusted', newStart: NEW_START, intervals: [{ id: 'a', user: 'ua', endsAt: null }, { id: 'b', user: 'ub', endsAt: NOW + 2000 }], members: { ua: entitled, ub: entitled } },
    expected: done({ final: fin({ a: null, b: NEW_START }), results: { b: 'applied' }, boundaries: [NOW], collected: ['b'], resolved: ['b'] }),
  },
]
