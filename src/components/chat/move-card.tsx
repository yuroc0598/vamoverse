"use client"
import { useState, type ComponentType } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Bandage, Briefcase, CalendarClock, CircleCheck, CircleMinus, CircleX, CloudRain, Ellipsis, Hourglass, MapPin, MapPinOff, MapPinX, Tent, Thermometer, Trophy, Users, type LucideIcon } from 'lucide-react'
import { BallGlyph, RacketGlyph } from '@/components/session-kind-icon'
import { sendRequest } from '@/lib/client/actions'
import { TYPE_TEXT } from '@/lib/calendar-type-color'
import {
  declineToastText,
  moveCoachAnswer,
  moveConflictNotice,
  moveFirstName,
  moveInlineDecline,
  movePendingPlayers,
  movePlayerNames,
  moveToldPlayers,
  performMoveButton,
  postMoveAnswers,
  type MoveButtonKey,
  type MoveCard,
  type MovePaths,
  type MoveSessionKind,
} from '@/lib/move-card'
import { moveCardView, moveDateHeadline, moveTermsLine, type MoveButton } from '@/lib/move-card-view'
import { MOVE_REQUEST_COPY, cancelDoneLine, cancelQuestion, declineDateMoneyLine, declineQuestionLines, declineTitle, firstName as moveFormatFirstName, spanText } from '@/lib/move-format'
import { Sheet } from '@/components/sheet'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'

const KIND_ICON: Record<MoveSessionKind, ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>> = { lesson: RacketGlyph, group: Users, hitting: BallGlyph, camp: Tent, tournament: Trophy }
const KIND_TONE: Record<MoveSessionKind, 'lesson' | 'group' | 'hitting' | 'camp' | 'tournament'> = { lesson: 'lesson', group: 'group', hitting: 'hitting', camp: 'camp', tournament: 'tournament' }

const REASON_ICON: Record<string, LucideIcon> = {
  court_availability: MapPinOff,
  court: MapPinOff,
  weather: CloudRain,
  sick: Thermometer,
  injury: Bandage,
  work: Briefcase,
  work_school: Briefcase,
  new_time: CalendarClock,
  new_time_doesnt_work: CalendarClock,
  new_place: MapPinX,
  new_place_doesnt_work: MapPinX,
  other: Ellipsis,
}

const BAND_BG = { waiting: 'bg-[#FFE1A3]', changed: 'bg-[#D6EFDF]', stays: 'bg-[#ECEFF0]', replaced: 'bg-[#ECEFF0]' } as const
const BAND_TEXT = { waiting: 'text-[#5A3A00]', changed: 'text-[#1F4A35]', stays: 'text-[#454C50]', replaced: 'text-[#454C50]' } as const
const BAND_BORDER = { waiting: 'border-[#E8B64C]', changed: 'border-[#9CCFB1]', stays: 'border-[#D5DADB]', replaced: 'border-[#D5DADB]' } as const
const ANSWER_BG = { waiting: 'bg-[#FFF1CF] text-[#5A3A00]', yes: 'bg-[#DCF1E4] text-[#1D4A33]', no: 'bg-[#FBE3E3] text-[#7C1D24]', off: 'bg-[#EEF1F0] text-[#3C4448]' } as const
const ANSWER_ICON = { waiting: Hourglass, yes: CircleCheck, no: CircleX, off: CircleMinus } as const

export function MoveReasonIcon({ reasonKey, className }: { reasonKey: string; className?: string }) {
  const Icon = REASON_ICON[reasonKey] ?? Ellipsis
  return <Icon className={className ?? 'h-[18px] w-[18px] shrink-0'} aria-hidden />
}

export function MoveBand({ tone, icon, text }: { tone: keyof typeof BAND_BG; icon: 'clock' | 'pin'; text: string }) {
  const BandIcon = icon === 'pin' ? MapPin : CalendarClock
  return (
    <div className={cn('flex items-center gap-2.5 rounded-t-[14px] px-[14px] py-[9px] text-[14px] font-bold', BAND_BG[tone], BAND_TEXT[tone])}>
      <BandIcon className="h-[18px] w-[18px] shrink-0" aria-hidden />
      <span>{text}</span>
    </div>
  )
}

