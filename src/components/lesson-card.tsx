"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { CalendarClock, CreditCard, UserRoundPlus } from 'lucide-react'
import { send } from '@/lib/client/actions'
import { declineLessonRequest, removeLessonRequest, takeBackLessonRequest, waitlistLessonRequest } from '@/api/sdk.gen'
import { CONFIRM_COPY, JOIN_REQUEST_COPY as J, KIND_LABELS, LESSON_REQUEST_COPY as C, formatMoney, lessonRequestTitle } from '@/lib/format'
import { withFrom } from '@/lib/back'
import { formatOccurrence } from '@/lib/time'
import { Avatar } from '@/components/avatar'
import { RacketGlyph } from '@/components/session-kind-icon'
import { MoveAnswerBox, MoveRow } from '@/components/chat/move-parts'
import { answerTone, stateLines } from '@/components/request-lesson'
import { lessonFirstName, performLessonButton, type LessonButtonKey } from '@/lib/lesson-card'
import type { LessonCard } from '@/lib/waitlist-types'
import { cn } from '@/lib/utils'

const BAND = '#426D57'

function inviteRange(card: LessonCard, timeZone: string): string {
  const span = card.invite ?? card.answeredBooking
  if (!span) return ''
  return formatOccurrence(span.startsAt, span.endsAt, span.timezone ?? timeZone) ?? ''
}

function coachStateLine(card: LessonCard, timeZone: string): string {
  const first = lessonFirstName(card.player.name)
  const when = inviteRange(card, timeZone)
  if (card.endReason === 'blocked') return C.closedRequest
  switch (card.state) {
    case 'open':
      return ''
    case 'waitlisted': {
      const pos = card.position ?? 1
      if (card.player.forChild) {
        const parent = lessonFirstName(card.askedBy.name || '')
        return C.waitlistedCoachKid.replace('{kid}', first).replace('{pos}', String(pos)).replace('{parent}', parent || first)
      }
      return C.waitlistedCoach.replace('{name}', first).replace('{pos}', String(pos))
    }
    case 'invited':
      return C.inviteSentCoach.replace('{who}', first).replace('{when}', when)
    case 'answered':
    case 'accepted':
    case 'booked':
      return C.bookedCoach.replace('{name}', first).replace('{when}', when)
    case 'declined':
      return J.declinedCoach.replace('{name}', first)
    case 'removed':
      return C.removedCoach.replace('{name}', first)
    case 'withdrawn':
      return C.takenBackCoach.replace('{name}', lessonFirstName(card.askedBy.name || card.player.name))
    default:
      return C.closedRequest
  }
}

