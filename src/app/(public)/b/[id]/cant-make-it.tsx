"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { CalendarX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAction } from '@/lib/client/actions'
import { CANT_MAKE_IT_COPY, MOVE_COPY } from '@/lib/format'
import { MOVE_ASK_COPY, MOVE_CANCEL_COPY, firstName, menuRuleLine } from '@/lib/move-format'
import { getBookingMoveTargets, type CancelQuote, type MoveCard, type MoveTargetsV4 } from '@/lib/moves-api'
import { mayComeOff } from '@/lib/move-cancel'
import type { CancelAll } from '@/api/types.gen'
import { ConfirmCancel } from '@/components/confirm-cancel'
import { CancelWithQuote } from './cancel-with-quote'
import { AskMoveSheet } from './ask-move-sheet'
import { acceptLessonChange, cancelBooking, declineLessonChange, startThread } from '@/api/sdk.gen'

const GROUP_KINDS = ['group', 'semi_private', 'camp', 'tournament']

function withRequestLine(sentence: string | null, requestEnds: boolean): string | null {
  if (!requestEnds) return sentence
  if (!sentence) return MOVE_CANCEL_COPY.requestEndsToo
  return `${sentence} ${MOVE_CANCEL_COPY.requestEndsToo}`
}

export interface CancelProps { cancelRule: string | null; cancelSummary: string | null; cancelLabel: string | null; cancelConfirm: string | null; cancelAll: CancelAll | null }

