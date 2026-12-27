"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { send, useAction } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { startThread } from '@/api/sdk.gen'
import { formatMoney } from '@/lib/format'
import { cancelBookingPlayers, type CancelMoney, type CancelQuote, type MoveConflictDetails } from '@/lib/moves-api'
import type { MoveAskCoach } from '@/api/types.gen'
import { MOVE_CANCEL_COPY, MOVE_REASON_LABELS, afterCancelSentence, alreadyCancelledLine, backRows, campBillRule, campKind, cancelAndGetBack, cancelAndStillPay, cancelBothTitle, cancelCampDayFor, cancelKindButton, cancelKindTitle, cancelOwnSpotTitle, cancelSpotTitle, cancelWithFeeButton, cancelledNotice, cancelledSpotsLine, firstName, freeCancelSentence, freeEndedLine, freeTermsLine, latePrepaidLine, lateRuleLine, methodLabel, monthDay, movedRuleLine, offBillCents, perChildLine, seesThisLine, severalWays, startedLine, whatChangedLine, whatWhen } from '@/lib/move-format'
import { ReasonPicker, WhatChangedBox } from '@/components/move-change'
import type { CancelAll } from '@/api/types.gen'

const FAMILY_REASONS = ['court_availability', 'weather', 'sick', 'injury', 'work_school', 'other']

function isGroupKind(kind: string): boolean {
  return kind === 'group' || kind === 'semi_private' || kind === 'tournament'
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>
  )
}

function MixedLines({ money, coachFirst, timeZone, kind, hideRule, whole }: { money: CancelMoney; coachFirst: string; timeZone: string; kind: string; hideRule: boolean; whole: boolean }) {
  const reported = money.reportedCents ?? 0
  const claim = money.back.lines.find((line) => line.way === 'if_arrived')
  const rule = campKind(kind) && money.freeUntil ? campBillRule(coachFirst, money.freeUntil, timeZone, money.feePercent, whole) : lateRuleLine(money.windowHours, kind, money.freeUntil, timeZone)
  return (
    <div className="space-y-2">
      {!hideRule && <p className="text-sm">{rule}</p>}
      <dl className="space-y-1 text-sm">
        {money.receivedCents > 0 && <Line label="Paid" value={formatMoney(money.receivedCents)} />}
        {reported > 0 && <Line label={`Reported by ${methodLabel(claim?.method ?? 'venmo')}`} value={`${formatMoney(reported)} · waiting for ${coachFirst}`} />}
        {money.lateFeeCents > 0 && <Line label="Late fee" value={formatMoney(money.lateFeeCents)} />}
        {money.cardFeeKeptCents > 0 && <Line label="Card fee" value={`${formatMoney(money.cardFeeKeptCents)} · not given back`} />}
        {backRows(money, coachFirst).map((row) => <Line key={row.way} label={row.label} value={formatMoney(row.cents)} />)}
        {(money.remainingBillCents ?? 0) > 0 && <Line label={kind === 'tournament' ? 'Remaining tournament bill' : 'Remaining camp bill'} value={`${formatMoney(money.remainingBillCents ?? 0)} before card fee`} />}
      </dl>
    </div>
  )
}

