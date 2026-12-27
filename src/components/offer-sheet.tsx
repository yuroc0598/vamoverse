'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { getBooking, getJoinQuote } from '@/api/sdk.gen'
import { Sheet } from '@/components/sheet'
import { Button } from '@/components/ui/button'
import { FreshWords } from '@/components/fresh-words'
import { StickyActions } from '@/components/sticky-actions'
import { PayWaysPicker } from '@/components/pay-ways-picker'
import { conflictDetails } from '@/lib/client/conflict'
import { send } from '@/lib/client/actions'
import { takeOffer } from '@/lib/client/waitlist-calls'
import { INVITE_COPY, OFFER_COPY, firstNameOf, formatHeldUntil, formatMoney, offerCardLabel } from '@/lib/format'
import type { HowToPay } from '@/api/types.gen'
import { SendMoneyBlock, canSendTo } from '@/components/how-to-pay'
import { payWayLabel } from '@/lib/pay-quote'
import type { PayMethod } from '@/lib/pay-methods'
import type { WaitPlace } from '@/lib/waitlist-types'

export interface OfferTakeSheetProps {
  place: WaitPlace
  kidName: string | null
  timeZone: string
  token?: string | null
  payOptions?: import('@/api/types.gen').PayOption[] | null
  sentence?: string | null
  onClose: () => void
}

export type SendState = 'not_sending' | 'loading' | 'ready' | 'missing'

export function sendStateOf({ creditPays, method, howToPay, load }: { creditPays: boolean; method: PayMethod | null; howToPay: HowToPay | null; load: 'busy' | 'done' | 'failed' }): SendState {
  if (creditPays || (method !== 'venmo' && method !== 'zelle')) return 'not_sending'
  if (canSendTo(howToPay, method)) return 'ready'
  return load === 'busy' ? 'loading' : 'missing'
}

export function OfferTakeSheet({ place, kidName, timeZone, token, payOptions, sentence, onClose }: OfferTakeSheetProps) {
  const router = useRouter()
  const ways = (place.payOptions ?? payOptions ?? []).map((o) => ({ method: o.method, totalCents: o.totalCents, feeCents: o.processingFeeCents, cardTiming: o.cardTiming }))
  const [method, setMethod] = useState<PayMethod | null>(ways.some((o) => o.method === 'card') ? 'card' : ways[0]?.method ?? null)
  const [creditsLeft, setCreditsLeft] = useState(0)
  const [howToPay, setHowToPay] = useState<HowToPay | null>(null)
  const [sentences, setSentences] = useState<Partial<Record<PayMethod, string>> | null>(null)
  const [load, setLoad] = useState<'busy' | 'done' | 'failed'>('busy')
  const [attempt, setAttempt] = useState(0)
  const [useCredit, setUseCredit] = useState(false)
  const [pending, setPending] = useState(false)
  const chosen = ways.find((o) => o.method === method) ?? null
  const creditPays = useCredit && creditsLeft > 0
  const sendState = sendStateOf({ creditPays, method: chosen?.method ?? null, howToPay, load })
  const sending = sendState !== 'not_sending' && (chosen?.method === 'venmo' || chosen?.method === 'zelle') ? chosen.method : null
  const blocked = pending || sendState === 'loading' || sendState === 'missing' || (!creditPays && !chosen)

  useEffect(() => {
    let live = true
    setLoad('busy')
    const hasLeft = (left: number) => {
      setCreditsLeft(left)
      if (left > 0) setUseCredit(true)
    }
    if (typeof place.prepaidLeft === 'number') hasLeft(place.prepaidLeft)
    send(getBooking, { path: { bookingId: place.bookingId }, headers: { 'X-Link-Token': token ?? null } }).then(
      (detail) => {
        if (!live) return
        if (typeof place.prepaidLeft !== 'number') hasLeft(detail.prepaidLessonsLeft ?? 0)
        setHowToPay(detail.howToPay ?? null)
        setLoad('done')
      },
      () => { if (live) setLoad('failed') },
    )
    send(getJoinQuote, { path: { sessionId: place.sessionId }, query: { playerId: place.player.playerId } }).then(
      (quote) => { if (live) setSentences(quote.terms?.sentences ?? null) },
      () => {},
    )
    return () => { live = false }
  }, [place.bookingId, place.prepaidLeft, place.sessionId, place.player.playerId, token, attempt])
  const heldUntil = place.offerExpiresAt ? formatHeldUntil(place.offerExpiresAt, timeZone) : null
  const confirmLabel = creditPays
    ? INVITE_COPY.book
    : chosen?.method === 'card'
      ? offerCardLabel(chosen.totalCents, chosen.cardTiming, place.cancelState)
      : chosen?.method === 'cash'
        ? OFFER_COPY.payAtCourt
        : OFFER_COPY.sentIt

  async function confirm() {
    if (blocked) return
    setPending(true)
    try {
      const answer = await takeOffer(place.bookingId, place.version, creditPays ? null : (chosen?.method ?? null), token,
        creditPays ? { useCredit: true } : sending ? { sent: true } : undefined)
      if (answer.next === 'checkout' && answer.checkoutUrl) {
        window.location.assign(answer.checkoutUrl)
        return
      }
      onClose()
      router.refresh()
    } catch (error) {
      const details = conflictDetails(error)
      if (details?.reason === 'offer_expired') {
        toast.error(OFFER_COPY.expired)
        onClose()
        router.refresh()
      } else {
        toast.error(error instanceof Error ? error.message : OFFER_COPY.raceNothing)
      }
    } finally {
      setPending(false)
    }
  }

  if (!chosen && !creditPays) return null
  return (
    <Sheet title={place.title} open onClose={onClose} coversBar>
      <div className="space-y-1 text-sm">
        <p className="font-semibold">{place.title}</p>
        {heldUntil && <p className="font-medium">{OFFER_COPY.takeBy.replace('{when}', heldUntil)}</p>}
        <p className="text-[28px] font-bold leading-9">{formatMoney(creditPays ? 0 : (chosen?.totalCents ?? place.priceCents))}</p>
      </div>
      <PayWaysPicker
        options={ways}
        prepaid={creditsLeft > 0 ? { label: INVITE_COPY.prepaidLeft.replace('{n}', String(creditsLeft)) } : null}
        playersText={kidName ?? 'Me'}
        sentence={creditPays || !chosen ? null : sentences?.[chosen.method] ?? sentence ?? null}
        value={creditPays ? 'prepaid' : (chosen?.method ?? 'card')}
        onChange={(choice) => { if (choice === 'prepaid') setUseCredit(true); else { setUseCredit(false); setMethod(choice) } }}
      />
      {howToPay && sending && sendState === 'ready' && (
        <SendMoneyBlock howToPay={howToPay} method={sending} amountText={howToPay.amountText} coachFirst={firstNameOf(howToPay.payeeName)} />
      )}
      {sending && sendState === 'missing' && (
        <div className="space-y-2 text-sm" role="alert">
          <p>{OFFER_COPY.noDestination.replace('{way}', payWayLabel(sending))}</p>
          <Button variant="outline" className="w-full" onClick={() => setAttempt((n) => n + 1)}>{OFFER_COPY.loadAgain}</Button>
        </div>
      )}
      <StickyActions>
        <Button className="w-full" disabled={blocked} onClick={confirm}><FreshWords>{pending ? 'Booking…' : confirmLabel}</FreshWords></Button>
      </StickyActions>
    </Sheet>
  )
}
