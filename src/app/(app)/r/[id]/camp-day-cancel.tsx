"use client"
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { cancelRegistrationDays, cancelRegistrations, previewCancelRegistrationDays, previewCancelRegistrations } from '@/api/sdk.gen'
import type { CancelReasonKey, SignupCancelQuote } from '@/api/types.gen'
import type { CancelMoney as MoveMoney, CancelQuote as MoveQuote } from '@/lib/moves-api'
import { cancelQuoteFromGenerated } from '@/lib/moves-api'
import { CancelMoneyView, cancelQuestionLabel } from '@/app/(public)/b/[id]/cancel-with-quote'
import { ReasonPicker, WhatChangedBox } from '@/components/move-change'
import { MOVE_CANCEL_COPY, MOVE_REASON_LABELS, afterCancelSentence, alreadyCancelledLine, cancelCampDayFor, cancelKindTitle, cancelOwnSpotTitle, cancelSpotTitle, cancelWithFeeButton, cancelledNotice, cancelledSpotsLine, dayText, firstName, freeEndedLine, leftToPayLine, methodLabel, monthDay, offBillCents, perChildLine, seesThisLine, startText, startedLine, whatChangedLine, whatWhen } from '@/lib/move-format'
import { wholeDoneNotice, wholeNarrowedNotice, wholeRule, wholeSessionLine, type WholeFeeLine } from '@/lib/whole-cancel-lines'
import { formatMoney } from '@/lib/format'
import { formatSessionRange } from '@/lib/time'
import { detailsDaysText } from '@/lib/payment-details'

const FAMILY_REASONS = ['court_availability', 'weather', 'sick', 'injury', 'work_school', 'other']

export interface CampDay {
  id: string
  startsAt: Date | string
  endsAt: Date | string
  status: string
  canCancel: boolean
}

export function orderedDays(days: CampDay[]): CampDay[] {
  return [...days].sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())
}

export function daysLeftLine(left: number): string {
  if (left === 1) return "The day that's left"
  return `The ${left} days that are left`
}

const instantOf = (value: Date | string): string => (value instanceof Date ? value.toISOString() : value)

export function moneyOf(ids: string[], quote: MoveQuote): MoveMoney {
  if (ids.length > 1) return quote.together ?? quote.players[0].money
  return quote.players.find((p) => p.playerId === ids[0])?.money ?? quote.players[0].money
}

export function bridged(quote: SignupCancelQuote): MoveQuote {
  const made = cancelQuoteFromGenerated({
    version: quote.version,
    players: quote.players.map((p) => ({ playerId: p.playerId, name: p.name, bookingId: p.registrationId, isSelf: p.isSelf, money: p.money, feeLines: p.feeLines })),
    together: quote.together,
  })
  return { ...made, players: made.players.map((p, i) => ({ ...p, days: quote.players[i]?.days ?? null })) }
}

export function narrowedAfterCancel(scoped: MoveQuote, playerIds: string[]): { quote: MoveQuote; picked: string[] | null } | null {
  const left = scoped.players.filter((p) => !playerIds.includes(p.playerId))
  if (!left.length) return null
  return { quote: { ...scoped, players: left, together: null }, picked: left.length > 1 ? null : [left[0].playerId] }
}

export type ConflictOutcome =
  | { kind: 'gone' }
  | { kind: 'started' }
  | { kind: 'changed'; quote: MoveQuote; picked: string[] | null; line: string }

