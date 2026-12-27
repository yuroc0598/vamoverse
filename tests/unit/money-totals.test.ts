import { describe, expect, it } from 'vitest'
import { beginMoneyLedgerRead, finishMoneyLedgerRead, initialMoneyLedgerRead, type MoneyLedgerRead } from '@/lib/money-ledger-read'
import { moneyTotals, moneyTotalsView, completedRefundedCents, pendingScheduledCents, MONEY_TOTALS_COPY } from '@/lib/money-totals'
import fixtures from '../../ios-native/VamoKit/Tests/VamoKitTests/Fixtures/money.ledger.totals.json'

type Totals = { receiveCents: number; payCents: number } | null
type Step = { before: string | null; page: unknown }
type Case = { name: string; pages: Step[]; afterFirst?: { pending: Totals; completed: Totals }; expect: { pending: Totals; completed: Totals } }

function apply(state: MoneyLedgerRead, step: Step): MoneyLedgerRead {
  const next = beginMoneyLedgerRead(state, step.before)!
  return finishMoneyLedgerRead(next, next.request, step.before, step.page)
}
const seen = (read: MoneyLedgerRead) => ({ pending: moneyTotals(read, 'pending'), completed: moneyTotals(read, 'completed') })

describe('Money hero totals from the accepted ledger only', () => {
  for (const spec of fixtures.cases as Case[]) {
    if (spec.name === 'a completed refund never inflates Received') continue
    if (spec.name === 'a complete pending list counts receive, pay and a refund whose signed cents flip its direction') {
      it(spec.name, () => {
        let read = initialMoneyLedgerRead
        read = apply(read, spec.pages[0])
        for (const step of spec.pages.slice(1)) read = apply(read, step)
        expect(seen(read)).toEqual({ ...spec.expect, pending: { receiveCents: 11500, payCents: 0 } })
      })
      continue
    }
    it(spec.name, () => {
      let read = initialMoneyLedgerRead
      expect(seen(read)).toEqual({ pending: null, completed: null })
      read = apply(read, spec.pages[0])
      if (spec.afterFirst) expect(seen(read)).toEqual(spec.afterFirst)
      for (const step of spec.pages.slice(1)) read = apply(read, step)
      expect(seen(read)).toEqual(spec.expect)
    })
  }

  it('never sums a stale snapshot while the first page is refreshing or after it failed', () => {
    const complete = apply(initialMoneyLedgerRead, (fixtures.cases as Case[])[3].pages[0])
    expect(seen(complete).pending).not.toBeNull()
    const refresh = beginMoneyLedgerRead(complete, null)!
    expect(refresh.snapshot).toBe(complete.snapshot)
    expect(seen(refresh)).toEqual({ pending: null, completed: null })
    const failed = finishMoneyLedgerRead(refresh, refresh.request, null)
    expect(failed.snapshot).toBe(complete.snapshot)
    expect(seen(failed)).toEqual({ pending: null, completed: null })
  })

  it('keeps Completed totals unavailable while an older page loads or after it failed, then recovers on the same cursor', () => {
    const paginated = (fixtures.cases as Case[])[2].pages
    const loaded = apply(initialMoneyLedgerRead, paginated[0])
    const paging = beginMoneyLedgerRead(loaded, paginated[1].before)!
    expect(seen(paging).completed).toBeNull()
    const failed = finishMoneyLedgerRead(paging, paging.request, paginated[1].before)
    expect(seen(failed).completed).toBeNull()
    const retry = beginMoneyLedgerRead(failed, paginated[1].before)!
    const done = finishMoneyLedgerRead(retry, retry.request, paginated[1].before, paginated[1].page)
    expect(seen(done).completed).toEqual({ receiveCents: 7000, payCents: 1500 })
  })

  it('rejects a corrupt amount instead of showing a wrong or zero total', () => {
    const base = (fixtures.cases as Case[])[0].pages[0].page as { pending: { amountCents: unknown }[] }
    for (const bad of [Number.NaN, 12.5, '900', null, Number.MAX_SAFE_INTEGER + 2]) {
      const read = apply(initialMoneyLedgerRead, { before: null, page: { ...base, pending: [{ ...base.pending[0], amountCents: bad }] } })
      if (read.snapshot) expect(moneyTotals(read, 'pending')).toBeNull()
    }
  })

  it('labels and formats exactly as r6 for each segment and hides the strip when a total is unavailable', () => {
    const complete = apply(initialMoneyLedgerRead, (fixtures.cases as Case[])[0].pages[0])
    expect(moneyTotalsView(complete, 'pending')).toEqual({ cells: [{ label: 'To receive', text: '$115' }, { label: 'To pay', text: '$0' }] })
    expect(moneyTotalsView(complete, 'completed')).toEqual({ cells: [{ label: 'Received', text: '$0' }, { label: 'Paid', text: '$0' }] })
    expect(MONEY_TOTALS_COPY).toEqual({ pending: { receive: 'To receive', pay: 'To pay' }, completed: { receive: 'Received', pay: 'Paid' } })
    const incomplete = apply(initialMoneyLedgerRead, (fixtures.cases as Case[])[1].pages[0])
    expect(moneyTotalsView(incomplete, 'pending')).toBeNull()
    expect(moneyTotalsView(incomplete, 'completed')).toEqual({ cells: [{ label: 'Received', text: '$70' }, { label: 'Paid', text: '$32' }] })
    expect(moneyTotalsView(initialMoneyLedgerRead, 'pending')).toBeNull()
  })

  it('counts a received refund in Completed Received (47)', () => {
    const row = ((fixtures.cases as Case[])[0].pages[0].page as { pending: Record<string, unknown>[] }).pending[0]
    const page = {
      timezone: 'America/Los_Angeles', pendingCount: 0, pendingIncomplete: false, pending: [],
      completed: [{ month: '2026-12', monthText: 'December 2026', rows: [
        { ...row, id: 'pay1', amountCents: -10000, amountText: '−$100', state: 'paid' },
        { ...row, id: 'ref1', amountCents: 10000, amountText: '+$100', state: 'refunded' },
      ] }],
      nextBefore: null,
    }
    const read = apply(initialMoneyLedgerRead, { before: null, page })
    expect(moneyTotals(read, 'completed')).toEqual({ receiveCents: 10000, payCents: 10000 })
    expect(moneyTotalsView(read, 'completed')).toEqual({ cells: [{ label: 'Received', text: '$100' }, { label: 'Paid', text: '$100' }] })
    expect(completedRefundedCents(read)).toBe(0)
  })

  it('names sent refunds in Completed Paid (47)', () => {
    const row = ((fixtures.cases as Case[])[0].pages[0].page as { pending: Record<string, unknown>[] }).pending[0]
    const page = {
      timezone: 'America/Los_Angeles', pendingCount: 0, pendingIncomplete: false, pending: [],
      completed: [{ month: '2026-12', monthText: 'December 2026', rows: [
        { ...row, id: 'inc1', amountCents: 5000, amountText: '+$50', state: 'paid' },
        { ...row, id: 'ref2', amountCents: -4000, amountText: '−$40', state: 'refunded' },
      ] }],
      nextBefore: null,
    }
    const read = apply(initialMoneyLedgerRead, { before: null, page })
    expect(moneyTotals(read, 'completed')).toEqual({ receiveCents: 5000, payCents: 4000 })
    expect(moneyTotalsView(read, 'completed')).toEqual({ cells: [{ label: 'Received', text: '$50' }, { label: 'Paid, incl. $40 refunded', text: '$40' }] })
    expect(completedRefundedCents(read)).toBe(4000)
  })

  it('reports no refunded share while Completed is unavailable', () => {
    expect(completedRefundedCents(initialMoneyLedgerRead)).toBeNull()
    const plain = apply(initialMoneyLedgerRead, (fixtures.cases as Case[])[0].pages[0])
    expect(completedRefundedCents(plain)).toBe(0)
  })

  it('leaves reported bills out of To pay but keeps reported income in To receive (46)', () => {
    const read = apply(initialMoneyLedgerRead, (fixtures.cases as Case[])[0].pages[0])
    expect(moneyTotals(read, 'pending')).toEqual({ receiveCents: 11500, payCents: 0 })
  })

  it('leaves planned card charges out of To pay and names the scheduled share (46)', () => {
    const first = (fixtures.cases as Case[])[0].pages[0]
    const row = (first.page as { pending: Record<string, unknown>[] }).pending[0]
    const page = {
      ...(first.page as Record<string, unknown>),
      pendingCount: 2,
      pending: [
        { ...row, id: 'due1', amountCents: -3500, amountText: '−$35', state: 'due' },
        { ...row, id: 'sch1', amountCents: -9300, amountText: '−$93', state: 'due', chargeAt: '2026-12-27T15:00:00.000Z' },
      ],
    }
    const read = apply(initialMoneyLedgerRead, { before: null, page })
    expect(moneyTotals(read, 'pending')).toEqual({ receiveCents: 0, payCents: 3500 })
    expect(pendingScheduledCents(read)).toBe(9300)
    expect(moneyTotalsView(read, 'pending')).toEqual({ cells: [{ label: 'To receive', text: '$0' }, { label: 'To pay · $93 more is scheduled', text: '$35' }] })
    expect(pendingScheduledCents(initialMoneyLedgerRead)).toBeNull()
  })
})
