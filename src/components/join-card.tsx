"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { CalendarClock, CreditCard, Hourglass, MapPin, User, UserRoundPlus, Users } from 'lucide-react'
import { send } from '@/lib/client/actions'
import { acceptJoinRequest, declineJoinRequest, takeBackRequest, waitlistJoinRequest } from '@/api/sdk.gen'
import { CLASS_WAITLIST_COPY as W, CONFIRM_COPY, JOIN_REQUEST_COPY as C, formatMoney, formatTimeRange, joinAcceptNotice } from '@/lib/format'
import { TYPE_TEXT } from '@/lib/calendar-type-color'
import { formatDateTime } from '@/lib/time'
import { Sheet } from '@/components/sheet'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { joinFirstName, joinPayerName, performJoinAcceptOverLimit, performJoinButton, type JoinButtonKey, type JoinCard } from '@/lib/join-card'
import { withFrom } from '@/lib/back'
import { cn } from '@/lib/utils'

function clockTime(instant: string, timeZone: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(new Date(instant)).map((x) => [x.type, x.value]))
  return `${p.hour}${p.minute === '00' ? '' : `:${p.minute}`} ${String(p.dayPeriod).toUpperCase()}`
}

function dayOnly(instant: string, timeZone: string): string {
  return formatDateTime(instant, timeZone, { weekday: 'short', month: 'short', day: 'numeric', hour: undefined, minute: undefined })
}

function Was({ children }: { children: string }) {
  return (
    <span className="text-[14.5px] font-normal text-[#1D2124] line-through decoration-[#A3262B] decoration-[1.5px]">
      <span className="sr-only">Was </span>{children}
    </span>
  )
}

function Now({ children }: { children: string }) {
  return (
    <span className="inline-block rounded-[8px] bg-[#FFF0CC] px-[9px] py-[2px] text-[14.5px] font-bold text-[#1D2124]">
      <span className="sr-only">New: </span>{children}
    </span>
  )
}
function whenLine(card: JoinCard, timeZone: string): string {
  const day = dayOnly(card.klass.startsAt, timeZone)
  return `${day} · ${formatTimeRange(card.klass.startsAt, card.klass.endsAt, timeZone)}`
}

function spotsLine(card: JoinCard): string {
  return C.spotsLeft.replace('{n}', String(card.klass.spotsLeft)).replace('{total}', String(card.klass.capacity))
}

function stateLine(card: JoinCard, isCoach: boolean): string {
  const first = joinFirstName(card.player.name)
  const price = formatMoney(card.klass.priceCents)
  switch (card.state) {
    case 'accepted':
      return isCoach ? C.acceptedCoach.replace('{name}', first).replace('{price}', price) : C.acceptedFamily.replace('{price}', price)
    case 'waitlisted': {
      const pos = card.position ?? 1
      return isCoach
        ? C.waitlistedCoach.replace('{pos}', String(pos)).replace('{name}', first)
        : C.onWaitlist.replace('{pos}', String(pos))
    }
    case 'declined':
      return isCoach ? C.declinedCoach.replace('{name}', first) : C.declinedFamily.replace('{coach}', joinFirstName(card.coachName))
    case 'withdrawn':
      return isCoach ? C.takenBackCoach.replace('{name}', first) : ''
    case 'superseded':
      if (card.endReason === 'invite_sent') {
        if (!isCoach) return C.inviteInsteadBox.replace('{coach}', joinFirstName(card.coachName))
        const askerName = card.askedBy?.name ?? null
        const asker = askerName ? joinFirstName(askerName) : null
        if (asker !== null && askerName !== card.player.name) return C.inviteSentCoachKid.replace('{asker}', asker).replace('{who}', first)
        return C.inviteSentCoachClass.replace('{who}', asker ?? first)
      }
      return C.replacedNote
    case 'ended':
      return C.closedNote
    default:
      return ''
  }
}

