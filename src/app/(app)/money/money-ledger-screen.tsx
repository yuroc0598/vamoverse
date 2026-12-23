'use client'

import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { EmeraldPage } from '@/components/emerald/page'
import { EpChip } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { getMoneySummary, listLedger } from '@/api/sdk.gen'
import { send } from '@/lib/client/actions'
import { MONEY_PAGE_COPY } from '@/lib/format'
import { moneyTotalsView } from '@/lib/money-totals'
import { moneyOrigin, type MoneyView } from '@/lib/return-origin'
import { cn } from '@/lib/utils'
import { beginMoneyLedgerRead, finishMoneyLedgerRead, initialMoneyLedgerRead, moneyLedgerStatus, MONEY_LEDGER_READ_COPY as copy, type MoneyLedgerRead, type MoneyLedgerSegment } from '@/lib/money-ledger-read'
import { MoneyClaimChecks, type MoneyClaimChecksData } from './money-claim-checks'
import { MoneyLedgerRowView } from './money-ledger-row'

const segments = ['completed', 'pending'] as const

export function MoneyLedgerScreen({ timeZone, isProvider, back, howIGetPaid, initialView = null, focus = null }: { timeZone: string; isProvider: boolean; back: React.ReactNode; howIGetPaid?: React.ReactNode; initialView?: MoneyView | null; focus?: string | null }) {
  const [segment, setSegment] = useState<MoneyLedgerSegment>(initialView ?? 'pending')
  const [ledger, setLedger] = useState(initialMoneyLedgerRead)
  const [checks, setChecks] = useState<MoneyClaimChecksData | null>(null)
  const claimsRequest = useRef(0)
  const current = useRef(initialMoneyLedgerRead)
  const segmentChosen = useRef(initialView !== null)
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
      result = await send(listLedger, { query: { timezone: before === null ? timeZone : next.snapshot!.timezone, before: before ?? undefined } })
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
      const summary = await send(getMoneySummary, {})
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

  const focusIn = (ref: string) => focus != null && ref === focus
  useEffect(() => {
    if (focus == null || segmentChosen.current) return
    if (!rows.some((r) => focusIn(r.ref)) && completed.some((m) => m.rows.some((r) => focusIn(r.ref)))) setSegment('completed')
  }, [focus, rows, completed])

  const totals = moneyTotalsView(ledger, segment)
  const controls = (
    <>
      {totals && (
        <div data-money-totals className="grid grid-cols-2 gap-3 pb-1.5 pt-1">
          {totals.cells.map((cell, index) => (
            <div key={cell.label} className={cn('grid gap-1', index === 1 && 'border-l border-white/[0.28] pl-4')}>
              <small className={cn('text-[13px]', EP.text.onGreenSub)}>{cell.label}</small>
              <strong className={cn('text-[27px] font-bold tabular-nums tracking-[-0.03em]', EP.text.lime)}>{cell.text}</strong>
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-[3px] rounded-[13px] border border-white/[0.42] p-[3px]" role="group" aria-label="Money">
        {segments.map((choice) => (
          <EpChip key={choice} surface="green" selected={segment === choice} onClick={() => { segmentChosen.current = true; setSegment(choice) }} className="min-h-11 flex-1 rounded-[9px]">
            {copy[choice]}
          </EpChip>
        ))}
      </div>
    </>
  )

  return (
    <EmeraldPage title={MONEY_PAGE_COPY.title} back={back} controls={controls}>
      {howIGetPaid}
      {isProvider && <MoneyClaimChecks checks={checks} reload={reload} />}
      <div className="space-y-3">
        {message && (
          <div className={status === 'empty' ? cn('py-3 text-sm', EP.text.secondary) : cn('text-sm', EP.pearlStrip)}>
            <p role="status">{message}</p>
            {retry && (
              <button type="button" className={cn('min-h-11 font-semibold', EP.text.link)} onClick={() => void (!pending && ledger.older === 'failed' && cursor ? read(cursor) : reload())}>
                {copy.retry}
              </button>
            )}
          </div>
        )}
        {status === 'loading' && !hasRows && (
          <div aria-hidden="true" className="space-y-1">
            {[0, 1, 2].map((index) => (
              <div key={index} className="flex min-h-14 flex-col justify-center gap-2 border-b border-emerald-pearl-jade-mint/30">
                <span className="h-2.5 w-1/2 rounded bg-emerald-pearl-pearl-white" />
                <span className="h-2.5 w-1/3 rounded bg-emerald-pearl-pearl-white" />
              </div>
            ))}
          </div>
        )}
        {pending
          ? rows.length > 0 && <ul>{rows.map((row) => <MoneyLedgerRowView key={row.id} row={row} isPending reload={reload} origin={moneyOrigin('pending')} focused={focusIn(row.ref)} />)}</ul>
          : completed.map((month) => (
            <Fragment key={month.month}>
              <h2 className="sr-only">{month.monthText}</h2>
              <ul>{month.rows.map((row) => <MoneyLedgerRowView key={row.id} row={row} isPending={false} reload={reload} origin={moneyOrigin('completed')} focused={focusIn(row.ref)} />)}</ul>
            </Fragment>
          ))}
        {canLoadOlder && <div ref={tail} className="h-px" aria-hidden="true" />}
      </div>
    </EmeraldPage>
  )
}
