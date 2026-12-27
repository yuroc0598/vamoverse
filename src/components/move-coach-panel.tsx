"use client"
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { answerCoachMoveRequest, coachMoveNowOnRequest, moveCardOf, retractCoachMoveRequest, type MoveCard, type MoveConflictDetails } from '@/lib/moves-api'
import { MOVE_COACH_COPY, coachDeclineCancelLine, coachKeptLine, coachOutcomeLines, deadlineLine, firstName, keepLabel, lessonNoun, moveNowChangedLine, moveNowPlayerLines, moveNowTitle, movedLine, pendingHeading, pendingSingleText, spanText, stayedLine, whatText } from '@/lib/move-format'
import { MoveChangeRows, MoveReasonLine, WhatChangedBox } from '@/components/move-change'
import { WhoAnswered } from '@/components/move-who-answered'

export function MoveNowQuestion({ card, camp, onDone, onBack }: { card: MoveCard; camp: boolean; onDone: (card: MoveCard) => void; onBack: () => void }) {
  const [seen, setSeen] = useState(card.counts.accepted + card.counts.declined)
  const [fresh, setFresh] = useState<MoveCard>(card)
  const [changed, setChanged] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  async function move() {
    setSending(true)
    try {
      const res = await send(coachMoveNowOnRequest, { path: { changeId: fresh.changeId }, body: { version: fresh.version, seenAnswered: seen } }, newId())
      onDone(moveCardOf(res))
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        const next = ((error.details ?? {}) as Partial<MoveConflictDetails>).card ?? null
        if (next) {
          setChanged(moveNowChangedLine(card, next))
          setSeen(next.counts.accepted + next.counts.declined)
          setFresh(next)
        } else {
          setChanged('Nothing moved yet.')
        }
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="space-y-3 rounded-xl border p-4">
      <h3 className="font-semibold">{moveNowTitle(fresh, camp)}</h3>
      {fresh.dates.map((d, i) => <MoveChangeRows key={i} date={{ changes: d.changes, old: d.old, new: d.new, timezone: d.timezone }} />)}
      {moveNowPlayerLines(fresh).map((line, i) => <p key={i} className="text-sm text-muted-foreground">{line}</p>)}
      <MoveReasonLine reason={fresh.reason} note={fresh.note} />
      {changed && <WhatChangedBox line={changed} />}
      <div className="grid gap-2 sm:grid-cols-2">
        <Button disabled={sending} onClick={move}>{MOVE_COACH_COPY.moveNow}</Button>
        <Button variant="outline" disabled={sending} onClick={onBack}>{MOVE_COACH_COPY.back}</Button>
      </div>
    </div>
  )
}

export function CoachMoveOutcome({ card }: { card: MoveCard }) {
  const lines = coachOutcomeLines(card)
  const moved = card.state === 'applied'
  return (
    <div className="space-y-2">
      <div className={`space-y-1 rounded-2xl p-5 text-sm font-medium ${moved ? 'bg-green-50 text-green-900' : 'bg-gray-100 text-gray-800'}`}>
        {lines.map((line, i) => <p key={i}>{line}</p>)}
      </div>
      {moved && <MoveReasonLine reason={card.reason} note={card.note} />}
    </div>
  )
}

export function CoachMovePanel({ card, sessionKind, onChanged, onChangeRequest }: {
  card: MoveCard; sessionKind: string; onChanged: () => void; onChangeRequest: () => void
}) {
  const [askingMoveNow, setAskingMoveNow] = useState(false)
  const [askingDeclineCancel, setAskingDeclineCancel] = useState(false)
  const [sending, setSending] = useState(false)
  const camp = sessionKind === 'camp'
  const noun = card.dates[0] ? lessonNoun(card.dates[0]) : 'lesson'
  const first = firstName(card.players[0]?.name ?? card.askedByName)

  async function retract() {
    setSending(true)
    try {
      const res = await send(retractCoachMoveRequest, { path: { changeId: card.changeId }, body: { version: card.version } }, newId())
      toast.success(coachKeptLine(moveCardOf(res)))
      onChanged()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setSending(false)
    }
  }

  async function answer(choice: 'yes' | 'no') {
    setSending(true)
    try {
      const res = await send(answerCoachMoveRequest, { path: { changeId: card.changeId }, body: { version: card.version, choice } }, newId())
      const next = moveCardOf(res)
      if (choice === 'yes') toast.success(movedLine(next))
      else if (next.state === 'ended' || next.endReason === 'declined') toast.success(next.ifDeclined === 'cancel' && next.dates[0]
        ? coachDeclineCancelLine(firstName(next.players[0]?.name ?? next.askedByName), lessonNoun(next.dates[0]))
        : stayedLine(next))
      setAskingDeclineCancel(false)
      onChanged()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        const next = ((error.details ?? {}) as Partial<MoveConflictDetails>).card ?? null
        toast.error(next?.endReason === 'cancelled' ? MOVE_COACH_COPY.staleCancelled : MOVE_COACH_COPY.staleAnswered)
        onChanged()
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setSending(false)
    }
  }

  if (card.state === 'replaced') return null
  if (card.state === 'applied' || card.state === 'ended') return <CoachMoveOutcome card={card} />
  if (card.askedBy === 'player' && card.allowed.includes('answer')) {
    const cancel = card.ifDeclined === 'cancel'
    if (askingDeclineCancel && card.dates[0]) {
      const date = card.dates[0]
      return (
        <div className="space-y-3 rounded-2xl border bg-white p-5">
          <h2 className="text-base font-semibold">Cancel {first}’s {noun}?</h2>
          <p className="text-sm text-muted-foreground">{first} chose to cancel if the new {whatText(date)} doesn’t work. If you decline, the {noun} on {spanText(date.old.startsAt, date.old.endsAt, date.timezone)} is cancelled.</p>
          <p className="text-sm text-muted-foreground">{first} isn’t charged. Anything already paid is refunded.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button variant="destructive" disabled={sending} onClick={() => answer('no')}>Decline and cancel {noun}</Button>
            <Button variant="outline" disabled={sending} onClick={() => setAskingDeclineCancel(false)}>{MOVE_COACH_COPY.goBack}</Button>
          </div>
        </div>
      )
    }
    return (
      <div className="space-y-4 rounded-2xl border bg-white p-5">
        <h2 className="text-base font-semibold">{first} wants to move this {noun}</h2>
        {card.dates.map((d, i) => <MoveChangeRows key={i} date={{ changes: d.changes, old: d.old, new: d.new, timezone: d.timezone }} />)}
        <MoveReasonLine reason={card.reason} note={card.note} />
        <p className="text-sm text-muted-foreground">{pendingSingleText(card)}</p>
        <p className="text-sm text-muted-foreground">{deadlineLine(card)}</p>
        <div className="flex flex-wrap gap-2">
          <Button className="min-w-[140px] flex-1" disabled={sending} onClick={() => answer('yes')}>{MOVE_COACH_COPY.acceptChange}</Button>
          <Button variant="outline" className="min-w-[140px] flex-1" disabled={sending} onClick={() => { if (cancel) setAskingDeclineCancel(true)
            else void answer('no') }}>{MOVE_COACH_COPY.decline}</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-4 rounded-2xl border bg-white p-5">
      <h2 className="text-base font-semibold">{pendingHeading(card)}</h2>
      {card.dates.map((d, i) => <MoveChangeRows key={i} date={{ changes: d.changes, old: d.old, new: d.new, timezone: d.timezone }} />)}
      <MoveReasonLine reason={card.reason} note={card.note} />
      {card.kind === 'class' && <p className="text-sm text-muted-foreground">If the {camp ? 'camp day' : 'class'} moves, only players who decline come off, at no charge. If it stays, everyone keeps their spot.</p>}
      {card.kind === 'one_on_one' && <p className="text-sm text-muted-foreground">{pendingSingleText(card)}</p>}
      <p className="text-sm text-muted-foreground">{deadlineLine(card)}</p>
      {card.kind === 'class' && <WhoAnswered card={card} />}
      {askingMoveNow
        ? <MoveNowQuestion card={card} camp={camp} onDone={() => onChanged()} onBack={() => setAskingMoveNow(false)} />
        : <>
          {card.kind === 'class' && card.allowed.includes('move_now') && (
            <Button className="w-full" disabled={sending} onClick={() => setAskingMoveNow(true)}>{MOVE_COACH_COPY.moveNow}</Button>
          )}
          <div className="flex flex-wrap gap-2">
            {card.allowed.includes('change') && <Button variant="outline" className="min-w-[140px] flex-1" disabled={sending} onClick={onChangeRequest}>{MOVE_COACH_COPY.changeRequest}</Button>}
            {card.allowed.includes('retract') && <Button variant="outline" className="min-w-[140px] flex-1" disabled={sending} onClick={retract}>{keepLabel(card)}</Button>}
          </div>
        </>}
    </div>
  )
}
