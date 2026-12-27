'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronRight, PiggyBank } from 'lucide-react'
import { EmeraldPage } from '@/components/emerald/page'
import { EpChip } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { getMoneySummary, listCredits, listLedger } from '@/api/sdk.gen'
import type { PackagePurchase } from '@/api/types.gen'
import { send } from '@/lib/client/actions'
import { MONEY_PAGE_COPY } from '@/lib/format'
import { moneyTotals, moneyTotalsView, completedRefundedCents } from '@/lib/money-totals'
import { prepaidLines } from '@/lib/prepaid-view'
import { moneyOrigin, type MoneyView } from '@/lib/return-origin'
import { cn } from '@/lib/utils'
import { beginMoneyLedgerRead, finishMoneyLedgerRead, initialMoneyLedgerRead, moneyLedgerStatus, MONEY_LEDGER_READ_COPY as copy, type MoneyLedgerRead, type MoneyLedgerSegment } from '@/lib/money-ledger-read'
import { MoneyClaimChecks, type MoneyClaimChecksData } from './money-claim-checks'
import { MoneyLedgerRowView } from './money-ledger-row'

const segments = ['completed', 'pending'] as const

export function lastMonthKey(today: Date): string {
  const previous = new Date(today.getFullYear(), today.getMonth() - 1, 1)
  return `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`
}

export function MoneyLedgerScreen({ timeZone, isProvider, back, howIGetPaid, initialView = null, focus = null }: { timeZone: string; isProvider: boolean; back: React.ReactNode; howIGetPaid?: React.ReactNode; initialView?: MoneyView | null; focus?: string | null }) {
  const [segment, setSegment] = useState<MoneyLedgerSegment>(initialView ?? 'pending')
  const [ledger, setLedger] = useState(initialMoneyLedgerRead)
  const [checks, setChecks] = useState<MoneyClaimChecksData | null>(null)
  const [credits, setCredits] = useState<PackagePurchase[] | null>(null)
  const creditsRequest = useRef(0)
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
  const readCredits = useCallback(async () => {
    const request = ++creditsRequest.current
    try {
      const answer = await send(listCredits, {})
      if (request === creditsRequest.current) setCredits(answer.items)
    } catch {
      return
    }
  }, [])
  const reload = useCallback(async () => { await Promise.all([read(), readClaimChecks(), readCredits()]) }, [read, readClaimChecks, readCredits])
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
  const rows = useMemo(() => ledger.snapshot?.pending ?? [], [ledger])
  const completed = useMemo(() => ledger.snapshot?.completed ?? [], [ledger])
  const hasRows = pending ? rows.length > 0 : completed.length > 0
  const message = status === 'empty' ? (pending ? copy.pendingEmpty : copy.completedEmpty) : status === 'loaded' ? null : copy[status]
  const retry = status === 'failed' || status === 'incomplete'

  const focusIn = useCallback((ref: string) => focus != null && ref === focus, [focus])
  useEffect(() => {
    if (focus == null || segmentChosen.current) return
    if (!rows.some((r) => focusIn(r.ref)) && completed.some((m) => m.rows.some((r) => focusIn(r.ref)))) setSegment('completed')
  }, [focus, focusIn, rows, completed])

  const totals = moneyTotalsView(ledger, segment)
  const usable = credits === null ? null : prepaidLines(credits)
  const prepaidLeft = usable === null ? 0 : usable.reduce((sum, line) => sum + line.left, 0)
  const leftByPurchase = new Map((usable ?? []).map((line) => [line.id, line.left]))
  const completedTotals = pending ? null : moneyTotals(ledger, segment)
  const pendingTotals = pending ? moneyTotals(ledger, segment) : null
  const playerPlain = !isProvider && ((pending && pendingTotals !== null && pendingTotals.receiveCents === 0) || (!pending && completedTotals !== null && completedTotals.receiveCents === 0 && completedRefundedCents(ledger) === 0))
  const heroCells: { label: string; text: string; sign?: 'in' | 'out' }[] | null = !totals ? null : playerPlain
    ? [{ ...totals.cells[1], sign: 'out' as const }, ...(!pending && prepaidLeft > 0 ? [{ label: 'Prepaid lessons left', text: String(prepaidLeft) }] : [])]
    : [{ ...totals.cells[0], sign: 'in' as const }, { ...totals.cells[1], sign: 'out' as const }]
  const controls = (
    <>
      {heroCells && (
        <div data-money-totals className="grid grid-cols-2 gap-2 pb-1.5 pt-1">
          {heroCells.map((cell) => (
            <div key={cell.label} className={cn('flex h-[52px] flex-col items-center justify-center rounded-[10px] border border-[#E4E8E6] bg-white', heroCells.length === 1 && 'col-span-2')}>
              <strong className="text-[19px] font-bold tabular-nums text-[#1D2124]">
                {cell.sign === 'in' ? <PiggyBank aria-hidden="true" className="mr-1 inline-block h-[19px] w-[19px] align-middle text-[#4F7463]" /> : cell.sign === 'out' ? <span aria-hidden="true">💸 </span> : null}{cell.text}
              </strong>
              <small className="text-[11px] text-[#61686B]">{cell.label}</small>
            </div>
          ))}
        </div>
      )}
      {!pending && !playerPlain && prepaidLeft > 0 && (
        <p className="pb-1 text-sm text-[#61686B]">Prepaid lessons left · <strong className="tabular-nums text-[#1D2124]">{prepaidLeft}</strong></p>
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
      {isProvider && pending && <div className="mt-3"><MoneyClaimChecks checks={checks} reload={reload} /></div>}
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
          ? rows.length > 0 && <ul>{rows.map((row) => <MoneyLedgerRowView key={row.id} row={row} isPending reload={reload} origin={moneyOrigin('pending')} focused={focusIn(row.ref)} timeZone={timeZone} />)}</ul>
          : completed.map((month) => (
            <Fragment key={month.month}>
              <h2 className="sr-only">{month.monthText}</h2>
              <ul>{month.rows.map((row) => <MoneyLedgerRowView key={row.id} row={row} isPending={false} reload={reload} origin={moneyOrigin('completed')} focused={focusIn(row.ref)} timeZone={timeZone} purchaseLeft={row.kind === 'purchase' ? (leftByPurchase.get(row.ref) ?? null) : null} />)}</ul>
            </Fragment>
          ))}
        {canLoadOlder && <div ref={tail} className="h-px" aria-hidden="true" />}
        {!pending && isProvider && (
          <Link href={`/money?month=${lastMonthKey(new Date())}`} className="flex min-h-11 items-center justify-between px-1 text-sm text-muted-foreground">
            Month by month<ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        )}
      </div>
    </EmeraldPage>
  )
}
