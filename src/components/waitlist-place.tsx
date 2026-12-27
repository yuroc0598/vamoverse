"use client"
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { TriangleAlert } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { getJoinRequest } from '@/api/sdk.gen'
import { send } from '@/lib/client/actions'
import { conflictDetails } from '@/lib/client/conflict'
import { declineOffer, leaveWaitlist } from '@/lib/client/waitlist-calls'
import { OFFER_COPY, formatHeldUntil, formatMoney, leftWaitlistDoneLine, leaveWaitlistLine, offerOpenedLine, removedOffWaitlistLine, waitlistPlaceLine } from '@/lib/format'
import { formatOccurrence } from '@/lib/time'
import type { PayOption } from '@/api/types.gen'
import { OfferTakeSheet } from '@/components/offer-sheet'
import type { WaitPlace } from '@/lib/waitlist-types'

export interface WaitPlacePanelProps {
  place: WaitPlace
  coachFirst: string
  kidName: string | null
  timeZone: string
  token?: string | null
  payOptions?: PayOption[]
  sentence?: string | null
}

function placeNewsLines(seen: WaitPlace, fresh: WaitPlace, kidName: string | null, timeZone: string): string[] {
  if (fresh.state !== seen.state) {
    return [fresh.state === 'ended'
      ? OFFER_COPY.raceEnded
      : OFFER_COPY.raceOpened]
  }
  if (fresh.state === 'offered' && fresh.offerExpiresAt !== seen.offerExpiresAt && fresh.offerExpiresAt) {
    return [OFFER_COPY.raceUntil.replace('{when}', formatHeldUntil(fresh.offerExpiresAt, timeZone))]
  }
  if (fresh.position !== seen.position) {
    return [kidName
      ? OFFER_COPY.raceMovedKid.replace('{kid}', kidName).replace('{pos}', String(fresh.position))
      : OFFER_COPY.raceMovedSelf.replace('{pos}', String(fresh.position))]
  }
  return []
}

function endLine(place: WaitPlace, coachFirst: string, kidName: string | null): string | null {
  if (place.state !== 'ended') return null
  switch (place.endReason) {
    case 'expired':
      return OFFER_COPY.expired
    case 'left':
      return leftWaitlistDoneLine(kidName)
    case 'removed':
      return removedOffWaitlistLine(coachFirst, kidName)
    case 'taken_back':
      return OFFER_COPY.tookBack
    case 'declined':
      return OFFER_COPY.declinedBy.replace('{coach}', coachFirst)
    case 'asked_again':
      return OFFER_COPY.askedAgain
    case 'started':
      return OFFER_COPY.closedStarted
    default:
      return OFFER_COPY.requestClosed
  }
}

export function WaitPlaceBox({ place, coachFirst, kidName, timeZone }: Pick<WaitPlacePanelProps, 'place' | 'coachFirst' | 'kidName' | 'timeZone'>) {
  const ended = endLine(place, coachFirst, kidName)
  const [supersededOpen, setSupersededOpen] = useState(true)
  useEffect(() => {
    if (place.endReason !== 'asked_again' || !place.supersededBy) return
    let live = true
    send(getJoinRequest, { path: { bookingId: place.supersededBy } }).then(
      (card) => { if (live && card.state !== 'open') setSupersededOpen(false) },
      () => { if (live) setSupersededOpen(false) },
    )
    return () => { live = false }
  }, [place.endReason, place.supersededBy])
  if (ended) {
    return (
      <div className={place.endReason === 'declined' ? 'rounded-2xl bg-red-50 p-5 text-sm' : 'rounded-2xl bg-gray-100 p-5 text-sm'}>
        <p className="font-medium">{ended}</p>
        {place.endReason === 'asked_again' && place.supersededBy && supersededOpen && (
          <Link href={`/b/${place.supersededBy}`} className="mt-2 block text-sm font-medium underline">{OFFER_COPY.viewRequest}</Link>
        )}
      </div>
    )
  }
  const offered = place.state === 'offered'
  const heldUntil = place.offerExpiresAt ? formatHeldUntil(place.offerExpiresAt, timeZone) : null
  const who = kidName ?? 'you'
  return (
    <div className={cn(EP.notice, 'flex items-start gap-2')}>
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      {offered && heldUntil ? (
        <p className="font-medium">{offerOpenedLine(who, heldUntil)}</p>
      ) : (
        <p className="font-medium">{waitlistPlaceLine(place.position, kidName)}</p>
      )}
    </div>
  )
}

