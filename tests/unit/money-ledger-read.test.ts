import { describe, expect, it } from 'vitest'
import { beginMoneyLedgerRead, finishMoneyLedgerRead, initialMoneyLedgerRead, moneyLedgerStatus, type MoneyLedgerRead } from '@/lib/money-ledger-read'
import envelope from '../../ios-native/VamoKit/Tests/VamoKitTests/Fixtures/money.ledger.read-states.json'

const fixtures = envelope.data

const begin = (state: MoneyLedgerRead, before: string | null = null) => beginMoneyLedgerRead(state, before)!
const first = (page: unknown) => {
  const state = begin(initialMoneyLedgerRead)
  return finishMoneyLedgerRead(state, state.request, null, page)
}

describe('Money read states', () => {
  it('only renders empty after a complete successful read of the segment', () => {
    for (const segment of ['pending', 'completed'] as const) {
      expect(moneyLedgerStatus(initialMoneyLedgerRead, segment)).toBe('loading')
      expect(moneyLedgerStatus(first(undefined), segment)).toBe('failed')
      expect(moneyLedgerStatus(first({ pending: [], completed: [] }), segment)).toBe('failed')
      expect(moneyLedgerStatus(first(fixtures.empty), segment)).toBe('empty')
    }
    expect(moneyLedgerStatus(first(fixtures.incomplete), 'pending')).toBe('incomplete')
    expect(moneyLedgerStatus(first(fixtures.incomplete), 'completed')).toBe('empty')
  })

  it('keeps known rows and suppresses stale empty copy if a first-page refresh is loading or fails', () => {
    const populated = first(fixtures.first)
    expect(moneyLedgerStatus(populated, 'pending')).toBe('incomplete')
    const refresh = begin(populated)
    expect(moneyLedgerStatus(refresh, 'pending')).toBe('loading')
    const failed = finishMoneyLedgerRead(refresh, refresh.request, null)
    expect(moneyLedgerStatus(failed, 'pending')).toBe('failed')
    expect(moneyLedgerStatus(failed, 'completed')).toBe('failed')
    expect(failed.snapshot).toBe(populated.snapshot)
    const retry = begin(failed)
    const recovered = finishMoneyLedgerRead(retry, retry.request, null, fixtures.empty)
    expect(moneyLedgerStatus(recovered, 'completed')).toBe('empty')
    const refreshingEmpty = begin(recovered)
    expect(moneyLedgerStatus(finishMoneyLedgerRead(refreshingEmpty, refreshingEmpty.request, null), 'completed')).toBe('failed')
  })

  it('keeps failed append separate from Pending and retries the same cursor', () => {
    const cursor = fixtures.first.nextBefore
    const loaded = first(fixtures.first)
    const paging = begin(loaded, cursor)
    expect(moneyLedgerStatus(paging, 'completed')).toBe('loading')
    const failed = finishMoneyLedgerRead(paging, paging.request, cursor)
    expect(moneyLedgerStatus(failed, 'completed')).toBe('incomplete')
    expect(moneyLedgerStatus(failed, 'pending')).toBe('incomplete')
    expect(failed.snapshot).toBe(loaded.snapshot)
    const retry = begin(failed, cursor)
    const complete = finishMoneyLedgerRead(retry, retry.request, cursor, fixtures.older)
    expect(complete.snapshot?.pending).toEqual(fixtures.first.pending)
    expect(complete.snapshot?.pendingCount).toBe(1)
    expect(complete.snapshot?.pendingIncomplete).toBe(true)
    expect(complete.snapshot?.completed).toEqual([...fixtures.first.completed, ...fixtures.older.completed])
    expect(complete.snapshot?.nextBefore).toBeNull()
    expect(moneyLedgerStatus(complete, 'completed')).toBe('loaded')
  })

  it('ignores in-flight pagination replies after a refresh, even when a new read has the same cursor', () => {
    const cursor = fixtures.first.nextBefore
    const paging = begin(first(fixtures.first), cursor)
    const refreshing = begin(paging)
    const refreshed = finishMoneyLedgerRead(refreshing, refreshing.request, null, fixtures.first)
    expect(finishMoneyLedgerRead(refreshed, paging.request, cursor, fixtures.older)).toBe(refreshed)
    const retried = begin(refreshed, cursor)
    expect(finishMoneyLedgerRead(retried, retried.request, cursor, { ...fixtures.older, nextBefore: cursor }).older).toBe('failed')
    expect(finishMoneyLedgerRead(retried, retried.request, cursor, { ...fixtures.older, timezone: 'UTC' }).older).toBe('failed')
  })
})
