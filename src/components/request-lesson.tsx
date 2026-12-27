"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { CalendarClock, Check, CreditCard, UserPlus } from 'lucide-react'
import { BallGlyph, RacketGlyph } from '@/components/session-kind-icon'
import { MoveAnswerBox, MoveRow } from '@/components/chat/move-parts'
import { Avatar } from '@/components/avatar'
import { conflictMessage } from '@/lib/client/conflict'
import { askForLesson, takeBackLesson } from '@/lib/client/waitlist-calls'
import { BOOKING_COPY, JOIN_REQUEST_COPY, KIND_LABELS, LESSON_REQUEST_COPY, firstNameOf, formatMoney, lessonRequestButton, lessonRequestTitle } from '@/lib/format'
import { formatOccurrence } from '@/lib/time'
import type { LessonAvailabilityPlayer, LessonCard } from '@/lib/waitlist-types'

export interface LessonRequestPlayer {
  player: LessonAvailabilityPlayer
  junior: boolean
  levelLine: string | null
  card: LessonCard | null
}

export interface LessonRequestPanelProps {
  coachProviderId: string
  coachFirst: string
  hittingProvider: boolean
  signedIn: boolean
  signInHref: string
  version: string
  timeZone: string
  players: LessonRequestPlayer[]
}

function inviteRange(card: LessonCard, timeZone: string): string | null {
  const span = card.invite ?? card.answeredBooking
  if (!span) return null
  return formatOccurrence(span.startsAt, span.endsAt, span.timezone ?? timeZone)
}

export function stateLines(card: LessonCard, coachFirst: string, timeZone: string): [string, string | null] {
  if (card.endReason === 'blocked') return [LESSON_REQUEST_COPY.closedRequest, LESSON_REQUEST_COPY.nothingCharged]
  switch (card.state) {
    case 'waitlisted':
      return [
        LESSON_REQUEST_COPY.onWaitlist.replace('{pos}', String(card.position ?? 1)).replace('{coach}', coachFirst),
        LESSON_REQUEST_COPY.waitInvite.replace('{coach}', coachFirst),
      ]
    case 'invited':
      return [LESSON_REQUEST_COPY.sentInvite.replace('{coach}', coachFirst).replace('{when}', inviteRange(card, timeZone) ?? ''), null]
    case 'answered':
    case 'accepted':
    case 'booked':
      return [LESSON_REQUEST_COPY.bookedOther.replace('{when}', inviteRange(card, timeZone) ?? ''), null]
    case 'declined':
      return [LESSON_REQUEST_COPY.declined.replace('{coach}', coachFirst), LESSON_REQUEST_COPY.nothingCharged]
    case 'removed':
      return [LESSON_REQUEST_COPY.tookOff.replace('{coach}', coachFirst), LESSON_REQUEST_COPY.nothingCharged]
    case 'withdrawn':
      return [LESSON_REQUEST_COPY.tookBack, null]
    case 'expired':
      return [LESSON_REQUEST_COPY.closedRequest, LESSON_REQUEST_COPY.nothingCharged]
    default:
      return [LESSON_REQUEST_COPY.waitingFor.replace('{coach}', coachFirst), LESSON_REQUEST_COPY.nothingBooked]
  }
}

export function answerTone(card: LessonCard): 'waiting' | 'yes' | 'no' | 'off' {
  if (card.endReason === 'blocked') return 'off'
  switch (card.state) {
    case 'waitlisted':
    case 'open':
      return 'waiting'
    case 'invited':
    case 'answered':
    case 'accepted':
    case 'booked':
      return 'yes'
    case 'declined':
      return 'no'
    default:
      return 'off'
  }
}

export function LessonRequestCard({ entry, coachFirst, hittingProvider, timeZone }: { entry: LessonRequestPlayer; coachFirst: string; hittingProvider: boolean; timeZone: string }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const card = entry.card
  if (!card) return null
  const [first, second] = stateLines(card, coachFirst, timeZone)
  const canTakeBack = card.allowed.includes('take_back')
  const requestId = card.requestId
  const cardVersion = card.version
  async function takeBack() {
    if (!canTakeBack || pending) return
    setPending(true)
    try {
      await takeBackLesson(requestId, cardVersion)
      toast.success(LESSON_REQUEST_COPY.tookBackToast)
      router.refresh()
    } catch (error) {
      const changed = conflictMessage(error)
      toast.error(changed ?? (error instanceof Error ? error.message : LESSON_REQUEST_COPY.nothingBooked))
      router.refresh()
    } finally {
      setPending(false)
    }
  }
  return (
    <section aria-label="Request to join" className="overflow-hidden rounded-[14px] border border-[#8FC7AB] bg-white">
      <div className="flex items-center gap-2.5 bg-[#CDEDDE] px-[14px] py-[9px] text-[14px] font-bold text-[#1D2124]">
        <UserPlus className="h-[18px] w-[18px] shrink-0" aria-hidden />
        <span>{hittingProvider ? LESSON_REQUEST_COPY.bandHitting : LESSON_REQUEST_COPY.bandLesson}</span>
      </div>
      <div className="space-y-2 p-4">
        <div className="flex items-center gap-2 text-[15px] font-bold text-[#1D2124]">
          {hittingProvider ? <BallGlyph className="h-[18px] w-[18px] shrink-0" /> : <RacketGlyph className="h-[18px] w-[18px] shrink-0" />}
          <span>{hittingProvider ? KIND_LABELS.hitting : KIND_LABELS.private}</span>
        </div>
        <MoveRow icon={CalendarClock}>{LESSON_REQUEST_COPY.picksLine.replace('{length}', String(card.lengthMinutes)).replace('{coach}', coachFirst)}</MoveRow>
        {entry.levelLine && <MoveRow icon={UserPlus}>{entry.levelLine}</MoveRow>}
        {card.priceCents !== null && <MoveRow icon={CreditCard}>{formatMoney(card.priceCents)}</MoveRow>}
        <MoveAnswerBox tone={answerTone(card)} title={first} detail={second} />
        {canTakeBack && (
          <div className="border-t pt-3">
            <Button className="w-full rounded-full" variant="outline" disabled={pending} onClick={takeBack}>{JOIN_REQUEST_COPY.takeBack}</Button>
          </div>
        )}
      </div>
    </section>
  )
}