export function MoveRow({ icon: Icon, children }: { icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 text-[14.5px] text-[#1D2124]">
      <Icon className="mt-[2px] h-[18px] w-[18px] shrink-0" aria-hidden />
      <span className="min-w-0">{children}</span>
    </div>
  )
}

export function MoveAnswerBox({ tone, title, detail }: { tone: keyof typeof ANSWER_BG; title: string; detail: string | null }) {
  const Icon = ANSWER_ICON[tone]
  return (
    <div className={cn('flex items-start gap-2 rounded-[12px] px-2.5 py-2', ANSWER_BG[tone])}>
      <Icon className="mt-[1px] h-5 w-5 shrink-0" aria-hidden />
      <p className="min-w-0">
        <span className="block text-[15px] font-bold leading-snug">{title}</span>
        {detail && <span className="block text-[13px] leading-snug">{detail}</span>}
      </p>
    </div>
  )
}

export function MoveCardView({ card: initial, isCoach, timeZone, detailPath, sheetPath, declinePath, cantMakeItPath = null, group = false, peerName = null, peerUserId = null, onChanged }: {
  card: MoveCard
  isCoach: boolean
  timeZone: string
  detailPath: string | null
  sheetPath: string | null
  declinePath: string | null
  cantMakeItPath?: string | null
  group?: boolean
  peerName?: string | null
  peerUserId?: string | null
  onChanged?: () => void
}) {
  const router = useRouter()
  const [shown, setShown] = useState(initial)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<MoveButtonKey | null>(null)
  const [declining, setDeclining] = useState(false)
  const viewer = { isCoach }
  const view = moveCardView(shown, { isCoach, timeZone }, undefined, { group, peerName, peerUserId: group ? null : peerUserId })
  const terms = view.showTerms ? moveTermsLine(shown, timeZone) : null
  const paths: MovePaths = { detail: detailPath, sheet: sheetPath, decline: declinePath, cantMakeIt: cantMakeItPath }
  const pending = movePendingPlayers(shown)
  const answerIds = pending.filter((p) => p.allowed.includes('answer')).map((p) => p.playerId)
  const okIds = moveToldPlayers(shown).filter((p) => p.allowed.includes('ok')).map((p) => p.playerId)

  const targetsFor = (key: MoveButtonKey): string[] => {
    if (key === 'ok') return okIds.length ? okIds : pending.map((p) => p.playerId)
    return answerIds.length ? answerIds : pending.map((p) => p.playerId)
  }

  const toastFor = (key: MoveButtonKey, moved: boolean, current: MoveCard | null = null): string | null => {
    const day = shown.dates[0]
    const asker = moveFirstName(shown.askedByName)
    if (key === 'accept') {
      const headline = day ? moveDateHeadline(day, 'new') : null
      return moved && headline ? `Moved to ${headline}. ${asker} is told.` : `${asker} is told. Waiting for others.`
    }
    if (key === 'decline') {
      const headline = day ? moveDateHeadline(day, 'old') : null
      if (current?.endReason === 'cancelled') return cancelDoneLine(shown) ?? declineToastText(shown.kind, asker, headline, moved, true, movePlayerNames(shown, targetsFor('decline')))
      return declineToastText(shown.kind, asker, headline, moved, current !== null && current.state !== 'open', movePlayerNames(shown, targetsFor('decline')))
    }
    if (key === 'ok') {
      const names = movePlayerNames(shown, targetsFor(key))
      return names.length === 1 ? `${names[0]} stays booked.` : `${names.join(' and ')} stay booked.`
    }
    return null
  }

  const run = async (button: MoveButton) => {
    if (busy) return
    if (button.key === 'decline' && !moveInlineDecline(shown) && !moveCoachAnswer(shown, viewer) && !declinePath) {
      setDeclining(true)
      return
    }
    setBusy(button.key)
    try {
      const result = await performMoveButton(shown, button.key, targetsFor(button.key), paths, viewer, {
        post: (path, body) => sendRequest({ method: 'POST', path, body }),
        push: (path) => router.push(path),
        conflict: (reason, current) => {
          setShown(current)
          setNotice(moveConflictNotice(reason, shown.dates.length, current.dates.length))
        },
      })
      if (result.status === 'posted') {
        if (result.card) setShown(result.card)
        const text = toastFor(button.key, result.moved, result.card)
        if (text) toast.success(text)
        onChanged?.()
        router.refresh()
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(null)
    }
  }

  const confirmDecline = async () => {
    if (busy) return
    setBusy('decline')
    try {
      const result = await postMoveAnswers(shown, 'no', targetsFor('decline'), viewer, {
        post: (path, body) => sendRequest({ method: 'POST', path, body }),
        push: (path) => router.push(path),
        conflict: (reason, current) => {
          setShown(current)
          setNotice(moveConflictNotice(reason, shown.dates.length, current.dates.length))
        },
      })
      if (result.status === 'posted') {
        if (result.card) setShown(result.card)
        const text = toastFor('decline', result.moved)
        if (text) toast.success(text)
        setDeclining(false)
        onChanged?.()
        router.refresh()
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(null)
    }
  }

  const inline = (key: MoveButtonKey): boolean => key === 'accept' || key === 'ok' || (key === 'decline' && !declinePath)
  const hrefFor = (button: MoveButton): string | null => {
    if (button.key === 'viewLesson' || button.key === 'viewClass') return detailPath
    if (button.key === 'answerEach' || button.key === 'reviewDates') return sheetPath
    if (button.key === 'decline') return declinePath
    if (button.key === 'cantMakeIt') return cantMakeItPath
    return null
  }
  const visible = view.buttons.filter((b) => inline(b.key) || hrefFor(b))

  const TitleIcon = KIND_ICON[shown.dates[0]?.kind ?? (shown.kind === 'class' ? 'group' : 'lesson')]
  const titleTone = KIND_TONE[shown.dates[0]?.kind ?? (shown.kind === 'class' ? 'group' : 'lesson')]
  const accepted = shown.state === 'applied'
  const replaced = shown.state === 'replaced'
  const declineIds = targetsFor('decline')
  const declinePlayer = shown.players.find((p) => p.playerId === declineIds[0]) ?? null
  const declineDate = shown.dates[0] ?? null
  const declineLines = declinePlayer && declineDate ? declineQuestionLines(shown.kind, declineDate, declinePlayer.name, declinePlayer.playerId) : []
  const declineCancel = declinePlayer ? cancelQuestion(shown, [declinePlayer.name]) : null
  return (
    <div className={cn('w-[272px] max-w-full rounded-[16px] border-[1.5px] bg-white', BAND_BORDER[view.band.tone])}>
      <MoveBand tone={view.band.tone} icon={view.band.icon} text={view.band.text} />
      <div className="space-y-2 px-3 py-2.5">
        <p className="flex items-start gap-2.5 text-[16px] font-bold leading-snug text-[#1D2124]">
          <TitleIcon className={cn('mt-[3px] h-[18px] w-[18px] shrink-0', TYPE_TEXT[titleTone])} aria-hidden />
          <span>{view.title}</span>
        </p>
        {view.dates.map((day, i) => (
          <div key={`${day.title}:${i}`} className="space-y-1">
            <MoveRow icon={CalendarClock}>
              {day.timeChanged ? (
                <span>
                  {day.dayText && <span className="block">{day.dayText}</span>}
                  {day.oldText && <span className="block line-through decoration-[#A7202D] decoration-[1.5px]">{day.oldText}</span>}
                  {day.newText && (day.stayed
                    ? (day.cancelled
                      ? <span className="block">{day.newText}</span>
                      : <span className="block font-bold">{day.newText}</span>)
                    : <span className={cn('mt-0.5 inline-block rounded-[8px] border px-1.5 py-0.5 font-bold', accepted ? 'border-[#A9D6BB] bg-[#E3F4EA]' : 'border-[#EDC873] bg-[#FFF0CC]')}>{day.newText}</span>)}
                </span>
              ) : (
                <span className="block">{day.plainText}</span>
              )}
            </MoveRow>
            {day.newPlace ? (
            <MoveRow icon={MapPin}>
              {day.placeChanged ? (
                <span>
                  <span className="block line-through decoration-[#A7202D] decoration-[1.5px]">{day.oldPlace}</span>
                  <span className={cn('mt-0.5 inline-block rounded-[8px] border px-1.5 py-0.5 font-bold', accepted ? 'border-[#A9D6BB] bg-[#E3F4EA]' : 'border-[#EDC873] bg-[#FFF0CC]')}>{day.newPlace}</span>
                </span>
              ) : <span className="block">{day.newPlace}</span>}
            </MoveRow>
            ) : null}
          </div>
        ))}
        {view.sameChangeLine && <p className="text-[13px] text-[#61686B]">{view.sameChangeLine}</p>}
        {!replaced && shown.reason && (
          <p className="flex items-center gap-2.5 text-[14.5px] text-[#1D2124]">
            <MoveReasonIcon reasonKey={shown.reason.key} />
            <span><strong>{shown.reason.label}</strong>{shown.note ? ` · ${shown.note}` : ''}</span>
          </p>
        )}
        {terms && <p className="text-[13px] text-[#1D2124]">{terms}</p>}
        {view.answers.map((line, i) => <MoveAnswerBox key={i} tone={line.tone} title={line.title} detail={line.detail} />)}
        {view.note && <p className="text-[13px] text-[#1D2124]">{view.note}</p>}
        {notice && <p role="alert" className="rounded-[8px] bg-[#FFF1CF] px-2 py-1 text-[13px] font-medium text-[#5A3A00]">{notice}</p>}
        {visible.length > 0 && (
          <div className="border-t border-[#E3EBE6] pt-3">
            <div className="flex gap-2">
              {visible.map((button) => {
                const href = hrefFor(button)
                const shape = visible.length === 1 ? 'w-full justify-center' : button.primary ? 'justify-center px-5' : 'flex-1 justify-center'
                const cls = cn('inline-flex h-11 items-center rounded-full text-[14px] font-semibold', shape, button.primary ? 'bg-[#426D57] text-white' : 'border border-[#CCDCD3] bg-white text-[#1D2124]')
                return href && !inline(button.key)
                  ? <Link key={button.key} href={href} data-log={`chat.move.${button.key}`} className={cls}>{button.label}</Link>
                  : <button key={button.key} type="button" disabled={busy !== null} onClick={() => void run(button)} data-log={`chat.move.${button.key}`} className={cn(cls, busy !== null && 'opacity-60')}>{button.label}</button>
              })}
            </div>
          </div>
        )}
      </div>
      {declinePlayer && declineDate && (
        <Sheet title={declineCancel ? declineCancel.title : declineTitle(declineDate)} open={declining} onClose={() => { if (!busy) setDeclining(false) }}>
          <div className="space-y-3">
            {declineCancel && <p className={cn('text-[15px]', EP.text.title)}>{declineCancel.text}</p>}
            {declineCancel && shown.dates.length > 1
              ? shown.dates.map((date, i) => {
                const back = date.bookings.find((b) => b.playerId === declinePlayer.playerId)?.back ?? date.bookings[0]?.back
                return (
                  <div key={i} className="space-y-1">
                    <p className={cn('text-[15px] font-semibold', EP.text.title)}>{spanText(date.old.startsAt, date.old.endsAt, date.timezone)}</p>
                    {back && <p className={cn('text-[15px]', EP.text.title)}>{declineDateMoneyLine(back, moveFormatFirstName(shown.askedByName))}</p>}
                  </div>
                )
              })
              : declineLines.map((line) => <p key={line} className={cn('text-[15px]', EP.text.title)}>{line}</p>)}
            <div className="flex gap-2">
              <EpButton surface="sheet" variant="secondary" disabled={busy !== null} data-log="chat.move.declineBack" onClick={() => setDeclining(false)} className="flex-1">{MOVE_REQUEST_COPY.goBack}</EpButton>
              <EpButton surface="sheet" variant="destructive" disabled={busy !== null} aria-busy={busy === 'decline' || undefined} data-log="chat.move.declineConfirm" onClick={() => void confirmDecline()} className="flex-1">{declineCancel ? declineCancel.confirm : `Decline for ${moveFormatFirstName(declinePlayer.name)}`}</EpButton>
            </div>
          </div>
        </Sheet>
      )}
    </div>
  )
}