export function WaitPlaceTake({ place, kidName, timeZone, token, payOptions, sentence }: WaitPlacePanelProps) {
  const [sheetOpen, setSheetOpen] = useState(false)
  if (place.state !== 'offered' || !place.allowed.includes('take')) return null
  return (
    <>
      <Button className="w-full" onClick={() => setSheetOpen(true)}>
        {OFFER_COPY.takeSpotPrice.replace('{price}', formatMoney(place.priceCents))}
      </Button>
      {sheetOpen && (
        <OfferTakeSheet place={place} kidName={kidName} timeZone={timeZone} token={token} payOptions={payOptions} sentence={sentence} onClose={() => setSheetOpen(false)} />
      )}
    </>
  )
}

export function WaitPlaceLeave({ place, kidName, timeZone, token }: Pick<WaitPlacePanelProps, 'place' | 'kidName' | 'timeZone' | 'token'>) {
  const router = useRouter()
  const [live, setLive] = useState(place)
  const [confirming, setConfirming] = useState<'give_up' | 'leave' | null>(null)
  const [news, setNews] = useState<string[] | null>(null)
  const [pending, setPending] = useState(false)
  const offered = live.state === 'offered'
  const when = formatOccurrence(live.startsAt, live.endsAt, timeZone) ?? live.startsAt

  async function confirm() {
    if (pending) return
    setPending(true)
    try {
      if (confirming === 'give_up') await declineOffer(live.bookingId, live.version, token)
      else await leaveWaitlist(live.bookingId, live.version, token)
      toast.success(leftWaitlistDoneLine(kidName))
      setConfirming(null)
      router.refresh()
    } catch (error) {
      const details = conflictDetails(error)
      const fresh = details?.place as WaitPlace | undefined
      if (details && fresh && typeof fresh.version === 'string') {
        setNews([...placeNewsLines(live, fresh, kidName, timeZone), OFFER_COPY.raceNothing])
        setLive(fresh)
      } else {
        toast.error(error instanceof Error ? error.message : OFFER_COPY.raceNothing)
        setConfirming(null)
        router.refresh()
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      {offered && live.allowed.includes('give_up') && (
        <Button variant="outline" className="h-12 w-full bg-white text-alert" disabled={pending} onClick={() => { setNews(null); setConfirming('give_up') }}>{OFFER_COPY.noLeaveWaitlist}</Button>
      )}
      {!offered && live.allowed.includes('leave') && (
        <Button variant="outline" className="h-12 w-full bg-white text-alert" disabled={pending} onClick={() => { setNews(null); setConfirming('leave') }}>{OFFER_COPY.leaveButton}</Button>
      )}
      {confirming && (
        <div role="alertdialog" aria-modal="true" aria-label={confirming === 'give_up' ? OFFER_COPY.giveUpTitle : OFFER_COPY.leaveTitle} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 shadow-xl">
            <h2 className="text-base font-semibold">{confirming === 'give_up' ? OFFER_COPY.giveUpTitle : OFFER_COPY.leaveTitle}</h2>
            {news && news.length > 0 && (
              <div className="space-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                {news.map((line) => <p key={line}>{line}</p>)}
              </div>
            )}
            <p className="text-sm font-medium">{live.title} · {when}</p>
            <p className="text-sm">
              {confirming === 'give_up'
                ? OFFER_COPY.giveUpBody.replace('{who}', kidName ? `${kidName} leaves` : OFFER_COPY.giveUpSelf)
                : leaveWaitlistLine(live.position, kidName)}
            </p>
            <div className="flex flex-col gap-2">
              <Button variant="destructive" disabled={pending} onClick={confirm}>{confirming === 'give_up' ? OFFER_COPY.giveUp : OFFER_COPY.leaveButton}</Button>
              <Button variant="outline" disabled={pending} onClick={() => { setConfirming(null); setNews(null) }}>{OFFER_COPY.back}</Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export function WaitPlacePanel(props: WaitPlacePanelProps) {
  return (
    <div className="space-y-3">
      <WaitPlaceBox place={props.place} coachFirst={props.coachFirst} kidName={props.kidName} timeZone={props.timeZone} />
      <div className="space-y-2">
        <WaitPlaceTake {...props} />
        <WaitPlaceLeave place={props.place} kidName={props.kidName} timeZone={props.timeZone} token={props.token} />
      </div>
    </div>
  )
}