export function RequestLessonPanel({ coachProviderId, coachFirst, hittingProvider, signedIn, signInHref, version, timeZone, players }: LessonRequestPanelProps) {
  const router = useRouter()
  const open = players.filter((p) => !p.card)
  const asked = players.filter((p) => p.card)
  const [playerId, setPlayerId] = useState<string | null>(open[0]?.player.playerId ?? null)
  const current = open.find((p) => p.player.playerId === playerId) ?? open[0] ?? null
  const [pending, setPending] = useState(false)

  async function submit() {
    if (!current || pending) return
    setPending(true)
    try {
      await askForLesson(coachProviderId, current.player.playerId, hittingProvider ? 'hitting' : 'private', version)
      toast.success(LESSON_REQUEST_COPY.sent.replace('{coach}', coachFirst))
      router.refresh()
    } catch (error) {
      const changed = conflictMessage(error)
      toast.error(changed ?? (error instanceof Error ? error.message : LESSON_REQUEST_COPY.cantBook.replace('{coach}', coachFirst)))
      router.refresh()
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="space-y-4">
      <p className="font-medium">{LESSON_REQUEST_COPY.noOpenTimes.replace('{coach}', coachFirst)}</p>
      {asked.map((p) => <LessonRequestCard key={p.player.playerId} entry={p} coachFirst={coachFirst} hittingProvider={hittingProvider} timeZone={timeZone} />)}
      {current && (
        <>
          {players.some((p) => p.junior) && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{LESSON_REQUEST_COPY.whosPlaying}</legend>
              {open.map((p) => {
                const picked = current.player.playerId === p.player.playerId
                const label = p.junior ? firstNameOf(p.player.name) : 'Me'
                return (
                  <label key={p.player.playerId} className={`flex min-h-[46px] cursor-pointer items-center gap-3 rounded-xl border bg-white p-3 text-sm font-medium ${picked ? 'border-[#4F7463]' : 'border-[#6F9986]'}`}>
                    <input type="radio" name="request-player" value={p.player.playerId} checked={picked}
                      onChange={() => setPlayerId(p.player.playerId)} className="sr-only" />
                    <Avatar name={p.player.name} photoUrl={p.player.photoUrl ?? null} size={28} />
                    <span className="min-w-0 flex-1">{label}</span>
                    {picked && <Check className="h-4 w-4 shrink-0" aria-hidden />}
                  </label>
                )
              })}
            </fieldset>
          )}
          <div>
            <p className="font-semibold">{lessonRequestTitle(hittingProvider, current.player.lengthMinutes, current.player.priceCents, coachFirst)}</p>
            <p className="mt-1 text-sm text-muted-foreground">{LESSON_REQUEST_COPY.coachPicks.replace('{coach}', coachFirst)}</p>
          </div>
          {signedIn ? (
            current.player.lengthMinutes !== null && current.player.priceCents !== null ? (
              <Button className="w-full" disabled={pending} onClick={submit}>
                {pending ? 'Sending…' : lessonRequestButton(hittingProvider, current.junior ? firstNameOf(current.player.name) : null)}
              </Button>
            ) : null
          ) : (
            <Link href={signInHref} className="flex h-11 w-full items-center justify-center rounded-xl bg-clay-500 text-sm font-semibold text-white hover:bg-clay-600 sm:w-auto sm:px-6">{BOOKING_COPY.signInButton}</Link>
          )}
        </>
      )}
      {!current && !signedIn && (
        <Link href={signInHref} className="flex h-11 w-full items-center justify-center rounded-xl bg-clay-500 text-sm font-semibold text-white hover:bg-clay-600 sm:w-auto sm:px-6">{BOOKING_COPY.signInButton}</Link>
      )}
    </div>
  )
}
