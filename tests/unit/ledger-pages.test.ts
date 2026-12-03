import { describe, expect, it } from 'vitest'
import { appendCompleted, pendingView, startLedger, type LedgerPage } from '@/lib/ledger-pages'

type Row = { id: string }
const month = (m: string, ...ids: string[]) => ({ month: m, monthText: m, rows: ids.map((id) => ({ id })) })
const first = (over: Partial<LedgerPage<Row>> = {}): LedgerPage<Row> => ({ pending: [{ id: 'p1' }], pendingCount: 1, pendingIncomplete: false, completed: [month('2026-12', 'c1')], nextBefore: '2026-12', ...over })
const older = (over: Partial<LedgerPage<Row>> = {}): LedgerPage<Row> => ({ pending: [], pendingCount: 0, pendingIncomplete: false, completed: [month('2026-11', 'c2'), month('2026-10', 'c3')], nextBefore: null, ...over })

describe('first page', () => {
  it('starts from the first page: pending rows, count, the incomplete flag, Completed months and the cursor', () => {
    expect(startLedger(first({ pendingIncomplete: true }))).toEqual({ pending: [{ id: 'p1' }], pendingCount: 1, pendingIncomplete: true, completed: [month('2026-12', 'c1')], nextBefore: '2026-12' })
  })
})

const applied = <Row>(r: ReturnType<typeof appendCompleted<Row>>) => {
  expect(r.status).toBe('applied')
  return r.state
}

describe('appending older Completed pages', () => {
  it('adds only the older months of the response to the cursor that was asked, newest first, and moves the cursor', () => {
    const state = startLedger(first())
    const next = applied(appendCompleted(state, older({ nextBefore: '2026-10' }), '2026-12'))
    expect(next.completed.map((m) => m.month)).toEqual(['2026-12', '2026-11', '2026-10'])
    expect(next.nextBefore).toBe('2026-10')
    const last = applied(appendCompleted(next, older({ completed: [month('2026-09', 'c4')], nextBefore: null }), '2026-10'))
    expect(last.completed.map((m) => m.month)).toEqual(['2026-12', '2026-11', '2026-10', '2026-09'])
    expect(last.nextBefore).toBeNull()
  })

  it('never overwrites the first-page Pending state, whatever the older page says', () => {
    const state = startLedger(first({ pendingIncomplete: true }))
    for (const page of [older(), older({ pending: [{ id: 'x' }], pendingCount: 9, pendingIncomplete: false })]) {
      const next = applied(appendCompleted(state, page, '2026-12'))
      expect(next.pending).toBe(state.pending)
      expect(next.pendingCount).toBe(1)
      expect(next.pendingIncomplete).toBe(true)
    }
  })

  it('ignores a stale replay of a response that was already applied, and says so', () => {
    const state = startLedger(first())
    const once = applied(appendCompleted(state, older({ nextBefore: '2026-10' }), '2026-12'))
    const replay = appendCompleted(once, older({ nextBefore: '2026-10' }), '2026-12')
    expect(replay.status).toBe('ignored')
    expect(replay.state).toBe(once)
    expect(replay.state.completed.map((m) => m.month)).toEqual(['2026-12', '2026-11', '2026-10'])
  })

  it('ignores an out-of-order reply for a later cursor that arrives before the earlier one', () => {
    const state = startLedger(first())
    const early = appendCompleted(state, older({ completed: [month('2026-09', 'c4')], nextBefore: null }), '2026-10')
    expect(early.status).toBe('ignored')
    expect(early.state).toBe(state)
    const second = applied(appendCompleted(state, older({ nextBefore: '2026-10' }), '2026-12'))
    const third = applied(appendCompleted(second, older({ completed: [month('2026-09', 'c4')], nextBefore: null }), '2026-10'))
    expect(third.completed.map((m) => m.month)).toEqual(['2026-12', '2026-11', '2026-10', '2026-09'])
  })

  it('ignores any response once the cursor is exhausted, and a response for a different cursor', () => {
    const done = applied(appendCompleted(startLedger(first()), older({ nextBefore: null }), '2026-12'))
    expect(done.nextBefore).toBeNull()
    for (const asked of ['2026-12', null]) {
      const r = appendCompleted(done, older({ completed: [month('2026-01', 'late')] }), asked)
      expect(r.status).toBe('ignored')
      expect(r.state).toBe(done)
    }
    const live = startLedger(first())
    for (const asked of ['2026-05', null]) {
      const r = appendCompleted(live, older(), asked)
      expect(r.status).toBe('ignored')
      expect(r.state).toBe(live)
    }
  })

  it('drops duplicate months and months that are not older than the cursor, and keeps newest first', () => {
    const state = startLedger(first({ completed: [month('2026-12', 'c1'), month('2026-11', 'c2')], nextBefore: '2026-11' }))
    const next = applied(appendCompleted(state, older({ completed: [month('2026-12', 'x'), month('2026-11', 'dup'), month('2026-09', 'c4'), month('2026-10', 'c3')], nextBefore: null }), '2026-11'))
    expect(next.completed.map((m) => [m.month, m.rows.map((r) => r.id)])).toEqual([['2026-12', ['c1']], ['2026-11', ['c2']], ['2026-10', ['c3']], ['2026-09', ['c4']]])
  })

  it('does not mutate the previous state', () => {
    const state = startLedger(first())
    const before = JSON.stringify(state)
    appendCompleted(state, older(), '2026-12')
    expect(JSON.stringify(state)).toBe(before)
  })

  it('keeps the state as it was when an older page is never appended (a failed load)', () => {
    const state = startLedger(first())
    expect(state.completed.map((m) => m.month)).toEqual(['2026-12'])
    expect(state.nextBefore).toBe('2026-12')
  })

  it('a refresh starts a new state from a fresh first page; a cursor can match across a new viewer, time zone or first-page generation, so the caller must drop any response requested before the refresh', () => {
    const viewerA = startLedger(first())
    const viewerB = startLedger(first({ completed: [month('2026-12', 'b1')], nextBefore: '2026-12' }))
    const staleForA = older({ completed: [month('2026-11', 'a2')] })
    const mistakenly = applied(appendCompleted(viewerB, staleForA, '2026-12'))
    expect(mistakenly.completed.map((m) => m.rows.map((r) => r.id))).toEqual([['b1'], ['a2']])
    expect(viewerA.completed.map((m) => m.rows.map((r) => r.id))).toEqual([['c1']])
  })
})

