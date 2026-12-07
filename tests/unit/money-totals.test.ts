import { describe, expect, it } from 'vitest'
import { beginMoneyLedgerRead, finishMoneyLedgerRead, initialMoneyLedgerRead, type MoneyLedgerRead } from '@/lib/money-ledger-read'
import { moneyTotals, moneyTotalsView, MONEY_TOTALS_COPY } from '@/lib/money-totals'
import envelope from '../../ios-native/VamoKit/Tests/VamoKitTests/Fixtures/money.ledger.totals.json'

const fixtures = envelope.data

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
    expect(moneyTotalsView(complete, 'pending')).toEqual({ cells: [{ label: 'To receive', text: '$115' }, { label: 'To pay', text: '$35' }] })
    expect(moneyTotalsView(complete, 'completed')).toEqual({ cells: [{ label: 'Received', text: '$0' }, { label: 'Paid', text: '$0' }] })
    expect(MONEY_TOTALS_COPY).toEqual({ pending: { receive: 'To receive', pay: 'To pay' }, completed: { receive: 'Received', pay: 'Paid' } })
    const incomplete = apply(initialMoneyLedgerRead, (fixtures.cases as Case[])[1].pages[0])
    expect(moneyTotalsView(incomplete, 'pending')).toBeNull()
    expect(moneyTotalsView(incomplete, 'completed')).toEqual({ cells: [{ label: 'Received', text: '$70' }, { label: 'Paid', text: '$32' }] })
    expect(moneyTotalsView(initialMoneyLedgerRead, 'pending')).toBeNull()
  })
})
