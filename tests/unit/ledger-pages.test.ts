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

describe('appending older Completed pages', () => {
  it('adds only the older months of the response to the cursor that was asked, newest first, and moves the cursor', () => {
    const state = startLedger(first())
    const next = appendCompleted(state, older({ nextBefore: '2026-10' }), '2026-12')
    expect(next.completed.map((m) => m.month)).toEqual(['2026-12', '2026-11', '2026-10'])
    expect(next.nextBefore).toBe('2026-10')
    const last = appendCompleted(next, older({ completed: [month('2026-09', 'c4')], nextBefore: null }), '2026-10')
    expect(last.completed.map((m) => m.month)).toEqual(['2026-12', '2026-11', '2026-10', '2026-09'])
    expect(last.nextBefore).toBeNull()
  })

  it('never overwrites the first-page Pending state, whatever the older page says', () => {
    const state = startLedger(first({ pendingIncomplete: true }))
    for (const page of [older(), older({ pending: [{ id: 'x' }], pendingCount: 9, pendingIncomplete: false })]) {
      const next = appendCompleted(state, page, '2026-12')
      expect(next.pending).toBe(state.pending)
      expect(next.pendingCount).toBe(1)
      expect(next.pendingIncomplete).toBe(true)
    }
  })

  it('ignores a stale replay of a response that was already applied', () => {
    const state = startLedger(first())
    const once = appendCompleted(state, older({ nextBefore: '2026-10' }), '2026-12')
    const replay = appendCompleted(once, older({ nextBefore: '2026-10' }), '2026-12')
    expect(replay).toBe(once)
    expect(replay.completed.map((m) => m.month)).toEqual(['2026-12', '2026-11', '2026-10'])
  })

  it('ignores an out-of-order reply for a later cursor that arrives before the earlier one', () => {
    const state = startLedger(first())
    const early = appendCompleted(state, older({ completed: [month('2026-09', 'c4')], nextBefore: null }), '2026-10')
    expect(early).toBe(state)
    const second = appendCompleted(state, older({ nextBefore: '2026-10' }), '2026-12')
    const third = appendCompleted(second, older({ completed: [month('2026-09', 'c4')], nextBefore: null }), '2026-10')
    expect(third.completed.map((m) => m.month)).toEqual(['2026-12', '2026-11', '2026-10', '2026-09'])
  })

  it('ignores any response once the cursor is exhausted, and a response for a different cursor', () => {
    const done = appendCompleted(startLedger(first()), older({ nextBefore: null }), '2026-12')
    expect(done.nextBefore).toBeNull()
    expect(appendCompleted(done, older({ completed: [month('2026-01', 'late')] }), '2026-12')).toBe(done)
    expect(appendCompleted(done, older({ completed: [month('2026-01', 'late')] }), null)).toBe(done)
    const live = startLedger(first())
    expect(appendCompleted(live, older(), '2026-05')).toBe(live)
    expect(appendCompleted(live, older(), null)).toBe(live)
  })

  it('drops duplicate months and months that are not older than the cursor, and keeps newest first', () => {
    const state = startLedger(first({ completed: [month('2026-12', 'c1'), month('2026-11', 'c2')], nextBefore: '2026-11' }))
    const next = appendCompleted(state, older({ completed: [month('2026-12', 'x'), month('2026-11', 'dup'), month('2026-09', 'c4'), month('2026-10', 'c3')], nextBefore: null }), '2026-11')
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
    const mistakenly = appendCompleted(viewerB, staleForA, '2026-12')
    expect(mistakenly.completed.map((m) => m.rows.map((r) => r.id))).toEqual([['b1'], ['a2']])
    expect(viewerA.completed.map((m) => m.rows.map((r) => r.id))).toEqual([['c1']])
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
    const state = appendCompleted(startLedger(first({ pending: [], pendingCount: 0, pendingIncomplete: true })), older(), '2026-12')
    expect(pendingView(state)).toEqual({ status: 'incomplete', rows: [] })
  })
})