export function conflictOutcome(details: { reason?: string; cancelQuote?: SignupCancelQuote | null }, args: { playerIds: string[]; scoped: MoveQuote; shownTotal: number | null; dayStartsAt: string; timeZone: string }): ConflictOutcome {
  if (details.reason === 'registration_cancelled' || details.reason === 'day_cancelled') return { kind: 'gone' }
  const fresh = details.cancelQuote ? bridged(details.cancelQuote) : null
  if (!fresh) return { kind: 'changed', quote: args.scoped, picked: args.playerIds, line: whatChangedLine(null, null) }
  const shownMoney = moneyOf(args.playerIds, args.scoped)
  const kept = args.playerIds.filter((id) => fresh.players.some((p) => p.playerId === id))
  const picked = kept.length ? kept : null
  const freshMoney = picked ? moneyOf(picked, fresh) : null
  if (shownMoney?.freeBecause && freshMoney && !freshMoney.freeBecause && !freshMoney.started) {
    return { kind: 'changed', quote: fresh, picked, line: freeEndedLine(shownMoney.freeUntil, freshMoney.back.totalCents, freshMoney.paidCents, args.timeZone, freshMoney.lateFeeCents) }
  }
  const started = freshMoney?.started ? { noun: 'event', startsAt: null, timeZone: args.timeZone } : null
  const unpaid = freshMoney?.back.lines.some((line) => line.way === 'off_bill' || line.way === 'not_charged')
  const refund = freshMoney && !unpaid ? freshMoney.back.totalCents : null
  return { kind: 'changed', quote: fresh, picked, line: whatChangedLine(refund, args.shownTotal ?? moneyOf(args.playerIds, args.scoped).back.totalCents, started) }
}