export function LessonCardView({ card: initial, isCoach, timeZone, bare = false, fromPath = null, onChanged }: {
  card: LessonCard
  isCoach: boolean
  timeZone: string
  bare?: boolean
  fromPath?: string | null
  onChanged?: () => void
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [shown, setShown] = useState(initial)
  const [busy, setBusy] = useState<LessonButtonKey | null>(null)
  const [declining, setDeclining] = useState(false)
  useEffect(() => { setShown(initial) }, [initial])
  useEffect(() => { setDeclining(false) }, [initial])
  const hitting = shown.kind === 'hitting'
  const coachFirst = lessonFirstName(shown.coach.name)
  const live = shown.state === 'open' || shown.state === 'waitlisted'
  const can = (key: string) => live && shown.allowed.includes(key as never)
  const [familyFirst, familySecond] = stateLines(shown, coachFirst, timeZone)
  const coachLine = coachStateLine(shown, timeZone)
  const bookingId = shown.answeredBooking?.bookingId ?? shown.invite?.bookingId ?? null
  const pickHref = `/offerings/new?for=${encodeURIComponent(shown.player.playerId)}&kind=${shown.kind}&request=${encodeURIComponent(shown.requestId)}&from=${encodeURIComponent(pathname)}`
  const buttonsLive = can('pick_time') || can('add_to_waitlist') || can('decline') || can('remove') || can('take_back')
  const playerFirst = lessonFirstName(shown.player.name)

  const post = (key: LessonButtonKey, body: { version: string }) => {
    const path = { requestId: shown.requestId } as never
    if (key === 'add_to_waitlist') return send(waitlistLessonRequest, { path, body })
    if (key === 'decline') return send(declineLessonRequest, { path, body })
    if (key === 'remove') return send(removeLessonRequest, { path, body })
    return send(takeBackLessonRequest, { path, body })
  }

  const run = async (key: LessonButtonKey) => {
    if (busy) return
    setBusy(key)
    try {
      const next = await performLessonButton(key, shown, post)
      if (key === 'take_back') toast.success(C.tookBackToast)
      setShown(next)
      setDeclining(false)
      onChanged?.()
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      onChanged?.()
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="w-[274px] max-w-full rounded-[16px] border-[1.5px] bg-white" style={{ borderColor: BAND }} data-lesson-card={shown.requestId}>
      <div className="flex items-center gap-2 rounded-t-[14px] px-[14px] py-[9px] text-[14px] font-bold text-white" style={{ backgroundColor: BAND }}>
        <UserRoundPlus className="h-[18px] w-[18px] shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">{isCoach ? (hitting ? C.askHitting : C.askPrivate).replace('{who}', lessonFirstName(shown.askedBy.name || shown.player.name)) : (hitting ? C.bandHitting : C.bandLesson)}</span>
      </div>
      {isCoach ? (
      <div className="flex items-start gap-2.5 px-3 pb-1 pt-2.5">
        <span className="mt-[1px] inline-flex shrink-0 align-[-4px]"><Avatar name={shown.player.name} photoUrl={shown.player.photoUrl} size={20} /></span>
        <p className="min-w-0 text-[16px] font-bold leading-snug text-[#1D2124]">
          {shown.player.name}
          {shown.player.level ? <span className="block text-[13px] font-normal leading-snug text-[#61686B]">{shown.player.level}{shown.player.forChild ? ` · for ${shown.player.forChild}` : ''}</span> : null}
        </p>
      </div>
      ) : null}
      <div aria-hidden className="mx-[14px] border-t border-[#E3EBE6]" />
      <div className="space-y-2 px-3 py-2">
        <div className="flex items-center gap-2 text-[15px] font-bold text-[#1D2124]">
          <RacketGlyph className="h-[18px] w-[18px] shrink-0" />
          <span>{hitting ? KIND_LABELS.hitting : KIND_LABELS.private}</span>
        </div>
        <MoveRow icon={CalendarClock}>{shown.state === 'open' && shown.lengthMinutes !== null ? (isCoach ? C.picksLineCoach : C.picksLine).replace('{length}', String(shown.lengthMinutes)).replace('{coach}', coachFirst) : shown.priceCents === null ? `${shown.lengthMinutes} min` : lessonRequestTitle(hitting, shown.lengthMinutes, shown.priceCents)}</MoveRow>
        {shown.priceCents !== null && <MoveRow icon={CreditCard}>{formatMoney(shown.priceCents)}</MoveRow>}
        {isCoach
          ? (coachLine && !bare ? <p className="text-[14px] font-medium leading-snug text-[#1D2124]">{coachLine}</p> : null)
          : (!bare ? <MoveAnswerBox tone={answerTone(shown)} title={familyFirst} detail={familySecond} /> : null)}
        {isCoach && bookingId && (shown.state === 'answered' || shown.state === 'accepted' || shown.state === 'booked') && (
          <Link href={fromPath ? withFrom(`/b/${bookingId}`, fromPath) : `/b/${bookingId}`} data-log="lesson.viewBooking" className="inline-flex min-h-11 items-center text-[13px] font-semibold text-emerald-pearl-emerald-green underline">{C.viewBooking}</Link>
        )}
        {buttonsLive && (
          <div className="border-t border-[#E3EBE6] pt-3">
            {declining ? (
              <div role="alertdialog" aria-label={C.declineQT.replace('{name}', playerFirst)} className="space-y-2">
                <p className="text-[15px] font-bold leading-snug text-[#1D2124]">{C.declineQT.replace('{name}', playerFirst)}</p>
                <p className="text-[14px] leading-snug text-[#1D2124]">{C.declineQBody.replaceAll('{name}', playerFirst)}</p>
                <div className="flex gap-2">
                  <button type="button" disabled={busy !== null} onClick={() => void run('decline')} data-log="lesson.declineConfirm"
                    className={cn('inline-flex h-11 flex-1 items-center justify-center rounded-full bg-[#A7202D] px-2 text-[14px] font-semibold text-white', busy !== null && 'opacity-60')}>{J.decline}</button>
                  <button type="button" disabled={busy !== null} onClick={() => void run('add_to_waitlist')} data-log="lesson.declineWaitlist"
                    className={cn('inline-flex h-11 flex-1 whitespace-nowrap items-center justify-center rounded-full border border-[#CCDCD3] bg-white px-2 text-[14px] font-semibold text-[#1D2124]', busy !== null && 'opacity-60')}>{J.waitlist}</button>
                  <button type="button" disabled={busy !== null} onClick={() => setDeclining(false)} data-log="lesson.declineBack"
                    className={cn('inline-flex h-11 items-center justify-center px-2 text-[14px] font-semibold text-[#1D2124]', busy !== null && 'opacity-60')}>{CONFIRM_COPY.back}</button>
                </div>
              </div>
            ) : (
            <div className="flex gap-2 flex-wrap" data-lesson-actions>
              {isCoach && can('pick_time') && (
                <Link key="pick" href={pickHref} data-log="lesson.pickTime"
                  className="inline-flex h-11 flex-1 whitespace-nowrap items-center justify-center rounded-full bg-[#426D57] px-2 text-[14px] font-semibold text-white">{C.pickTime}</Link>
              )}
              {isCoach && can('add_to_waitlist') && (
                <button key="waitlist" type="button" disabled={busy !== null} onClick={() => void run('add_to_waitlist')} data-log="lesson.waitlist"
                  className={cn('inline-flex h-11 flex-1 whitespace-nowrap items-center justify-center rounded-full border border-[#CCDCD3] bg-white px-2 text-[14px] font-semibold text-[#1D2124]', busy !== null && 'opacity-60')}>{J.waitlist}</button>
              )}
              {!isCoach && can('take_back') && (
                <button key="takeback" type="button" disabled={busy !== null} onClick={() => void run('take_back')} data-log="lesson.takeBack"
                  className={cn('inline-flex h-11 flex-1 items-center justify-center rounded-full border border-[#CCDCD3] bg-white px-2 text-[14px] font-semibold text-[#A7202D]', busy !== null && 'opacity-60')}>{J.takeBack}</button>
              )}
              {isCoach && can('remove') && (
                <button key="remove" type="button" disabled={busy !== null} onClick={() => void run('remove')} data-log="lesson.remove"
                  className={cn('flex h-11 basis-full whitespace-nowrap items-center justify-center rounded-full border border-[#CCDCD3] bg-white px-2 text-[14px] font-semibold text-[#A7202D]', busy !== null && 'opacity-60')}>{C.removeFromWaitlist}</button>
              )}
              {isCoach && can('decline') && (
                <button key="decline" type="button" disabled={busy !== null} onClick={() => (can('add_to_waitlist') ? setDeclining(true) : void run('decline'))} data-log="lesson.decline"
                  className={cn('flex h-11 basis-full items-center justify-center px-2 text-[14px] font-semibold text-[#A7202D]', busy !== null && 'opacity-60')}>{J.decline}</button>
              )}
            </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
