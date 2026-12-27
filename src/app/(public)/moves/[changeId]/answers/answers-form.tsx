"use client"
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { answerMoveRequest, type MoveCard, type MoveConflictDetails, type MoveDate } from '@/lib/moves-api'
import { MOVE_REQUEST_COPY, answerOutcome, backText, cancelQuestion, declineExplainer, familyPending, firstName, lessonNoun, moveClashLine, termsLine } from '@/lib/move-format'
import { MoveChangeRows, MoveReasonLine } from '@/components/move-change'
import { MoveOkPanel } from '@/components/move-ok'

function clashLine(date: MoveDate, playerId: string): string[] {
  return date.bookings.filter((b) => b.playerId === playerId).flatMap((b) => b.clashes.map((c) => moveClashLine(c.title, c.startsAt, c.endsAt, date.timezone)))
}

export function MoveOutcome({ card, token, returnTo }: { card: MoveCard; token: string | null; returnTo: string }) {
  const outcome = answerOutcome(card, card.players.filter((p) => p.answer === 'no').map((p) => firstName(p.name)))
  return (
    <div className="space-y-4">
      <div className={`space-y-1 rounded-2xl p-5 text-sm font-medium ${outcome.kind === 'moved' ? 'bg-green-50 text-green-900' : 'bg-gray-100 text-gray-800'}`}>
        {outcome.lines.map((line, i) => <p key={i}>{line}</p>)}
      </div>
      {outcome.kind === 'replaced' && card.replacedBy && (
        <Link href={`/moves/${card.replacedBy}/answers${token ? `?t=${encodeURIComponent(token)}` : ''}`} className="block rounded-xl border bg-white p-4 text-center font-medium hover:border-clay-500">Open the new request</Link>
      )}
      <Link href={returnTo} className="block rounded-xl border bg-white p-4 text-center font-medium hover:border-clay-500">{MOVE_REQUEST_COPY.goBack}</Link>
    </div>
  )
}