export function CantMakeIt({ bookingId, token, cancel: terms, canCancel = true, quote = null, sessionTitle = '', sessionKind = '', currentPlace = '', chargeCents = null, startsAt = '', endsAt = '', timeZone = 'America/Los_Angeles', coachName = '', openRequest = null, nowDay = null, asking = false }: {
  bookingId: string; token: string | null; cancel: CancelProps; canCancel?: boolean
  quote?: CancelQuote | null; sessionTitle?: string; sessionKind?: string; currentPlace?: string; chargeCents?: number | null
  startsAt?: string; endsAt?: string; timeZone?: string; coachName?: string; openRequest?: MoveCard | null; nowDay?: string | null; asking?: boolean
}) {
  const requestEnds = openRequest?.state === 'open'
  const familyAsked = openRequest?.state === 'open' && openRequest.askedBy === 'player'
  const router = useRouter()
  const { run: loadTargets } = useAction(getBookingMoveTargets)
  const cancel = useAction(cancelBooking)
  const message = useAction(startThread)
  const [targets, setTargets] = useState<MoveTargetsV4 | null>(null)
  const [failed, setFailed] = useState(false)
  const [step, setStep] = useState<'ask' | null>(null)
  const [, setConfirming] = useState(false)
  const [quoteOpen, setQuoteOpen] = useState(asking)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await loadTargets({ path: { bookingId }, headers: { 'X-Link-Token': token } })
      if (cancelled) return
      if (result) setTargets(result)
      else setFailed(true)
    })()
    return () => { cancelled = true }
  }, [bookingId, token, loadTargets])

  if (step === 'ask' && targets) {
    return (
      <div className="space-y-3">
        <AskMoveSheet bookingId={bookingId} token={token} initial={targets} coachFirst={firstName(coachName)} sessionKind={sessionKind}
          currentStartsAt={startsAt} currentEndsAt={endsAt} currentPlace={currentPlace} timeZone={timeZone} chargeCents={chargeCents} nowDay={nowDay}
          onDone={() => setStep(null)} onBack={() => setStep(null)} />
      </div>
    )
  }

  const groupKind = GROUP_KINDS.includes(sessionKind)
  const v4 = targets !== null && typeof (targets as MoveTargetsV4).version === 'string' && Array.isArray((targets as unknown as { places?: unknown }).places)
  const allowed = targets?.allowed ?? false
  const reason = targets?.reason ?? null
  const startedQuote = Boolean(quote && quote.players.length > 0 && quote.players.every((p) => p.money.started))
  const freeToCancel = quote ? Boolean(quote.players[0]?.money.freeBecause) : allowed
  const showReschedule = !groupKind && !requestEnds && v4 && allowed && freeToCancel && !startedQuote
  const askCoach = !groupKind && !showReschedule && !startedQuote && v4 ? targets?.askCoach ?? null : null
  const menuMoney = quote?.players[0]?.money ?? null
  const sameRules = quote ? quote.players.every((p) => p.money.freeBecause === quote.players[0].money.freeBecause && p.money.freeUntil === quote.players[0].money.freeUntil) : true
  const rule = menuMoney && sameRules ? menuRuleLine(menuMoney, firstName(coachName), timeZone, sessionKind, nowDay) : null
  const showCancelSection = (canCancel || startedQuote) && !quoteOpen
  const free = openRequest ? mayComeOff(openRequest) : []
  const cancelsOnTheMove = Boolean(quote?.players.length && quote.players.every((p) => free.some((one) => one.playerId === p.playerId)))
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-base font-semibold"><CalendarX className="h-5 w-5 shrink-0" aria-hidden />Can’t make it?</p>
      {rule && <p className="text-sm">{rule}</p>}
      {!allowed && reason && !startedQuote && <p className="text-sm">{reason}</p>}
      {!targets && !failed && <p className="text-sm text-muted-foreground">Loading…</p>}
      {showCancelSection && (
        <div className="grid grid-cols-2 gap-2">
          {showReschedule && (
            <button type="button" onClick={() => setStep('ask')} className="h-[46px] rounded-[13px] text-sm font-semibold" style={{ backgroundColor: '#F1F6F3', color: '#335C4A' }}>
              {MOVE_ASK_COPY.reschedule}
            </button>
          )}
          {!showReschedule && askCoach && (
            <button type="button" disabled={message.pending} onClick={async () => {
              const thread = await message.run({ body: askCoach.target })
              if (thread) router.push(`/messages/${thread.threadId}?draft=${encodeURIComponent(askCoach.draft)}`)
            }} className="h-[46px] rounded-[13px] text-sm font-semibold" style={{ backgroundColor: '#F1F6F3', color: '#335C4A' }}>
              {askCoach.label}
            </button>
          )}
          {openRequest && cancelsOnTheMove ? (
            <Link href={`/moves/${openRequest.changeId}/cant-make-it?from=${encodeURIComponent(`/b/${bookingId}`)}`} className={`flex h-[46px] items-center justify-center rounded-[13px] border border-gray-300 bg-white text-sm font-semibold text-red-700 ${(showReschedule || askCoach) ? '' : 'col-start-1'}`}>
              {MOVE_CANCEL_COPY.cancel}
            </Link>
          ) : (
            <button type="button" onClick={() => setQuoteOpen(true)} className={`h-[46px] rounded-[13px] border border-gray-300 bg-white text-sm font-semibold text-red-700 ${(showReschedule || askCoach) ? '' : 'col-start-1'}`}>
              {MOVE_CANCEL_COPY.cancel}
            </button>
          )}
        </div>
      )}
      {(canCancel || startedQuote) && quoteOpen && (
        <div id="cancel" className="space-y-2 border-t pt-3">
          {quote
            ? <CancelWithQuote bookingId={bookingId} token={token} initial={quote} sessionTitle={sessionTitle} sessionKind={sessionKind} startsAt={startsAt} endsAt={endsAt} timeZone={timeZone} coachFirst={firstName(coachName)} cancelAll={terms.cancelAll} requestAskedBy={openRequest?.state === 'open' ? openRequest.askedBy : null} askCoach={targets?.askCoach ?? null} open={true} onOpenChange={setQuoteOpen} nowDay={nowDay} />
            : <><ConfirmCancel onAsking={setConfirming} sentence={withRequestLine(terms.cancelRule ?? terms.cancelConfirm ?? terms.cancelSummary, familyAsked)} pending={cancel.pending} onConfirm={async () => { if (await cancel.run({ path: { bookingId }, body: {}, headers: { 'X-Link-Token': token } })) { toast.success(terms.cancelSummary ?? CANT_MAKE_IT_COPY.cancelled); router.refresh() } }} />
          {terms.cancelAll && <ConfirmCancel onAsking={setConfirming} variant="ghost" label={terms.cancelAll.label} sentence={withRequestLine(terms.cancelAll.confirm, familyAsked)} pending={cancel.pending}
            onConfirm={async () => { if (await cancel.run({ path: { bookingId }, body: { allInSeries: true }, headers: { 'X-Link-Token': token } })) { toast.success(CANT_MAKE_IT_COPY.cancelled); router.refresh() } }} />}</>}
        </div>
      )}
    </div>
  )
}

export function MoveAskCard({ bookingId, token, ask, cancelConfirm }: { bookingId: string; token: string | null; ask: { text: string; okLabel: string; cantLabel: string }; cancelConfirm: string | null }) {
  const router = useRouter()
  const accept = useAction(acceptLessonChange)
  const decline = useAction(declineLessonChange)
  return (
    <section className="space-y-3 rounded-2xl bg-blue-50 p-5 text-blue-900">
      <p className="text-sm font-medium">{ask.text}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button disabled={accept.pending || decline.pending} onClick={async () => {
          const result = await accept.run({ path: { bookingId }, headers: { 'X-Link-Token': token } })
          if (!result) return
          toast.success(MOVE_COPY.okDone)
          router.refresh()
        }}>{ask.okLabel}</Button>
        <ConfirmCancel label={ask.cantLabel} sentence={cancelConfirm} pending={accept.pending || decline.pending} onConfirm={async () => { const result = await decline.run({ path: { bookingId }, headers: { 'X-Link-Token': token } }); if (!result) return; toast.success(result.message); router.refresh() }} />
      </div>
    </section>
  )
}
