'use client'

import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { call } from '@/lib/client/api'
import { beginMoneyLedgerRead, finishMoneyLedgerRead, initialMoneyLedgerRead, moneyLedgerStatus, MONEY_LEDGER_READ_COPY as copy, type MoneyLedgerRead, type MoneyLedgerSegment } from '@/lib/money-ledger-read'
import { MoneyClaimChecks, type MoneyClaimChecksData } from './money-claim-checks'
import { MoneyLedgerRowView } from './money-ledger-row'

const segments = ['completed', 'pending'] as const

export function MoneyLedgerScreen({ timeZone, isProvider }: { timeZone: string; isProvider: boolean }) {
  const [segment, setSegment] = useState<MoneyLedgerSegment>('pending')
  const [ledger, setLedger] = useState(initialMoneyLedgerRead)
  const [checks, setChecks] = useState<MoneyClaimChecksData | null>(null)
  const claimsRequest = useRef(0)
  const current = useRef(initialMoneyLedgerRead)
  const segmentChosen = useRef(false)
  const tail = useRef<HTMLDivElement>(null)

  const update = useCallback((next: MoneyLedgerRead) => {
    if (next === current.current) return
    current.current = next
    setLedger(next)
  }, [])

  const read = useCallback(async (before: string | null = null) => {
    const next = beginMoneyLedgerRead(current.current, before)
    if (!next) return
    update(next)
    let result: unknown
    try {
      result = await call('money.ledger', { timezone: before === null ? timeZone : next.snapshot!.timezone, before })
    } catch {
      result = undefined
    }
    const settled = finishMoneyLedgerRead(current.current, next.request, before, result)
    if (before === null && settled !== current.current && settled.first === 'ready' && !segmentChosen.current) {
      segmentChosen.current = true
      if (moneyLedgerStatus(settled, 'pending') === 'empty') setSegment('completed')
    }
    update(settled)
  }, [timeZone, update])

  const readClaimChecks = useCallback(async () => {
    if (!isProvider) return
    const request = ++claimsRequest.current
    try {
      const summary = await call('money.summary', {})
      if (request === claimsRequest.current) setChecks(summary.claimChecks)
    } catch {
      return
    }
  }, [isProvider])
  const reload = useCallback(async () => { await Promise.all([read(), readClaimChecks()]) }, [read, readClaimChecks])
  useEffect(() => {
    void reload()
    const onVisible = () => { if (document.visibilityState === 'visible') void reload() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [reload])

  const cursor = ledger.snapshot?.nextBefore ?? null
  const canLoadOlder = segment === 'completed' && ledger.first === 'ready' && ledger.older === 'ready' && cursor !== null
  useEffect(() => {
    const target = tail.current
    if (!canLoadOlder || !target) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect()
        void read(cursor)
      }
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [canLoadOlder, cursor, read])

  const status = moneyLedgerStatus(ledger, segment)
  const pending = segment === 'pending'
  const rows = ledger.snapshot?.pending ?? []
  const completed = ledger.snapshot?.completed ?? []
  const hasRows = pending ? rows.length > 0 : completed.length > 0
  const message = status === 'empty' ? (pending ? copy.pendingEmpty : copy.completedEmpty) : status === 'loaded' ? null : copy[status]
  const retry = status === 'failed' || status === 'incomplete'

  return (
    <section className="space-y-3">
      {isProvider && <MoneyClaimChecks checks={checks} reload={reload} />}
      <div className="flex border-b" role="group" aria-label="Money">
        {segments.map((choice) => (
          <button key={choice} type="button" aria-pressed={segment === choice} onClick={() => { segmentChosen.current = true; setSegment(choice) }}
            className="min-h-11 flex-1 border-b-2 border-transparent px-3 text-sm font-semibold text-muted-foreground aria-pressed:border-primary aria-pressed:text-primary">
            {copy[choice]}
          </button>
        ))}
      </div>
      <div className="space-y-3">
        {message && (
          <div className={status === 'empty' ? 'px-4 py-3 text-sm text-muted-foreground' : 'border-l-2 bg-muted px-4 py-3 text-sm'}>
            <p role="status">{message}</p>
            {retry && (
              <button type="button" className="min-h-11 font-semibold text-primary" onClick={() => void (!pending && ledger.older === 'failed' && cursor ? read(cursor) : reload())}>
                {copy.retry}
              </button>
            )}
          </div>
        )}
        {status === 'loading' && !hasRows && (
          <div aria-hidden="true" className="space-y-1 px-3">
            {[0, 1, 2].map((index) => (
              <div key={index} className="flex min-h-14 flex-col justify-center gap-2 border-b">
                <span className="h-2.5 w-1/2 rounded bg-muted" />
                <span className="h-2.5 w-1/3 rounded bg-muted" />
              </div>
            ))}
          </div>
        )}
        {pending
          ? rows.length > 0 && <ul>{rows.map((row) => <MoneyLedgerRowView key={row.id} row={row} isPending reload={reload} />)}</ul>
          : completed.map((month) => (
            <Fragment key={month.month}>
              <h2 className="px-4 pt-2 text-sm font-semibold text-muted-foreground">{month.monthText}</h2>
              <ul>{month.rows.map((row) => <MoneyLedgerRowView key={row.id} row={row} isPending={false} reload={reload} />)}</ul>
            </Fragment>
          ))}
        {canLoadOlder && <div ref={tail} className="h-px" aria-hidden="true" />}
      </div>
    </section>
  )
}