export function AnswerMoveForm({ initial, token, onDone, preset, returnTo, nowDay }: { initial: MoveCard; token: string | null; onDone: (card: MoveCard) => void; preset?: { playerId: string; choice: 'yes' | 'no' } | null; returnTo: string; nowDay: string | null }) {
  const router = useRouter()
  const [card, setCard] = useState(initial)
  const [answers, setAnswers] = useState<Record<string, 'yes' | 'no'>>(() => (preset ? { [preset.playerId]: preset.choice } : {}))
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const [sending, setSending] = useState(false)
  const sendRef = useRef<HTMLButtonElement>(null)
  const pendingPlayers = card.players.filter((p) => p.answer === 'pending' && p.allowed.includes('answer'))
  const complete = pendingPlayers.length > 0 && pendingPlayers.every((p) => answers[p.playerId])
  useEffect(() => {
    if (complete) sendRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [complete])
  const first = card.dates[0]
  const noun = first ? lessonNoun(first) : 'lesson'
  const many = card.dates.length > 1 ? `${card.dates.length} ${noun}s` : noun

  async function submit() {
    const list = pendingPlayers.map((p) => ({ playerId: p.playerId, choice: answers[p.playerId] }))
    if (list.some((a) => !a.choice)) {
      setNotice(MOVE_REQUEST_COPY.missingAnswers)
      return
    }
    if (card.kind === 'one_on_one' && card.ifDeclined === 'cancel' && list.some((a) => a.choice === 'no') && !confirmingCancel) {
      setConfirmingCancel(true)
      return
    }
    setSending(true)
    try {
      const res = await send(answerMoveRequest, { path: { changeId: card.changeId }, body: { version: card.version, answers: list as { playerId: string; choice: 'yes' | 'no' }[] }, headers: { 'X-Link-Token': token } }, newId())
      toast.success(answerOutcome(res.card, res.card.players.filter((p) => p.answer === 'no').map((p) => firstName(p.name))).lines[0])
      router.push(returnTo)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        const details = (error.details ?? {}) as Partial<MoveConflictDetails>
        const fresh = details.card ?? null
        if (fresh && (fresh.state !== 'open' || !familyPending(fresh))) {
          onDone(fresh)
          return
        }
        if (fresh) setCard(fresh)
        setNotice(MOVE_REQUEST_COPY.changed)
        setConfirmingCancel(false)
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setSending(false)
    }
  }

  if (confirmingCancel) {
    const declining = pendingPlayers.filter((p) => answers[p.playerId] === 'no').map((p) => firstName(p.name))
    const question = cancelQuestion(card, declining.length ? declining : pendingPlayers.map((p) => firstName(p.name)))
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-semibold">{question?.title ?? `Decline and cancel ${many}?`}</h2>
        {question && <p className="text-sm text-muted-foreground">{question.text}</p>}
        <div className="space-y-3">
          {card.dates.map((date, i) => {
            const back = date.bookings[0]?.back
            return back ? <p key={i} className="text-sm text-muted-foreground">{backText(back, 'goes')}</p> : null
          })}
        </div>
        <div className="grid gap-2">
          <Button disabled={sending} onClick={submit}>{question?.confirm ?? `Decline and cancel ${many}`}</Button>
          <Button variant="outline" disabled={sending} onClick={() => setConfirmingCancel(false)}>{MOVE_REQUEST_COPY.goBack}</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="space-y-4">
        {card.dates.map((date, i) => (
          <div key={i} className="space-y-3">
            <MoveChangeRows date={date} />
            {date.bookings[0] && <p className="text-sm">{termsLine(card, date.bookings[0].ifMoves.freeCancelUntil, date.timezone, nowDay, date.bookings[0])}</p>}
          </div>
        ))}
      </div>
      <MoveReasonLine reason={card.reason} note={card.note} />
      <div className="space-y-4">
        {pendingPlayers.map((p) => (
          <div key={p.playerId} className="space-y-2">
            <div role="radiogroup" aria-label={firstName(p.name)} className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium">{firstName(p.name)}</span>
              <div className="grid grid-cols-2 gap-2">
                <Button size="sm" variant={answers[p.playerId] === 'yes' ? 'default' : 'outline'} aria-pressed={answers[p.playerId] === 'yes'} onClick={() => { setAnswers({ ...answers, [p.playerId]: 'yes' }); setNotice(null) }}>Yes</Button>
                <Button size="sm" variant={answers[p.playerId] === 'no' ? 'default' : 'outline'} aria-pressed={answers[p.playerId] === 'no'} onClick={() => { setAnswers({ ...answers, [p.playerId]: 'no' }); setNotice(null) }}>No</Button>
              </div>
            </div>
            {card.dates.flatMap((date) => clashLine(date, p.playerId)).map((line, i) => <p key={i} className="text-sm text-muted-foreground">{line}</p>)}
          </div>
        ))}
      </div>
      {card.dates.length > 1 && <p className="text-sm">{MOVE_REQUEST_COPY.oneAnswerCovers.replace('{count}', String(card.dates.length))}</p>}
      {first && <p className="text-sm text-muted-foreground">{declineExplainer(card, first)}</p>}
      {notice && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{notice}</p>}
      <Button ref={sendRef} className="w-full" disabled={sending} onClick={submit}>{MOVE_REQUEST_COPY.sendAnswers}</Button>
    </div>
  )
}

export function AnswerMoveFlow({ initial, token, returnTo, preset, nowDay }: { initial: MoveCard; token: string | null; returnTo: string; preset: { playerId: string; choice: 'yes' | 'no' } | null; nowDay: string | null }) {
  const [done, setDone] = useState<MoveCard | null>(familyPending(initial) ? null : initial)
  if (done) {
    const told = done.players.some((p) => p.answer === 'told' && p.allowed.includes('ok'))
    if (told) {
      const outcome = answerOutcome(done, done.players.filter((p) => p.answer === 'no').map((p) => firstName(p.name)))
      return (
        <div className="space-y-4">
          <div className="space-y-1 rounded-2xl bg-green-50 p-5 text-sm font-medium text-green-900">
            {outcome.lines.map((line, i) => <p key={i}>{line}</p>)}
          </div>
          <MoveOkPanel card={done} token={token} from={returnTo} onCard={setDone} />
        </div>
      )
    }
    return <MoveOutcome card={done} token={token} returnTo={returnTo} />
  }
  return <AnswerMoveForm initial={initial} token={token} onDone={setDone} preset={preset} returnTo={returnTo} nowDay={nowDay} />
}