function CampDayCancel({ day, eventTitle, timeZone, coachFirst, token, onClose, kind = 'camp' }: {
  day: CampDay; eventTitle: string; timeZone: string; coachFirst: string; token: string | null; onClose: () => void; kind?: string
}) {
  const router = useRouter()
  const [quote, setQuote] = useState<MoveQuote | null>(null)
  const [full, setFull] = useState<MoveQuote | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<string[] | null>(null)
  const [scoping, setScoping] = useState(false)
  const [reasonKey, setReasonKey] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [missing, setMissing] = useState(false)
  const [changed, setChanged] = useState<string | null>(null)
  const [shownTotal, setShownTotal] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const [closed, setClosed] = useState<'started' | 'gone' | null>(null)
  const [done, setDone] = useState<{ money: MoveMoney; reason: string; note: string } | null>(null)
  useEffect(() => {
    let live = true
    send(previewCancelRegistrationDays, { body: { dayId: day.id }, headers: { 'X-Link-Token': token } })
      .then((preview) => {
        if (!live) return
        const quote = bridged(preview)
        setFull(quote)
        setQuote(quote)
        setPicked(quote.players.length === 1 ? [quote.players[0].playerId] : null)
      })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [day.id, token])
  const pickedKey = picked ? [...picked].sort().join(',') : null
  useEffect(() => {
    if (!pickedKey || !full) return
    const ids = pickedKey.split(',')
    if (ids.length === full.players.length && ids.every((id) => full.players.some((p) => p.playerId === id))) {
      setQuote(full)
      return
    }
    let live = true
    setScoping(true)
    send(previewCancelRegistrationDays, { body: { dayId: day.id, playerIds: ids }, headers: { 'X-Link-Token': token } })
      .then((preview) => { if (live) { setQuote(bridged(preview)); setScoping(false) } })
      .catch(() => { if (live) { setScoping(false); setFailed(true) } })
    return () => { live = false }
  }, [pickedKey, full, day.id, token])

  async function submit(playerIds: string[]) {
    if (!reasonKey || !quote || scoping) {
      setMissing(true)
      return
    }
    setSending(true)
    try {
      setShownTotal(moneyOf(playerIds, quote).back.totalCents)
      await cancelWith(quote, playerIds)
    } finally {
      setSending(false)
    }
  }

  async function cancelWith(scoped: MoveQuote, playerIds: string[]) {
    try {
      await send(cancelRegistrationDays, { body: { dayId: day.id, playerIds, version: scoped.version, reasonKey: reasonKey as CancelReasonKey, note: note || null }, headers: { 'X-Link-Token': token } }, newId())
      const narrowed = narrowedAfterCancel(scoped, playerIds)
      if (narrowed) {
        const firsts = (id: string) => firstName(scoped.players.find((p) => p.playerId === id)?.name ?? '')
        toast.success(cancelledSpotsLine(playerIds.map(firsts), narrowed.quote.players.map((p) => firstName(p.name)), coachFirst, true))
        setQuote(narrowed.quote)
        setPicked(narrowed.picked)
        setReasonKey(null)
        setNote('')
        setMissing(false)
        onClose()
      } else {
        toast.success(cancelledNotice(moneyOf(playerIds, scoped), coachFirst))
        setDone({ money: moneyOf(playerIds, scoped), reason: MOVE_REASON_LABELS[reasonKey as string] ?? (reasonKey as string), note })
      }
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        const details = (error.details ?? {}) as { reason?: string; cancelQuote?: SignupCancelQuote | null }
        const outcome = conflictOutcome(details, { playerIds, scoped, shownTotal, dayStartsAt: instantOf(day.startsAt), timeZone })
        if (outcome.kind === 'gone') {
          setClosed('gone')
          return
        }
        if (outcome.kind === 'started') {
          setClosed('started')
          return
        }
        setQuote(outcome.quote)
        setPicked(outcome.picked)
        setChanged(outcome.line)
      } else if (error instanceof ApiError && error.code === 'unprocessable') {
        setMissing(true)
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    }
  }

  if (closed) {
    return (
      <div className="space-y-3 rounded-xl bg-red-50 p-4">
        <p className="text-sm font-medium text-red-900">{closed === 'started' ? startedLine(coachFirst) : alreadyCancelledLine('camp day')}</p>
        <Button variant="outline" onClick={() => setClosed(null)}>{MOVE_CANCEL_COPY.back}</Button>
      </div>
    )
  }

  if (done) {
    const tournament = kind === 'tournament'
    return (
      <div className={`space-y-2 rounded-xl p-4 text-sm ${tournament ? 'bg-red-50 text-red-900' : 'bg-gray-100'}`}>
        <p className="font-medium">{tournament ? `Cancelled. ${coachFirst} is told.` : 'Cancelled. Everyone involved was told.'}</p>
        <p>{afterCancelSentence(done.money, coachFirst, kind, timeZone)}</p>
        <p className={tournament ? '' : 'text-muted-foreground'}>{done.note ? `${done.reason} · ${done.note}` : done.reason}</p>
      </div>
    )
  }

  if (failed) {
    return (
      <div className="space-y-2 rounded-xl bg-red-50 p-4">
        <p className="text-sm text-red-900">Couldn’t load the cancellation preview.</p>
        <Button variant="outline" onClick={onClose}>{MOVE_CANCEL_COPY.back}</Button>
      </div>
    )
  }

  if (!quote) return <p className="rounded-xl bg-gray-100 p-4 text-sm">Loading cancellation…</p>

  if (!picked) {
    const firsts = (p: MoveQuote['players'][number]) => firstName(p.name)
    return (
      <div className="space-y-2">
        <p className="text-sm font-semibold">{MOVE_CANCEL_COPY.whoIsntComing}</p>
        <p className="text-sm text-muted-foreground">{whatWhen(eventTitle, 'camp', instantOf(day.startsAt), instantOf(day.endsAt), timeZone)}</p>
        {quote.players.map((p) => (
          <Button key={p.playerId} variant="outline" className="w-full" onClick={() => setPicked([p.playerId])}>{firsts(p)}</Button>
        ))}
        {quote.players.length === 2 && <Button variant="outline" className="w-full" onClick={() => setPicked(quote.players.map((p) => p.playerId))}>{MOVE_CANCEL_COPY.both}</Button>}
        <Button variant="ghost" className="w-full" onClick={onClose}>{MOVE_CANCEL_COPY.back}</Button>
      </div>
    )
  }

  const money = moneyOf(picked, quote)
  const both = picked.length > 1
  const names = picked.map((id) => firstName(quote.players.find((p) => p.playerId === id)?.name ?? ''))
  const self = picked.length === 1 && quote.players.find((p) => p.playerId === picked[0])?.isSelf === true
  const title = kind === 'tournament'
    ? (self ? cancelOwnSpotTitle(eventTitle) : cancelSpotTitle(names[0] ?? '', eventTitle))
    : (both ? cancelKindTitle('camp') : cancelCampDayFor(names[0] ?? ''))
  const forDay = monthDay(instantOf(day.startsAt), timeZone)
  const differ = both && quote.players.some((p, i, all) => i > 0 && (p.money.freeUntil !== all[0].money.freeUntil || p.money.freeBecause !== all[0].money.freeBecause || p.money.back.totalCents !== all[0].money.back.totalCents))
  const timesDiffer = both && quote.players.some((p, i, all) => i > 0 && p.money.freeUntil !== all[0].money.freeUntil)
  return (
    <div className="space-y-3 rounded-xl bg-red-50 p-4">
      <p className="font-semibold text-red-900">{title}</p>
      <p className="text-sm text-red-900">{kind === 'tournament'
        ? `${eventTitle} · ${dayText(instantOf(day.startsAt), timeZone)} · ${startText(instantOf(day.startsAt), timeZone)}`
        : whatWhen(eventTitle, 'camp', instantOf(day.startsAt), instantOf(day.endsAt), timeZone)}</p>
      {changed && <WhatChangedBox line={changed} />}
      {both && differ && quote.players.map((p) => <p key={p.playerId} className="text-sm text-red-900">{perChildLine(firstName(p.name), p.money, timeZone, 'long')}</p>)}
      <div className="text-red-900">{scoping ? <p className="rounded-xl bg-gray-100 p-4 text-sm">Loading cancellation…</p> : <CancelMoneyView money={money} coachFirst={coachFirst} timeZone={timeZone} kind={kind} forDay={forDay} hideRule={timesDiffer} />}</div>
      <ReasonPicker value={reasonKey} onPick={(key) => { setReasonKey(key); setMissing(false) }} note={note} onNote={setNote}
        options={FAMILY_REASONS} labels={MOVE_REASON_LABELS} seenBy={seesThisLine(coachFirst)} missing={missing} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="destructive" disabled={sending || scoping} onClick={() => submit(picked)}>{cancelQuestionLabel(money, both, kind)}</Button>
        <Button variant="outline" disabled={sending} onClick={() => (quote.players.length > 1 ? setPicked(null) : onClose())}>{MOVE_CANCEL_COPY.back}</Button>
      </div>
    </div>
  )
}

const OPEN_SIGNUP = ['held', 'confirmed', 'offered']

export function DayCancelList({ days, eventTitle, timeZone, coachFirst, token, kind = 'camp', status, asking }: {
  days: CampDay[]; eventTitle: string; timeZone: string; coachFirst: string; token: string | null; kind?: string; status: string; asking?: string
}) {
  const [openDay, setOpenDay] = useState<string | null>(() => (OPEN_SIGNUP.includes(status) ? days.find((day) => day.id === asking && day.canCancel && day.status !== 'cancelled')?.id ?? null : null))
  const shown = orderedDays(days)
  const open = shown.find((d) => d.id === openDay) ?? null
  return (
    <div className="space-y-2">
      <ul className="space-y-0.5">
        {shown.map((day) => (
          <li key={day.id} className="flex items-center justify-between gap-3">
            <span className={day.status === 'cancelled' ? 'line-through' : ''}>{formatSessionRange(day.startsAt, day.endsAt, timeZone)}</span>
            {day.status === 'cancelled' ? <span className="text-muted-foreground">cancelled</span>
              : day.canCancel && OPEN_SIGNUP.includes(status) ? <Button size="sm" variant="ghost" onClick={() => setOpenDay(openDay === day.id ? null : day.id)}>{kind === 'tournament' ? 'Cancel spot' : 'Cancel'}</Button> : null}
          </li>
        ))}
      </ul>
      {open && <div id="cancel" className="scroll-mt-20"><CampDayCancel day={open} eventTitle={eventTitle} timeZone={timeZone} coachFirst={coachFirst} token={token} onClose={() => setOpenDay(null)} kind={kind} /></div>}
    </div>
  )
}

type WholeMoney = MoveMoney & { owedCents?: number | null }
type WholePlayer = MoveQuote['players'][number] & { feeLines?: WholeFeeLine[] | null; money: WholeMoney }

type BookedDay = { startsAt: Date | string; status: string }

export function wholeWords(days: BookedDay[], eventTitle: string, timeZone: string, now = new Date().toISOString()) {
  const open = days.filter((d) => d.status === 'scheduled').map((d) => ({ startsAt: new Date(instantOf(d.startsAt)) }))
  const ahead = open.filter((d) => d.startsAt.toISOString() > now)
  const count = ahead.length < open.length ? daysLeftLine(ahead.length) : open.length === 1 ? '1 day' : open.length === 2 ? 'Both days' : `All ${open.length} days`
  const label = detailsDaysText(ahead.length ? ahead : open, timeZone)
  return { what: `${eventTitle} · ${label}`, count, label }
}

export function freeByMove(player: { days?: { id: string; movedByCoach?: boolean | null }[] | null }, dayId: string, days: { id: string; movedByCoach?: boolean | null }[]): boolean {
  return Boolean((player.days?.find((d) => d.id === dayId) ?? days.find((d) => d.id === dayId))?.movedByCoach)
}

export function daysByChild(players: { name: string; days?: { id: string; startsAt: Date | string; status: string }[] | null }[], timeZone: string): string[] | null {
  const sets = players.map((p) => (p.days ?? []).map((d) => d.id).sort().join('|'))
  if (new Set(sets).size < 2) return null
  return players.map((p) => `${firstName(p.name)}: ${wholeWords(p.days ?? [], '', timeZone).label}`)
}

export function WholeMoneyView({ money, coachFirst, timeZone, datesLabel, paidFallback }: {
  money: WholeMoney; coachFirst: string; timeZone: string; datesLabel: string; paidFallback: React.ReactNode
}) {
  const line = money.back.lines[0]
  const singleWay = new Set(money.back.lines.map((l) => l.way)).size === 1 ? line?.way : null
  const reported = singleWay === 'if_arrived' && line?.method ? line : null
  if (money.paidCents > 0 && !reported) return <>{paidFallback}</>
  const owed = money.owedCents ?? (money.back.totalCents + money.lateFeeCents)
  const remaining = money.remainingBillCents ?? 0
  const off = offBillCents(money)
  const rule = wholeRule({ freeBecause: Boolean(money.freeBecause), freeUntil: money.freeUntil, started: money.started, lateFeeCents: money.lateFeeCents, owedCents: owed, coachFirst, timeZone })
  if (money.freeBecause) {
    return (
      <div className="space-y-2">
        <p className="text-sm">{rule}</p>
        {reported
          ? <p className="text-sm">If {coachFirst} already has the {formatMoney(money.reportedCents ?? owed)}, it comes back.</p>
          : <p className="text-sm">{formatMoney(off)} comes off your bill. {leftToPayLine(remaining)}</p>}
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <p className="text-sm">{rule}</p>
      <dl className="space-y-1 text-sm">
        {reported && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Reported by {methodLabel(line?.method as string)}</dt><dd>{formatMoney(money.reportedCents ?? line?.priceCents ?? 0)} · waiting for {coachFirst}</dd></div>}
        {(!reported || (money.reportedCents ?? 0) > owed) && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">For {datesLabel}</dt><dd>{formatMoney(owed)}</dd></div>}
        {money.lateFeeCents > 0 && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Late fee</dt><dd>{formatMoney(money.lateFeeCents)}</dd></div>}
        {reported && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{coachFirst} sends back, if it arrived</dt><dd>{formatMoney(money.back.totalCents)}</dd></div>}
        {!reported && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Comes off your bill</dt><dd>{formatMoney(off)}</dd></div>}
        {!reported && remaining > 0 && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Remaining camp bill</dt><dd>{formatMoney(remaining)} before card fee</dd></div>}
      </dl>
    </div>
  )
}

export function WholeCancelFlow({ eventId, eventTitle, days, timeZone, coachFirst, token, onClose, onDone }: {
  eventId: string; eventTitle: string; days: { id: string; date: string; startsAt: Date | string; status: string; movedByCoach?: boolean | null; sessionLabel?: string | null }[]; timeZone: string; coachFirst: string; token: string | null; onClose: () => void; onDone?: (notice: string) => void
}) {
  const router = useRouter()
  const [quote, setQuote] = useState<MoveQuote | null>(null)
  const [full, setFull] = useState<MoveQuote | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<string[] | null>(null)
  const [scoping, setScoping] = useState(false)
  const [reasonKey, setReasonKey] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [missing, setMissing] = useState(false)
  const [changed, setChanged] = useState<string | null>(null)
  const [shownTotal, setShownTotal] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const [closed, setClosed] = useState<'started' | 'gone' | null>(null)
  const [done, setDone] = useState<{ money: MoveMoney; reason: string; note: string; notice?: string | null } | null>(null)
  useEffect(() => {
    let live = true
    send(previewCancelRegistrations, { body: { eventId }, headers: { 'X-Link-Token': token } })
      .then((preview) => {
        if (!live) return
        const quote = bridged(preview)
        setFull(quote)
        setQuote(quote)
        setPicked(quote.players.length === 1 ? [quote.players[0].playerId] : null)
      })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [eventId, token])
  const pickedKey = picked ? [...picked].sort().join(',') : null
  useEffect(() => {
    if (!pickedKey || !full) return
    const ids = pickedKey.split(',')
    if (ids.length === full.players.length && ids.every((id) => full.players.some((p) => p.playerId === id))) {
      setQuote(full)
      return
    }
    let live = true
    setScoping(true)
    send(previewCancelRegistrations, { body: { eventId, playerIds: ids }, headers: { 'X-Link-Token': token } })
      .then((preview) => { if (live) { setQuote(bridged(preview)); setScoping(false) } })
      .catch(() => { if (live) { setScoping(false); setFailed(true) } })
    return () => { live = false }
  }, [pickedKey, full, eventId, token])

  async function submit(playerIds: string[]) {
    if (!reasonKey || !quote || scoping) {
      setMissing(true)
      return
    }
    setSending(true)
    try {
      setShownTotal(moneyOf(playerIds, quote).back.totalCents)
      await cancelWith(quote, playerIds)
    } finally {
      setSending(false)
    }
  }

  async function cancelWith(scoped: MoveQuote, playerIds: string[]) {
    let notice: string | null = null
    try {
      const result = await send(cancelRegistrations, { body: { eventId, playerIds, version: scoped.version, reasonKey: reasonKey as CancelReasonKey, note: note || null }, headers: { 'X-Link-Token': token } }, newId()) as { message?: string | null } | null
      notice = result?.message ?? null
      const narrowed = narrowedAfterCancel(scoped, playerIds)
      if (narrowed) {
        const firsts = (id: string) => firstName(scoped.players.find((p) => p.playerId === id)?.name ?? '')
        const gone = moneyOf(playerIds, scoped) as WholeMoney
        toast.success(notice ?? wholeNarrowedNotice({ cancelledFirsts: playerIds.map(firsts), leftFirsts: narrowed.quote.players.map((p) => firstName(p.name)), remainingCents: gone.remainingBillCents ?? 0, coachFirst }))
        setQuote(narrowed.quote)
        setPicked(narrowed.picked)
        setReasonKey(null)
        setNote('')
        setMissing(false)
        onClose()
      } else {
        const gone = moneyOf(playerIds, scoped) as WholeMoney
        const text = notice ?? wholeDoneNotice({ remainingCents: gone.remainingBillCents ?? 0, coachFirst })
        toast.success(text)
        if (onDone) onDone(text)
        else setDone({ money: moneyOf(playerIds, scoped), reason: MOVE_REASON_LABELS[reasonKey as string] ?? (reasonKey as string), note, notice })
      }
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        const details = (error.details ?? {}) as { reason?: string; cancelQuote?: SignupCancelQuote | null }
        const outcome = conflictOutcome(details, { playerIds, scoped, shownTotal, dayStartsAt: instantOf(days[0]?.startsAt ?? ''), timeZone })
        if (outcome.kind === 'gone') {
          setClosed('gone')
          return
        }
        if (outcome.kind === 'started') {
          setClosed('started')
          return
        }
        setQuote(outcome.quote)
        setPicked(outcome.picked)
        setChanged(outcome.line)
      } else if (error instanceof ApiError && error.code === 'unprocessable') {
        setMissing(true)
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    }
  }

  if (closed) {
    return (
      <div className="space-y-3 rounded-xl bg-red-50 p-4">
        <p className="text-sm font-medium text-red-900">{closed === 'started' ? startedLine(coachFirst) : alreadyCancelledLine('sign-up')}</p>
        <Button variant="outline" onClick={() => setClosed(null)}>{MOVE_CANCEL_COPY.back}</Button>
      </div>
    )
  }

  if (done) {
    const spent = done.money as WholeMoney
    const owed = spent.owedCents ?? (spent.back.totalCents + spent.lateFeeCents)
    return (
      <div className="space-y-2 rounded-xl bg-red-50 p-4 text-sm text-red-900">
        {done.notice ? <p className="font-medium">{done.notice}</p> : (<>
        <p className="font-medium">Cancelled. Everyone involved was told.</p>
        {spent.freeBecause
          ? <p>{formatMoney(owed)} came off your bill.</p>
          : spent.lateFeeCents > 0
            ? <p>Late fee {formatMoney(spent.lateFeeCents)}. {formatMoney(spent.back.totalCents)} came off your bill.</p>
            : <p>{afterCancelSentence(done.money, coachFirst, 'camp', timeZone)}</p>}
        </>)}
        <p className="text-muted-foreground">{done.note ? `${done.reason} · ${done.note}` : done.reason}</p>
      </div>
    )
  }

  if (failed) {
    return (
      <div className="space-y-2 rounded-xl bg-red-50 p-4">
        <p className="text-sm text-red-900">Couldn’t load the cancellation preview.</p>
        <Button variant="outline" onClick={onClose}>{MOVE_CANCEL_COPY.back}</Button>
      </div>
    )
  }

  if (!quote) return <p className="rounded-xl bg-gray-100 p-4 text-sm">Loading cancellation…</p>

  const differs = daysByChild(picked ? quote.players.filter((p) => picked.includes(p.playerId)) : quote.players, timeZone)
  const lead = quote.players.find((p) => !picked || picked.includes(p.playerId))
  const words = wholeWords(lead?.days ?? days, eventTitle, timeZone)

  if (!picked) {
    const firsts = (p: MoveQuote['players'][number]) => firstName(p.name)
    return (
      <div className="space-y-2">
        <p className="text-sm font-semibold">{MOVE_CANCEL_COPY.whoIsntComing}</p>
        {differs
          ? [eventTitle, ...differs].map((line) => <p key={line} className="text-sm text-muted-foreground">{line}</p>)
          : <><p className="text-sm text-muted-foreground">{words.what}</p><p className="text-sm text-muted-foreground">{words.count}</p></>}
        {quote.players.map((p) => (
          <Button key={p.playerId} variant="outline" className="w-full" onClick={() => setPicked([p.playerId])}>{firsts(p)}</Button>
        ))}
        {quote.players.length === 2 && <Button variant="outline" className="w-full" onClick={() => setPicked(quote.players.map((p) => p.playerId))}>{MOVE_CANCEL_COPY.both}</Button>}
        <Button variant="ghost" className="w-full" onClick={onClose}>{MOVE_CANCEL_COPY.back}</Button>
      </div>
    )
  }

  const money = moneyOf(picked, quote) as WholeMoney
  const both = picked.length > 1
  const names = picked.map((id) => firstName(quote.players.find((p) => p.playerId === id)?.name ?? ''))
  const family = full?.players.length ?? quote.players.length
  const single = !both && family > 1 && !quote.players.find((p) => p.playerId === picked[0])?.isSelf ? names[0] : null
  const title = both ? `Cancel ${names.join(' and ')}’s sign-up?` : single ? `Cancel ${single}’s sign-up?` : 'Cancel this sign-up?'
  const pickedPlayers = picked.map((id) => quote.players.find((p) => p.playerId === id)).filter(Boolean) as WholePlayer[]
  const dayInfo = new Map([...days, ...pickedPlayers.flatMap((p) => p.days ?? [])].map((d) => [d.id, d]))
  const sessionOf = (dayId: string, fallback: string) => dayInfo.get(dayId)?.sessionLabel ?? fallback
  const movedOf = (p: WholePlayer, dayId: string) => freeByMove(p, dayId, days)
  const anyMoved = pickedPlayers.some((p) => (p.feeLines ?? []).some((f) => movedOf(p, f.dayId)))
  const sessionLines = anyMoved ? pickedPlayers.flatMap((p) => (p.feeLines ?? []).map((f) => {
    const movedFree = movedOf(p, f.dayId) && f.feeCents === 0
    return {
      key: `${p.playerId}:${f.dayId}`,
      text: wholeSessionLine({
        label: both ? `${firstName(p.name)} · ${sessionOf(f.dayId, f.day)}` : sessionOf(f.dayId, f.day),
        moved: movedFree, free: movedFree || Boolean(p.money.freeBecause), freeUntil: f.freeUntil ?? p.money.freeUntil,
        offCents: (f.shareCents ?? 0) - f.feeCents, coachFirst, timeZone,
      }),
    }
  })) : []
  const differ = both && quote.players.some((p, i, all) => i > 0 && (p.money.freeUntil !== all[0].money.freeUntil || p.money.freeBecause !== all[0].money.freeBecause || p.money.back.totalCents !== all[0].money.back.totalCents))
  const paidLegacy = money.paidCents > 0 && !(new Set(money.back.lines.map((l) => l.way)).size === 1 && money.back.lines[0]?.way === 'if_arrived')
  const feeSubs = pickedPlayers.flatMap((p) => (p.feeLines ?? []).filter((f) => f.feeCents > 0).map((f) => ({ label: both ? `${firstName(p.name)} · ${f.day}` : f.day, fee: f.feeCents })))
  const everyDay = [...new Map(pickedPlayers.flatMap((p) => p.days ?? []).map((d) => [d.id, d])).values()].sort((x, y) => (instantOf(x.startsAt) < instantOf(y.startsAt) ? -1 : 1))
  const datesLabel = wholeWords(everyDay.length ? everyDay : days, eventTitle, timeZone).label
  const buttonLabel = money.freeBecause ? 'Cancel sign-up' : paidLegacy ? cancelQuestionLabel(money, both, 'camp') : cancelWithFeeButton(money.lateFeeCents)
  return (
    <div className="space-y-3 rounded-xl bg-red-50 p-4">
      <p className="font-semibold text-red-900">{title}</p>
      <p className="text-sm text-red-900">{differs ? eventTitle : words.what}</p>
      {differs
        ? differs.map((line) => <p key={line} className="text-sm text-red-900">{line}</p>)
        : <p className="text-sm text-red-900">{words.count}</p>}
      {changed && <WhatChangedBox line={changed} />}
      {sessionLines.length > 0
        ? sessionLines.map((s) => <p key={s.key} className="text-sm text-red-900">{s.text}</p>)
        : both && differ && quote.players.map((p) => <p key={p.playerId} className="text-sm text-red-900">{perChildLine(firstName(p.name), p.money, timeZone, 'long')}</p>)}
      <div className="text-red-900">
        {scoping ? <p className="rounded-xl bg-gray-100 p-4 text-sm">Loading cancellation…</p> : <WholeMoneyView money={money} coachFirst={coachFirst} timeZone={timeZone} datesLabel={datesLabel}
          paidFallback={<CancelMoneyView money={money} coachFirst={coachFirst} timeZone={timeZone} kind="camp" forDay={datesLabel} whole />} />}
      </div>
      {feeSubs.length > 0 && !money.freeBecause && (
        <dl className="space-y-1 text-sm text-red-900">
          {feeSubs.map((s, i) => <div key={i} className="flex justify-between gap-3"><dt className="text-red-900/70">{s.label} · late fee</dt><dd>{formatMoney(s.fee)}</dd></div>)}
        </dl>
      )}
      <ReasonPicker value={reasonKey} onPick={(key) => { setReasonKey(key); setMissing(false) }} note={note} onNote={setNote}
        options={FAMILY_REASONS} labels={MOVE_REASON_LABELS} seenBy={seesThisLine(coachFirst)} missing={missing} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="destructive" disabled={sending || scoping} onClick={() => submit(picked)}>{buttonLabel}</Button>
        <Button variant="outline" disabled={sending} onClick={() => (quote.players.length > 1 ? setPicked(null) : onClose())}>{MOVE_CANCEL_COPY.back}</Button>
      </div>
    </div>
  )
}