function LateLines({ money, coachFirst, timeZone, forDay, kind = 'private', hideRule = false }: { money: CancelMoney; coachFirst: string; timeZone: string; forDay: string | null; kind?: string; hideRule?: boolean }) {
  const line = new Set(money.back.lines.map((l) => l.way)).size === 1 ? money.back.lines[0] : null
  const reported = line?.way === 'if_arrived' && line.method ? line : null
  const offBill = campKind(kind) && !reported && money.paidCents === 0
  const rule = (offBill || (reported && campKind(kind))) && money.freeUntil ? campBillRule(coachFirst, money.freeUntil, timeZone, money.feePercent) : lateRuleLine(money.windowHours, kind, money.freeUntil, timeZone)
  const paidLabel = forDay ? (offBill ? `For ${forDay}` : `Paid for ${forDay}`) : 'Paid'
  const paid = (offBill && money.paidCents === 0 ? money.owedCents : money.chargedCents) ?? money.paidCents
  const part = reported && campKind(kind) && forDay && (money.reportedCents ?? 0) > (money.owedCents ?? 0) ? money.owedCents ?? 0 : 0
  return (
    <div className="space-y-2">
      {!hideRule && <p className="text-sm">{rule}</p>}
      <dl className="space-y-1 text-sm">
      {reported && <Line label={`Reported by ${methodLabel(reported.method as string)}`} value={`${formatMoney(money.reportedCents ?? reported.priceCents)} · waiting for ${coachFirst}`} />}
      {part > 0 && <Line label={`For ${forDay}`} value={formatMoney(part)} />}
      {!reported && paid > 0 && <Line label={paidLabel} value={formatMoney(paid)} />}
      {money.lateFeeCents > 0 && <Line label="Late fee" value={formatMoney(money.lateFeeCents)} />}
      {money.cardFeeKeptCents > 0 && <Line label="Card fee" value={`${formatMoney(money.cardFeeKeptCents)} · not given back`} />}
      {(line?.way === 'card' || line?.way === 'nothing') && money.paidCents > 0 && <Line label="Back to your card" value={formatMoney(money.back.totalCents)} />}
      {line?.way === 'coach_sends' && <Line label={`${coachFirst} sends back`} value={formatMoney(money.back.totalCents)} />}
      {reported && <Line label={`${coachFirst} sends back, if it arrived`} value={formatMoney(money.back.totalCents)} />}
      {(offBill || line?.way === 'off_bill') && <Line label="Comes off your bill" value={formatMoney(offBillCents(money))} />}
      {!reported && (money.remainingBillCents ?? 0) > 0 && <Line label={kind === 'tournament' ? 'Remaining tournament bill' : 'Remaining camp bill'} value={`${formatMoney(money.remainingBillCents ?? 0)} before card fee`} />}
      </dl>
    </div>
  )
}

export function CancelMoneyView({ money, coachFirst, timeZone, kind = 'private', forDay = null, nowDay = null, hideRule = false, whole = false }: { money: CancelMoney; coachFirst: string; timeZone: string; kind?: string; forDay?: string | null; nowDay?: string | null; hideRule?: boolean; whole?: boolean }) {
  if (money.freeBecause) {
    const sentence = freeCancelSentence(money, coachFirst, kind, timeZone)
    if (money.freeBecause === 'coach_moved') return <p className="text-sm">{movedRuleLine(coachFirst)} {sentence}</p>
    if (!money.freeUntil) return <p className="text-sm">Free to cancel until it starts. {sentence}</p>
    return <p className="text-sm">{freeTermsLine(money.freeUntil, timeZone, sentence, nowDay, kind === 'camp' || kind === 'tournament')}</p>
  }
  if (severalWays(money)) return <MixedLines money={money} coachFirst={coachFirst} timeZone={timeZone} kind={kind} hideRule={hideRule} whole={whole} />
  if (money.prepaidUsed && money.lateFeeCents === 0) return <p className="text-sm">{latePrepaidLine(money.windowHours, kind)}</p>
  const reportedWay = new Set(money.back.lines.map((l) => l.way)).size === 1 && money.back.lines[0]?.way === 'if_arrived'
  if (money.paidCents === 0 && money.lateFeeCents > 0 && !reportedWay && !campKind(kind)) {
    return (
      <div className="space-y-2">
        {!hideRule && <p className="text-sm">{lateRuleLine(money.windowHours, kind, money.freeUntil, timeZone)}</p>}
        <dl className="space-y-1 text-sm">
          <Line label="Late fee" value={formatMoney(money.lateFeeCents)} />
        </dl>
      </div>
    )
  }
  return <LateLines money={money} coachFirst={coachFirst} timeZone={timeZone} forDay={forDay} kind={kind} hideRule={hideRule} />
}

export function cancelQuestionLabel(money: CancelMoney, both: boolean, kind: string): string {
  if (money.freeBecause) return both ? MOVE_CANCEL_COPY.cancelSpots : cancelKindButton(kind)
  if (severalWays(money)) return money.comesBackCents > 0 ? cancelAndGetBack(money.comesBackCents) : cancelWithFeeButton(money.lateFeeCents)
  if (money.prepaidUsed && money.lateFeeCents === 0) return kind === 'hitting' ? 'Cancel and use up the session' : 'Cancel and use up the lesson'
  const line = money.back.lines[0]
  const singleWay = new Set(money.back.lines.map((l) => l.way)).size === 1 ? line?.way : null
  if (singleWay === 'if_arrived') return cancelWithFeeButton(money.lateFeeCents)
  if (both && (money.remainingBillCents ?? 0) > 0) return `Cancel · ${formatMoney(money.remainingBillCents ?? 0)} left to pay`
  if (campKind(kind) && money.paidCents === 0 && money.lateFeeCents > 0) return cancelWithFeeButton(money.lateFeeCents)
  if (money.paidCents === 0 && money.lateFeeCents > 0) return cancelAndStillPay(money.lateFeeCents)
  if (money.back.totalCents > 0) return cancelAndGetBack(money.back.totalCents)
  return MOVE_CANCEL_COPY.cancelWithNoRefund
}