export function JoinCardView({ card: initial, isCoach, timeZone, from = null, onChanged }: {
  card: JoinCard
  isCoach: boolean
  timeZone: string
  from?: string | null
  onChanged?: () => void
}) {
  const router = useRouter()
  const [shown, setShown] = useState(initial)
  const [busy, setBusy] = useState<JoinButtonKey | null>(null)
  const [overLimit, setOverLimit] = useState(false)
  useEffect(() => { setShown(initial) }, [initial])
  const first = joinFirstName(shown.player.name)
  const levelLine = [shown.player.level, shown.player.levelNote].filter(Boolean).join(' · ')
  const open = shown.state === 'open'
  const buttons = shown.allowed.filter((a) => open && ['accept', 'add_to_waitlist', 'decline', 'take_back', 'review'].includes(a))

  const post = (key: JoinButtonKey, body: { version: string; allowOverLimit?: boolean }) => {
    const path = { requestId: shown.requestId } as never
    if (key === 'accept') return send(acceptJoinRequest, { path, body })
    if (key === 'add_to_waitlist') return send(waitlistJoinRequest, { path, body: { version: body.version } })
    if (key === 'decline') return send(declineJoinRequest, { path, body: { version: body.version } })
    return send(takeBackRequest, { path: { bookingId: shown.requestId } as never, body: { version: body.version } })
  }

  const run = async (key: JoinButtonKey) => {
    if (busy) return
    setBusy(key)
    try {
      const result = await performJoinButton(key, shown, post)
      if (result.status === 'overLimit') {
        setOverLimit(true)
        return
      }
      setShown(result.card)
      if (key === 'accept') toast.success(joinAcceptNotice(shown.player.name, joinPayerName(shown.player), result.card.klass.priceCents))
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

  const confirmOverLimit = async () => {
    if (busy) return
    setBusy('accept')
    try {
      const next = await performJoinAcceptOverLimit(shown, post)
      setOverLimit(false)
      setShown(next)
      toast.success(joinAcceptNotice(shown.player.name, joinPayerName(shown.player), next.klass.priceCents))
      onChanged?.()
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(null)
    }
  }

  const count = shown.overLimitWouldMake ?? shown.klass.booked + 1
  const heldNote = shown.klass.offeredHeld > 0
    ? (shown.klass.offeredHeld === 1 ? C.offeredHeldNoteOne : C.offeredHeldNoteMany).replace('{n}', String(shown.klass.offeredHeld))
    : null
  const waitlisted = shown.state === 'waitlisted'
  const changed = shown.hasChanges
  const changeFor = (field: 'price' | 'time' | 'place') => shown.changes.find((c) => c.field === field)
  const priceOld = changeFor('price')?.old
  const timeOld = changeFor('time')?.old
  const placeOld = changeFor('place')?.old
  const sameDay = typeof timeOld === 'string' && dayOnly(timeOld, timeZone) === dayOnly(shown.klass.startsAt, timeZone)
  const waitBox = waitlisted
    ? isCoach
      ? C.waitlistedBox.replace('{name}', first).replace('{pos}', String(shown.position ?? 1))
      : C.waitlistedBoxFamily.replace('{pos}', String(shown.position ?? 1))
    : null
  return (
    <div className="w-[274px] max-w-full rounded-[16px] border-[1.5px] border-[#E3EBE6] bg-white" data-join-card={shown.requestId}>
      <div className="flex items-center gap-2 rounded-t-[14px] bg-[#CDEEDD] px-[14px] py-[9px] text-[14px] font-bold text-[#1D2124]">
        <UserRoundPlus className="h-[18px] w-[18px] shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">{isCoach ? C.asksToJoin.replace('{name}', first) : shown.state === 'withdrawn' ? C.tookBackHead : C.askedToJoin}</span>
      </div>
      <div className="flex items-start gap-2.5 px-3 pb-1 pt-2.5">
        <Users className={cn('mt-[3px] h-[18px] w-[18px] shrink-0', TYPE_TEXT.group)} aria-hidden />
        <p className="min-w-0 text-[17px] font-bold leading-snug text-[#1D2124]">{shown.klass.title}</p>
      </div>
      <div aria-hidden className="mx-[14px] border-t border-[#E3EBE6]" />
      <div className="flex items-center gap-2.5 px-3 py-2">
        <CalendarClock className="h-[18px] w-[18px] shrink-0 text-[#1D2124]" aria-hidden />
        {typeof timeOld === 'string' ? (
          <span className="min-w-0 text-[15px] text-[#1D2124]">
            {sameDay ? `${dayOnly(shown.klass.startsAt, timeZone)} · ` : null}<Was>{sameDay ? clockTime(timeOld, timeZone) : `${dayOnly(timeOld, timeZone)} · ${clockTime(timeOld, timeZone)}`}</Was>
            <br />
            <Now>{sameDay ? formatTimeRange(shown.klass.startsAt, shown.klass.endsAt, timeZone) : whenLine(shown, timeZone)}</Now>
          </span>
        ) : (
          <span className="min-w-0 text-[15px] text-[#1D2124]">{whenLine(shown, timeZone)}</span>
        )}
      </div>
      {levelLine ? (
        <>
          <div aria-hidden className="mx-[14px] border-t border-[#E3EBE6]" />
          <div className="flex items-center gap-2.5 px-3 py-2">
            <User className="h-[18px] w-[18px] shrink-0 text-[#1D2124]" aria-hidden />
            <span className="min-w-0 text-[15px] text-[#1D2124]">{levelLine}</span>
          </div>
        </>
      ) : null}
      {!waitlisted && shown.klass.place && (
        <>
          <div aria-hidden className="mx-[14px] border-t border-[#E3EBE6]" />
          <div className="flex items-center gap-2.5 px-3 py-2">
            <MapPin className="h-[18px] w-[18px] shrink-0 text-[#1D2124]" aria-hidden />
            {typeof placeOld === 'string' ? (
              <span className="min-w-0 text-[15px] text-[#1D2124]">
                <Was>{placeOld}</Was>
                <br />
                <Now>{shown.klass.place}</Now>
              </span>
            ) : (
              <span className="min-w-0 text-[15px] text-[#1D2124]">{shown.klass.place}</span>
            )}
          </div>
        </>
      )}
      {!waitlisted && (
        <>
          <div aria-hidden className="mx-[14px] border-t border-[#E3EBE6]" />
          <div className="flex items-center gap-2.5 px-3 py-2">
            <CreditCard className="h-[18px] w-[18px] shrink-0 text-[#1D2124]" aria-hidden />
            {typeof priceOld === 'number' ? (
              <span className="min-w-0 text-[15px] text-[#1D2124]">
                <Was>{formatMoney(priceOld)}</Was>
                <br />
                <Now>{formatMoney(shown.klass.priceCents)}</Now>
              </span>
            ) : (
              <span className="min-w-0 text-[15px] text-[#1D2124]">{formatMoney(shown.klass.priceCents)}</span>
            )}
          </div>
        </>
      )}
      <div className="space-y-2 px-3 py-2.5">
        {!waitlisted && <p className="text-[15px] font-bold text-[#1D2124]">{spotsLine(shown)}</p>}
        {waitBox && (
          <div className="flex items-start gap-2 rounded-[12px] bg-[#FFF0CC] px-3 py-2.5">
            <Hourglass className="mt-[1px] h-5 w-5 shrink-0 text-[#1D2124]" aria-hidden />
            <p className="min-w-0 text-[15px] font-bold leading-snug text-[#1D2124]">{waitBox}</p>
          </div>
        )}
        {shown.changedNote && <p className="text-[14px] font-semibold leading-snug text-[#1D2124]">{shown.changedNote}</p>}
        {!open && !waitlisted && stateLine(shown, isCoach) !== '' && <p className="text-[14px] font-medium leading-snug text-[#1D2124]">{stateLine(shown, isCoach)}</p>}
        {buttons.length > 0 && (
          <div className="space-y-2 border-t border-[#E3EBE6] pt-3">
            <div className="flex gap-2" data-join-actions>
              {buttons.includes('accept') && shown.acceptAllowed && !changed && (
                <button key="accept" type="button" disabled={busy !== null} onClick={() => void run('accept')} data-log="join.accept"
                  className={cn('inline-flex h-11 flex-1 items-center justify-center rounded-full bg-[#426D57] px-2 text-[14px] font-semibold text-white', busy !== null && 'opacity-60')}>{C.accept}</button>
              )}
              {buttons.includes('add_to_waitlist') && (
                <button key="waitlist" type="button" disabled={busy !== null} onClick={() => void run('add_to_waitlist')} data-log="join.waitlist"
                  className={cn('inline-flex h-11 flex-1 items-center justify-center rounded-full border border-[#CCDCD3] bg-white px-2 text-[14px] font-semibold text-[#1D2124]', busy !== null && 'opacity-60')}>{C.waitlist}</button>
              )}
              {buttons.includes('take_back') && (
                <button key="takeback" type="button" disabled={busy !== null} onClick={() => void run('take_back')} data-log="join.takeBack"
                  className={cn('inline-flex h-11 flex-1 items-center justify-center rounded-full border border-[#CCDCD3] bg-white px-2 text-[14px] font-semibold text-[#A7202D]', busy !== null && 'opacity-60')}>{C.takeBack}</button>
              )}
              {buttons.includes('review') && (
                <Link key="review" href={from ? withFrom(`/s/${shown.klass.sessionId}?sheet=1`, from) : `/s/${shown.klass.sessionId}?sheet=1`} data-log="join.review"
                  className="inline-flex h-11 flex-1 items-center justify-center rounded-full border border-[#CCDCD3] bg-white px-2 text-[14px] font-semibold text-[#1D2124]">{C.review}</Link>
              )}
              {shown.allowed.includes('ask_again') && open && (
                <Link key="askagain" href={from ? withFrom(`/s/${shown.klass.sessionId}?sheet=1`, from) : `/s/${shown.klass.sessionId}?sheet=1`} data-log="join.askAgain"
                  className="inline-flex h-11 flex-1 items-center justify-center rounded-full bg-[#426D57] px-2 text-[14px] font-semibold text-white">{C.askAgainButton}</Link>
              )}
            </div>
            {buttons.includes('decline') && (
              <button key="decline" type="button" disabled={busy !== null} onClick={() => void run('decline')} data-log="join.decline"
                className={cn('flex h-11 w-full items-center justify-center rounded-full border border-[#CCDCD3] bg-white px-2 text-[14px] font-semibold text-[#A7202D]', busy !== null && 'opacity-60')}>{C.decline}</button>
            )}
          </div>
        )}
      </div>
      <Sheet title={W.admitTitle.replace('{name}', first)} open={overLimit} onClose={() => { if (!busy) setOverLimit(false) }}>
        <div className="space-y-3">
          <p className={cn('text-[15px]', EP.text.title)}>
            {W.admitBodyFull.replace('{group}', shown.klass.title).replace('{taken}', String(shown.klass.booked)).replace('{capacity}', String(shown.klass.capacity)).replace('{count}', String(count)).replace('{name}', first).replace('{price}', formatMoney(shown.klass.priceCents))}
            {heldNote ? ` ${heldNote}` : ''}
          </p>
          <div className="flex gap-2">
            <EpButton surface="sheet" variant="secondary" disabled={busy !== null} data-log="join.overLimitBack" onClick={() => setOverLimit(false)} className="flex-1">{CONFIRM_COPY.back}</EpButton>
            <EpButton surface="sheet" variant="primary" disabled={busy !== null} aria-busy={busy === 'accept' || undefined} data-log="join.overLimitConfirm" onClick={() => void confirmOverLimit()} className="flex-1">{C.accept}</EpButton>
          </div>
        </div>
      </Sheet>
    </div>
  )
}