describe('a matching response whose cursor does not advance', () => {
  it('is invalid, not ignored: an equal cursor leaves Load more stuck', () => {
    const state = startLedger(first({ pendingIncomplete: true }))
    const r = appendCompleted(state, older({ nextBefore: '2026-12' }), '2026-12')
    expect(r.status).toBe('invalid')
    expect(r.state).toBe(state)
    expect(r.state.nextBefore).toBe('2026-12')
    expect(r.state.completed.map((m) => m.month)).toEqual(['2026-12'])
    expect(r.state.pending).toBe(state.pending)
    expect(r.state.pendingIncomplete).toBe(true)
  })

  it('is invalid when the cursor moves forward to a newer month', () => {
    const state = startLedger(first())
    for (const bad of ['2027-01', '2026-12-01']) {
      const r = appendCompleted(state, older({ nextBefore: bad }), '2026-12')
      expect(r.status).toBe('invalid')
      expect(r.state).toBe(state)
    }
  })

  it('keeps rows and cursor unchanged even when the invalid response carries months', () => {
    const state = startLedger(first())
    const r = appendCompleted(state, older({ completed: [month('2026-11', 'c2')], nextBefore: '2026-12' }), '2026-12')
    expect(r.status).toBe('invalid')
    expect(r.state.completed.map((m) => m.month)).toEqual(['2026-12'])
  })

  it('accepts an older cursor and a null cursor', () => {
    const state = startLedger(first())
    expect(appendCompleted(state, older({ nextBefore: '2026-10' }), '2026-12').status).toBe('applied')
    expect(appendCompleted(state, older({ nextBefore: '2026-11' }), '2026-12').status).toBe('applied')
    expect(appendCompleted(state, older({ nextBefore: null }), '2026-12').status).toBe('applied')
  })

  it('keeps invalid and ignored distinguishable for the caller', () => {
    const state = startLedger(first())
    expect(appendCompleted(state, older({ nextBefore: '2026-12' }), '2026-12').status).not.toBe(appendCompleted(state, older(), '2026-05').status)
  })
})

describe('what Pending may say', () => {
  it('lists rows, and says partial when the server flagged an incomplete Pending', () => {
    expect(pendingView(startLedger(first()))).toEqual({ status: 'listed', rows: [{ id: 'p1' }], partial: false })
    expect(pendingView(startLedger(first({ pendingIncomplete: true })))).toEqual({ status: 'listed', rows: [{ id: 'p1' }], partial: true })
  })

  it('with no rows and an incomplete flag it is incomplete, never empty', () => {
    expect(pendingView(startLedger(first({ pending: [], pendingCount: 0, pendingIncomplete: true })))).toEqual({ status: 'incomplete', rows: [] })
  })

  it('with no rows and no flag it only says none were listed on the first page, not that nothing is owed', () => {
    const view = pendingView(startLedger(first({ pending: [], pendingCount: 0 })))
    expect(view).toEqual({ status: 'none_listed', rows: [] })
    expect(JSON.stringify(view)).not.toMatch(/owed|empty|nothing/i)
  })

  it('is decided by the first page only: appending Completed pages never changes it', () => {
    const state = applied(appendCompleted(startLedger(first({ pending: [], pendingCount: 0, pendingIncomplete: true })), older(), '2026-12'))
    expect(pendingView(state)).toEqual({ status: 'incomplete', rows: [] })
  })
})
