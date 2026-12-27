"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { newId } from '@/lib/client/activity'
import { answerMoveRequest, getBookingMoveTargets, retractFamilyMoveRequest, type MoveCard, type MoveDate, type MoveTargetsV4 } from '@/lib/moves-api'
import { MOVE_REQUEST_COPY, answeredLine, answerOutcome, atText, cancelQuestion, chargeOnAccept, coachAcceptedLine, dateRuleLine, deadlineLine, declineDateMoneyLine, declineExplainer, declineQuestionLines, declineTitle, expiredBoxLine, firstName, keepLabel, keptBoxLine, keptOwnLine, lessonNoun, movedLine, movedWithoutLine, moveSpanLine, newOneText, oldOneText, ownDeclineLine, ownRequestKeptLine, ownWaitingHeading, spanText, termsLine } from '@/lib/move-format'
import { MoveChangeRows, MoveReasonLine } from '@/components/move-change'
import { QuestionDialog } from '@/components/cancel-question'
import { MoveOkPanel } from '@/components/move-ok'
import { AskMoveSheet } from './ask-move-sheet'

function wantLine(card: MoveCard): string {
  if (card.kind === 'one_on_one' && card.dates.length > 1) {
    const noun = card.dates[0] ? lessonNoun(card.dates[0]) : 'lesson'
    return `${firstName(card.askedByName)} wants to move these ${card.dates.length} ${noun}s`
  }
  const kind = card.dates[0]?.kind
  const noun = card.kind === 'one_on_one' ? `this ${card.dates[0] ? lessonNoun(card.dates[0]) : 'lesson'}` : kind === 'camp' ? 'this camp day' : kind === 'tournament' ? 'this tournament' : 'this class'
  return `${firstName(card.askedByName)} wants to move ${noun}`
}