export function CancelWithQuote({ bookingId, token, initial, sessionTitle, sessionKind, startsAt, endsAt, timeZone, coachFirst, cancelAll, requestAskedBy = null, askCoach = null, open, onOpenChange, nowDay = null }: {
  bookingId: string; token: string | null; initial: CancelQuote; sessionTitle: string; sessionKind: string; startsAt: string; endsAt: string
  timeZone: string; coachFirst: string; cancelAll: CancelAll | null; requestAskedBy?: 'player' | 'coach' | null; askCoach?: MoveAskCoach | null
  open: boolean; onOpenChange: (open: boolean) => void; nowDay?: string | null
}) {
  const router = useRouter()
  const message = useAction(startThread)
  const [quote, setQuote] = useState(initial)
  const [picked, setPicked] = useState<string[] | null>(() => (initial.players.length === 1 ? [initial.players[0].playerId] : null))
  const [reasonKey, setReasonKey] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [missing, setMissing] = useState(false)
  const [changed, setChanged] = useState<string | null>(null)
  const [shownTotal, setShownTotal] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const [seriesAsk, setSeriesAsk] = useState(false)
  const [closed, setClosed] = useState<'started' | 'gone' | null>(null)
  const [done, setDone] = useState<{ money: CancelMoney; reason: string; note: string } | null>(null)
  const camp = sessionKind === 'camp'
  const requestEnds = requestAskedBy === 'player'
  const startedQuote = quote.players.length > 0 && quote.players.every((p) => p.money.started)
  const sameRules = quote.players.every((p) => p.money.freeUntil === quote.players[0].money.freeUntil && p.money.freeBecause === quote.players[0].money.freeBecause
    && p.money.lateFeeCents === quote.players[0].money.lateFeeCents && p.money.paidCents === quote.players[0].money.paidCents
    && p.money.back.totalCents === quote.players[0].money.back.totalCents && p.money.prepaidUsed === quote.players[0].money.prepaidUsed)
  const bothChoice = quote.players.length === 2 && (camp || sameRules)
  const moneyOf = (ids: string[], q: CancelQuote): CancelMoney => ids.length > 1 ? (q.together ?? q.players[0].money) : (q.players.find((p) => p.playerId === ids[0])?.money ?? q.players[0].money)
  const firsts = (id: string, q: CancelQuote) => firstName(q.players.find((p) => p.playerId === id)?.name ?? '')

  async function submit(body: { playerIds?: string[]; allInSeries?: boolean }) {
    if (!reasonKey) {
      setMissing(true)
      return
    }
    if (body.playerIds) setShownTotal(moneyOf(body.playerIds, quote).back.totalCents)
    setSending(true)
    try {
      const res = await send(cancelBookingPlayers, { path: { bookingId }, body: { ...body, version: body.allInSeries ? initial.version : quote.version, reasonKey, note: note || null }, headers: { 'X-Link-Token': token } }, newId())
      if (body.allInSeries) {
        toast.success(res.summary || res.message)
      } else {
        const ids = body.playerIds ?? []
        const left = quote.players.filter((p) => !ids.includes(p.playerId))
        if (left.length) {
          toast.success(cancelledSpotsLine(ids.map((id) => firsts(id, quote)), left.map((p) => firstName(p.name)), coachFirst, camp))
          setQuote({ ...quote, players: left, together: null })
          setPicked(left.length > 1 ? null : [left[0].playerId])
          setReasonKey(null)
          setNote('')
          setMissing(false)
          onOpenChange(false)
        } else {
          toast.success(cancelledNotice(moneyOf(ids, quote), coachFirst))
          setDone({ money: moneyOf(ids, quote), reason: MOVE_REASON_LABELS[reasonKey] ?? reasonKey, note })
        }
      }
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        const details = (error.details ?? {}) as Partial<MoveConflictDetails> & { reason?: string }
        if (details.reason === 'booking_cancelled') {
          setClosed('gone')
          router.refresh()
          return
        }
        if (details.reason === 'session_started') {
          setClosed('started')
          router.refresh()
          return
        }
        const fresh = details.cancelQuote ?? null
        if (fresh) {
          const shownMoney = body.playerIds ? moneyOf(body.playerIds, quote) : null
          setQuote(fresh)
          if (body.playerIds) {
            const kept = body.playerIds.filter((id) => fresh.players.some((p) => p.playerId === id))
            setPicked(kept.length ? kept : null)
            const freshMoney = kept.length ? moneyOf(kept, fresh) : null
            if (freshMoney?.started && !camp) {
              setClosed('started')
              router.refresh()
              return
            }
            if (shownMoney?.freeBecause && freshMoney && !freshMoney.freeBecause && !freshMoney.started) {
              setChanged(freeEndedLine(shownMoney.freeUntil, freshMoney.back.totalCents, freshMoney.paidCents, timeZone))
            } else {
              const started = freshMoney?.started ? { noun: camp ? 'camp' : isGroupKind(sessionKind) ? 'class' : sessionKind === 'hitting' ? 'session' : 'lesson', startsAt, timeZone } : null
              setChanged(whatChangedLine(freshMoney ? freshMoney.back.totalCents : null, shownTotal ?? moneyOf(body.playerIds, quote).back.totalCents, started))
            }
          } else {
            setChanged(whatChangedLine(null, null))
          }
          router.refresh()
        } else {
          setChanged(whatChangedLine(null, null))
          router.refresh()
        }
      } else if (error instanceof ApiError && error.code === 'unprocessable') {
        setMissing(true)
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setSending(false)
    }
  }

  if (closed) {
    const noun = camp ? 'camp day' : sessionKind === 'tournament' ? 'tournament' : isGroupKind(sessionKind) ? 'class' : sessionKind === 'hitting' ? 'session' : 'lesson'
    return (
      <div className="space-y-3 rounded-xl bg-red-50 p-4">
        <p className="text-sm font-medium text-red-900">{closed === 'started' ? startedLine(coachFirst) : alreadyCancelledLine(noun)}</p>
        <div className="grid gap-2">
          {closed === 'started' && askCoach && <Button variant="outline" disabled={message.pending} onClick={async () => {
            const thread = await message.run({ body: askCoach.target })
            if (thread) router.push(`/messages/${thread.threadId}?draft=${encodeURIComponent(askCoach.draft)}`)
          }}>{askCoach.label}</Button>}
          <Button variant="outline" onClick={() => setClosed(null)}>{MOVE_CANCEL_COPY.back}</Button>
        </div>
      </div>
    )
  }

  if (done) {
    return (
      <div className="space-y-2 rounded-xl bg-gray-100 p-4 text-sm">
        <p className="font-medium">Cancelled. Everyone involved was told.</p>
        <p>{afterCancelSentence(done.money, coachFirst, sessionKind, timeZone)}</p>
        <p className="text-muted-foreground">{done.note ? `${done.reason} · ${done.note}` : done.reason}</p>
      </div>
    )
  }

  if (seriesAsk && cancelAll) {
    return (
      <div className="space-y-3 rounded-xl bg-red-50 p-4">
        <p className="text-sm font-medium text-red-900">{cancelAll.confirm}</p>
        {requestEnds && <p className="text-sm text-red-900">{MOVE_CANCEL_COPY.requestEndsToo}</p>}
        {changed && <WhatChangedBox line={changed} />}
        <ReasonPicker value={reasonKey} onPick={(key) => { setReasonKey(key); setMissing(false) }} note={note} onNote={setNote}
          options={FAMILY_REASONS} labels={MOVE_REASON_LABELS} seenBy={seesThisLine(coachFirst)} missing={missing} />
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="destructive" disabled={sending} onClick={() => submit({ allInSeries: true })}>{cancelAll.label}</Button>
          <Button variant="outline" disabled={sending} onClick={() => setSeriesAsk(false)}>{MOVE_CANCEL_COPY.back}</Button>
        </div>
      </div>
    )
  }

  if (!open) {
    return <Button variant="outline" className="w-full text-red-700" onClick={() => onOpenChange(true)}>Cancel</Button>
  }

  if (startedQuote && !camp) {
    return (
      <div className="space-y-3 rounded-xl bg-red-50 p-4">
        <p className="text-sm font-medium text-red-900">{startedLine(coachFirst)}</p>
        <div className="grid gap-2">
          {askCoach && <Button variant="outline" disabled={message.pending} onClick={async () => {
            const thread = await message.run({ body: askCoach.target })
            if (thread) router.push(`/messages/${thread.threadId}?draft=${encodeURIComponent(askCoach.draft)}`)
          }}>{askCoach.label}</Button>}
          <Button variant="outline" onClick={() => onOpenChange(false)}>{MOVE_CANCEL_COPY.back}</Button>
        </div>
      </div>
    )
  }

  if (!picked) {
    return (
      <div className="space-y-2">
        <p className="text-sm font-semibold">{MOVE_CANCEL_COPY.whoIsntComing}</p>
        <p className="text-sm text-muted-foreground">{whatWhen(sessionTitle, sessionKind, startsAt, endsAt, timeZone)}</p>
        {quote.players.map((p) => (
          <Button key={p.playerId} variant="outline" className="w-full" onClick={() => setPicked([p.playerId])}>{firstName(p.name)}</Button>
        ))}
        {bothChoice && <Button variant="outline" className="w-full" onClick={() => setPicked(quote.players.map((p) => p.playerId))}>{MOVE_CANCEL_COPY.both}</Button>}
        <Button variant="ghost" className="w-full" onClick={() => onOpenChange(false)}>{MOVE_CANCEL_COPY.back}</Button>
      </div>
    )
  }

  const money = moneyOf(picked, quote)
  const both = picked.length > 1
  const names = picked.map((id) => firsts(id, quote))
  const name = names[0] ?? ''
  const selfSpot = !both && isGroupKind(sessionKind) && (quote.players.find((p) => p.playerId === picked[0])?.isSelf ?? false)
  const title = both ? (camp ? cancelKindTitle(sessionKind) : cancelBothTitle(names, sessionTitle))
    : selfSpot ? cancelOwnSpotTitle(sessionTitle)
    : camp ? cancelCampDayFor(name) : isGroupKind(sessionKind) ? cancelSpotTitle(name, sessionTitle) : cancelKindTitle(sessionKind)
  const forDay = camp ? monthDay(startsAt, timeZone) : null
  const differ = both && quote.players.some((p, i, all) => i > 0 && (p.money.freeUntil !== all[0].money.freeUntil || p.money.freeBecause !== all[0].money.freeBecause || p.money.back.totalCents !== all[0].money.back.totalCents))
  return (
    <div className="space-y-3 rounded-xl bg-red-50 p-4">
      <p className="font-semibold text-red-900">{title}</p>
      <p className="text-sm text-red-900">{whatWhen(sessionTitle, sessionKind, startsAt, endsAt, timeZone)}</p>
      {changed && <WhatChangedBox line={changed} />}
      {both && camp && differ && quote.players.map((p) => <p key={p.playerId} className="text-sm text-red-900">{perChildLine(firstName(p.name), p.money, timeZone, 'long', nowDay)}</p>)}
      <div className="text-red-900"><CancelMoneyView money={money} coachFirst={coachFirst} timeZone={timeZone} kind={sessionKind} forDay={forDay} nowDay={nowDay} /></div>
      {requestEnds && <p className="text-sm text-red-900">{MOVE_CANCEL_COPY.requestEndsToo}</p>}
      <ReasonPicker value={reasonKey} onPick={(key) => { setReasonKey(key); setMissing(false) }} note={note} onNote={setNote}
        options={FAMILY_REASONS} labels={MOVE_REASON_LABELS} seenBy={seesThisLine(coachFirst)} missing={missing} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="destructive" disabled={sending} onClick={() => submit({ playerIds: picked })}>{cancelQuestionLabel(money, both, sessionKind)}</Button>
        <Button variant="outline" disabled={sending} onClick={() => (quote.players.length > 1 ? setPicked(null) : onOpenChange(false))}>{MOVE_CANCEL_COPY.back}</Button>
      </div>
      {cancelAll && <Button variant="ghost" className="w-full" onClick={() => setSeriesAsk(true)}>{cancelAll.label}</Button>}
    </div>
  )
}