export function MoveRequestBox({ card, token, bookingId, coachName = null, sessionKind = 'private', currentPlace = '', timeZone = 'UTC', chargeCents = null, nowDay = null, youPlayerId = null, sessionId = null }: {
  card: MoveCard; token: string | null; bookingId: string; coachName?: string | null; sessionKind?: string; currentPlace?: string; timeZone?: string; chargeCents?: number | null; nowDay?: string | null; youPlayerId?: string | null; sessionId?: string | null
}) {
  const router = useRouter()
  const [asking, setAsking] = useState(false)
  const [sending, setSending] = useState(false)
  const [changing, setChanging] = useState(false)
  const [targets, setTargets] = useState<MoveTargetsV4 | null>(null)
  if (card.askedBy === 'player') return (
    <PlayerAskedBox card={card} token={token} bookingId={bookingId} coachName={coachName} sessionKind={sessionKind} currentPlace={currentPlace} timeZone={timeZone} chargeCents={chargeCents} nowDay={nowDay}
      changing={changing} setChanging={setChanging} targets={targets} setTargets={setTargets} />
  )
  if (card.askedBy !== 'coach') return null
  const told = card.players.filter((p) => p.answer === 'told' && p.allowed.includes('ok'))
  const mineNo = card.players.filter((p) => p.answer === 'no').map((p) => firstName(p.name))
  if (card.state === 'applied' && (told.length || (card.kind === 'class' && mineNo.length))) {
    return (
      <section className="space-y-4 rounded-2xl border bg-white p-5">
        <p className="rounded-xl bg-green-50 p-4 text-sm font-medium text-green-900">{card.kind === 'class' && mineNo.length ? movedWithoutLine(mineNo) : movedLine(card)}</p>
        <MoveOkPanel card={card} token={token} from={`/b/${bookingId}`} onCard={() => router.refresh()} youPlayerId={youPlayerId} />
      </section>
    )
  }
  if (card.state !== 'open') {
    if (card.kind === 'one_on_one' && card.state === 'ended' && card.endReason === 'declined' && card.ifDeclined !== 'cancel') {
      const mine = youPlayerId ? card.players.find((p) => p.playerId === youPlayerId) : card.players.find((p) => p.answer === 'no')
      const date = (sessionId && card.dates.find((d) => d.sessionId === sessionId)) || card.dates[0]
      if (mine?.answer === 'no') {
        return (
          <section className="space-y-2 rounded-2xl border bg-gray-50 p-5 text-sm">
            <p className="font-medium">You declined. It stays at {date ? atText(date.old.startsAt, date.timezone) : 'its current time'}.</p>
          </section>
        )
      }
    }
    return null
  }
  const pending = card.players.filter((p) => p.answer === 'pending' && p.allowed.includes('answer'))
  if (!pending.length) {
    const line = answeredLine(card)
    if (!line) return null
    return (
      <section className="space-y-2 rounded-2xl border bg-gray-50 p-5 text-sm">
        <p className="font-medium">{line}</p>
      </section>
    )
  }
  const single = pending.length === 1 ? pending[0] : null
  const first = card.dates[0]
  const noun = first ? lessonNoun(first) : 'lesson'
  const many = card.dates.length > 1 ? `${card.dates.length} ${noun}s` : noun
  const multi11 = card.kind === 'one_on_one' && card.dates.length > 1
  const needsCancelQuestion = card.kind === 'one_on_one' && card.ifDeclined === 'cancel'
  const declineLabel = card.kind === 'one_on_one' && needsCancelQuestion ? `Decline and cancel ${many}` : single ? `Decline for ${firstName(single.name)}` : MOVE_REQUEST_COPY.decline

  async function answer(choice: 'yes' | 'no') {
    if (!single) return
    setSending(true)
    try {
      const res = await send(answerMoveRequest, { path: { changeId: card.changeId }, body: { version: card.version, answers: [{ playerId: single.playerId, choice }] }, headers: { 'X-Link-Token': token } }, newId())
      toast.success(answerOutcome(res.card, res.card.players.filter((p) => p.answer === 'no').map((p) => firstName(p.name))).lines[0])
      setAsking(false)
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        toast.error(MOVE_REQUEST_COPY.changed)
        router.refresh()
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setSending(false)
    }
  }

  function declineLines(date: MoveDate): string[] {
    if (!single) return []
    return declineQuestionLines(card.kind, date, single.name, single.playerId)
  }

  return (
    <section className="space-y-4 rounded-2xl border bg-white p-5" style={{ backgroundColor: '#F1F6F3', borderColor: '#E0E8E4' }}>
      <h2 className="text-base font-semibold">{wantLine(card)}</h2>
      {multi11 ? (
        <div className="divide-y" style={{ borderColor: '#E0E8E4' }}>
          {card.dates.map((date, i) => {
            const charged = chargeOnAccept(card.askedBy, date.bookings[0], 'long')?.replace(/^If you accept: /, '')
            const rule = charged ? charged.replace(/^[a-z]/, (letter) => letter.toUpperCase()) : dateRuleLine(date.bookings[0]?.ifMoves.freeCancelUntil ?? null, date.timezone, nowDay)
            return (
              <div key={i} className="space-y-1 py-3 first:pt-0 last:pb-0">
                {date.changes.includes('time')
                  ? <p className="text-sm font-semibold">{moveSpanLine(date)}</p>
                  : <MoveChangeRows date={date} />}
                {rule && <p className="text-xs text-muted-foreground">{rule}</p>}
              </div>
            )
          })}
        </div>
      ) : (
        <div className="space-y-4">
          {card.dates.map((date, i) => (
            <div key={i} className="space-y-2">
              <MoveChangeRows date={date} />
            </div>
          ))}
        </div>
      )}
      {multi11 && <p className="text-sm">One answer covers all {card.dates.length} dates.</p>}
      <MoveReasonLine reason={card.reason} note={card.note} />
      {!multi11 && card.dates.map((date, i) => date.bookings[0] && <p key={i} className="text-sm">{termsLine(card, date.bookings[0].ifMoves.freeCancelUntil, date.timezone, nowDay, date.bookings[0])}</p>)}
      {first && <p className="text-sm text-muted-foreground">{declineExplainer(card, first)}</p>}
      <p className="text-sm text-muted-foreground">{deadlineLine(card)}</p>
      {!single && first && (
        <Link href={`/moves/${card.changeId}/answers?from=${encodeURIComponent(`/b/${bookingId}`)}`} className="block rounded-xl bg-green-700 p-4 text-center font-medium text-white hover:bg-green-800">{MOVE_REQUEST_COPY.answerForEach}</Link>
      )}
      {single && first && !asking && (
        <div className="flex flex-wrap gap-2">
          <Button className="min-w-[140px] flex-1" disabled={sending} onClick={() => answer('yes')}>{MOVE_REQUEST_COPY.acceptChange}</Button>
          <Button variant="outline" className="min-w-[140px] flex-1" disabled={sending} onClick={() => { if (card.kind === 'one_on_one' && !needsCancelQuestion) void answer('no')
            else setAsking(true) }}>{MOVE_REQUEST_COPY.decline}</Button>
        </div>
      )}
      {single && first && asking && multi11 && needsCancelQuestion && (
        <QuestionDialog label={`Decline and cancel ${many}?`} onClose={() => setAsking(false)}>
          <div className="-m-4 mb-3 rounded-t-2xl bg-[#E6F5EB] p-4">
            <p className="font-semibold">Decline and cancel {many}?</p>
          </div>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{cancelQuestion(card, [single.name])?.text}</p>
            {card.dates.map((date, i) => {
              const back = date.bookings.find((b) => b.playerId === single.playerId)?.back ?? date.bookings[0]?.back
              return (
                <div key={i} className="space-y-1">
                  <p className="text-sm font-semibold">{spanText(date.old.startsAt, date.old.endsAt, date.timezone)}</p>
                  {back && <p className="text-sm text-muted-foreground">{declineDateMoneyLine(back, firstName(card.askedByName))}</p>}
                </div>
              )
            })}
            <div className="grid gap-2">
              <Button variant="outline" className="w-full border-[#4F7463] bg-white text-alert" disabled={sending} onClick={() => answer('no')}>{declineLabel}</Button>
              <Button variant="outline" className="w-full border-[#4F7463] bg-white text-[#335C4A]" disabled={sending} onClick={() => setAsking(false)}>{MOVE_REQUEST_COPY.goBack}</Button>
            </div>
          </div>
        </QuestionDialog>
      )}
      {single && first && asking && !(multi11 && needsCancelQuestion) && (
        <div className="space-y-3 rounded-xl bg-gray-50 p-4">
          <p className="font-semibold">{card.kind === 'one_on_one' ? `Decline and cancel ${many}?` : declineTitle(first)}</p>
          {card.dates.flatMap(declineLines).map((line, i) => <p key={i} className="text-sm text-muted-foreground">{line}</p>)}
          <div className="grid gap-2 sm:grid-cols-2">
            <Button variant="destructive" disabled={sending} onClick={() => answer('no')}>{declineLabel}</Button>
            <Button variant="outline" disabled={sending} onClick={() => setAsking(false)}>{MOVE_REQUEST_COPY.goBack}</Button>
          </div>
        </div>
      )}
    </section>
  )
}

function PlayerAskedBox({ card, token, bookingId, coachName, sessionKind, currentPlace, timeZone, chargeCents, nowDay, changing, setChanging, targets, setTargets }: {
  card: MoveCard; token: string | null; bookingId: string; coachName: string | null; sessionKind: string; currentPlace: string; timeZone: string; chargeCents: number | null; nowDay: string | null
  changing: boolean; setChanging: (v: boolean) => void; targets: MoveTargetsV4 | null; setTargets: (t: MoveTargetsV4 | null) => void
}) {
  const router = useRouter()
  const [sending, setSending] = useState(false)
  const coachFirst = coachName ? firstName(coachName) : firstName(card.askedByName)
  const first = card.dates[0]
  const noun = first ? lessonNoun(first) : 'lesson'
  const oldAt = first ? oldOneText(first) : ''

  if (card.state === 'applied') {
    const what = card.dates.length > 1 ? 'the new times' : first ? newOneText(first) : ''
    return (
      <section className="space-y-4 rounded-2xl border bg-white p-5">
        <p className="rounded-xl bg-green-50 p-4 text-sm font-medium text-green-900">{coachAcceptedLine(coachFirst, what)}</p>
        <MoveReasonLine reason={card.reason} note={card.note} />
      </section>
    )
  }
  if (card.state === 'ended') {
    if (card.endReason === 'kept') {
      return <p className="rounded-2xl border p-[14px_16px] text-[15px]" style={{ backgroundColor: '#F3F8F5', borderColor: '#C9DBD1', color: '#1D2124' }}>{keptBoxLine(card)}</p>
    }
    if (card.endReason === 'expired') {
      return <p className="rounded-2xl border p-[14px_16px] text-[15px]" style={{ backgroundColor: '#F3F8F5', borderColor: '#C9DBD1', color: '#1D2124' }}>{expiredBoxLine(card)}</p>
    }
    if (card.ifDeclined !== 'cancel') {
      return <p className="rounded-2xl border p-[14px_16px] text-[15px]" style={{ backgroundColor: '#F3F8F5', borderColor: '#C9DBD1', color: '#1D2124' }}>{ownRequestKeptLine(coachFirst, oldAt)}</p>
    }
    const lines = answerOutcome(card).lines
    return (
      <section className="space-y-4 rounded-2xl border bg-white p-5">
        <p className="rounded-xl bg-green-50 p-4 text-sm font-medium text-green-900">{lines[0]}</p>
        {lines.slice(1).map((line, i) => <p key={i} className="text-sm text-muted-foreground">{line}</p>)}
      </section>
    )
  }
  if (card.state !== 'open') return null
  if (!first) return null

  async function keep() {
    setSending(true)
    try {
      await send(retractFamilyMoveRequest, { path: { changeId: card.changeId }, body: { version: card.version }, headers: { 'X-Link-Token': token } }, newId())
      toast.success(keptOwnLine(oldAt, coachFirst))
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'conflict') {
        toast.error(MOVE_REQUEST_COPY.changed)
        router.refresh()
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setSending(false)
    }
  }

  async function change() {
    setSending(true)
    try {
      const t = await send(getBookingMoveTargets, { path: { bookingId }, headers: { 'X-Link-Token': token } })
      setTargets(t)
      setChanging(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setSending(false)
    }
  }

  if (changing && targets) {
    const askedFor = !first.changes.includes('time') && first.changes.includes('place') ? first.new.place : spanText(first.new.startsAt, first.new.endsAt, first.timezone)
    return (
      <section className="space-y-4 rounded-2xl border bg-white p-5">
        <AskMoveSheet bookingId={bookingId} token={token} initial={targets} coachFirst={coachFirst} sessionKind={sessionKind}
          currentStartsAt={card.dates[0]?.old.startsAt ?? ''} currentEndsAt={card.dates[0]?.old.endsAt ?? ''} currentPlace={currentPlace} timeZone={timeZone} chargeCents={chargeCents} nowDay={nowDay}
          supersedes={card.changeId} supersedesAskedFor={askedFor}
          onDone={() => { setChanging(false); router.refresh() }} onBack={() => setChanging(false)} />
      </section>
    )
  }

  return (
    <section className="space-y-4 rounded-2xl border bg-white p-5">
      <h2 className="text-base font-semibold">{ownWaitingHeading(coachFirst)}</h2>
      <div className="space-y-4">
        {card.dates.map((date, i) => (
          <div key={i} className="space-y-2">
            <MoveChangeRows date={date} />
          </div>
        ))}
      </div>
      <MoveReasonLine reason={card.reason} note={card.note} />
      <p className="text-sm text-muted-foreground">{ownDeclineLine(coachFirst, noun, oldAt, card.ifDeclined)}</p>
      <p className="text-sm text-muted-foreground">{deadlineLine(card)}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="outline" disabled={sending} onClick={() => void change()}>Change request</Button>
        <Button variant="outline" disabled={sending} onClick={() => void keep()}>{keepLabel(card)}</Button>
      </div>
    </section>
  )
}
