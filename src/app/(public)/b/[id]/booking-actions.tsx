"use client"
import { useRef, useState } from 'react'
import Link from 'next/link'
import { InviteDeclineQuestion } from '@/components/chat/invite-card'
import { inviteWhen } from '@/lib/invite-card-view'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { useAction } from '@/lib/client/actions'
import { goAddLevel, LEVEL_MISSING } from '@/lib/client/level-missing'
import { formatMoney, PAY_METHOD_LABELS, TODO_LIST_COPY } from '@/lib/format'
import { toast } from 'sonner'
import type { Collection } from '@/lib/pay-methods'
import type { BookingStatus } from '@/api/types.gen'
import { FeeNote } from '@/components/fee-note'
import { PayOptionPicker } from '@/components/pay-option-picker'
import { InviteAcceptSheet } from '@/components/invite-sheet'
import { AcceptButton, CalendarButton, DeclineButton, IPaidScrollButton, ThreadButton } from './booking-buttons'
import type { PayMethod } from '@/lib/pay-methods'
import type { CancelAll, CardQuote, InvitePicker, SeriesWaiting } from '@/api/types.gen'
import type { InviteSheetInvite } from '@/components/invite-sheet'
import type { CancelQuote, MoveCard } from '@/lib/moves-api'
import { CANT_MAKE_IT_COPY } from '@/lib/format'
import { CantMakeIt } from './cant-make-it'
import { ConfirmCancel } from '@/components/confirm-cancel'
import { acceptInvite, cancelBooking, changePayMethod, declineInvite, openBookingCheckout, payBookingBalance, usePrepaidLesson } from '@/api/sdk.gen'

export function BookingActions({ bookingId, token, status, card, cancelSummary, cancelRule = null, canCancel, access = 'owner', payByCard = null, plannedChargeCents = null, confirmAll = null, invite = null, inviteCard = null, seriesWaiting = null, cancelLabel = null, cancelAll = null, cancelConfirm = null, calendarUrl = null, afterPay = null, held = false, sessionTitle = '', sessionKind = '', sessionPlace = '', sessionStartsAt = '', sessionEndsAt = '', sessionTimezone = 'America/Los_Angeles', coachName = '', cancelQuote = null, openRequest = null, nowDay = null, past = false, providerId = '', sessionId = '', groupChat = false, balanceCents = 0, priceCents = 0, paid = false, reported = false, moveWaiting = false, hasWaitPlace = false, hasPayTarget = true, showViewClass = false, hasJoinPanel = false, failed = false, chargeLater = false, asking = false }: {
  bookingId: string; token: string | null; status: BookingStatus; card: Collection; cancelSummary: string | null; cancelRule?: string | null; canCancel: boolean; access?: string
  payByCard?: CardQuote | null; plannedChargeCents?: number | null; confirmAll?: { count: number; allLabel: string; oneLabel: string } | null; invite?: InvitePicker | null; inviteCard?: InviteSheetInvite | null; seriesWaiting?: SeriesWaiting | null; cancelLabel?: string | null; cancelAll?: CancelAll | null; cancelConfirm?: string | null; calendarUrl?: string | null; afterPay?: React.ReactNode; held?: boolean
  sessionTitle?: string; sessionKind?: string; sessionPlace?: string; sessionStartsAt?: string; sessionEndsAt?: string; sessionTimezone?: string; coachName?: string; cancelQuote?: CancelQuote | null; openRequest?: MoveCard | null; nowDay?: string | null; past?: boolean
  providerId?: string; sessionId?: string; groupChat?: boolean; balanceCents?: number; priceCents?: number; paid?: boolean; reported?: boolean; moveWaiting?: boolean; hasWaitPlace?: boolean; hasPayTarget?: boolean; showViewClass?: boolean; hasJoinPanel?: boolean; failed?: boolean; chargeLater?: boolean; asking?: boolean
}) {
  const router = useRouter()
  const [method, setMethod] = useState<PayMethod | null>(invite?.preferredMethod ?? (invite?.payOptions.length === 1 ? invite.payOptions[0].method : null))
  const [declineAsk, setDeclineAsk] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const picked = invite?.payOptions.find((o) => o.method === method) ?? null
  const needsPick = Boolean(invite && invite.payOptions.length > 0 && !picked)
  const saving = picked?.method === 'card' && picked.cardTiming !== 'at_booking' ? invite?.saveCard ?? null : null
  const checkout = useAction(openBookingCheckout)
  const cancel = useAction(cancelBooking, { success: 'Cancelled' })
  const decline = useAction(declineInvite, { success: 'Declined' })
  const accept = useAction(acceptInvite, { quiet: { reason: LEVEL_MISSING, onRefused: goAddLevel } })
  const confirm = async (allInSeries: boolean) => {
    const result = await accept.run({ path: { bookingId }, body: { allInSeries, method: picked?.method ?? null }, headers: { 'X-Link-Token': token } })
    if (!result) return router.refresh()
    if (result.checkoutUrl) return window.location.assign(result.checkoutUrl)
    router.refresh()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const needsPayment = status === 'held' || status === 'invited'
  const calendarHref = calendarUrl
  const coachFirst = coachName.trim().split(/\s+/)[0] || coachName
  const payAmount = balanceCents > 0 ? balanceCents : priceCents > 0 ? priceCents : null
  const message = providerId ? <ThreadButton target={{ providerId }} label={`Message ${coachFirst}`} /> : null
  const messageGreen = providerId ? <ThreadButton target={{ providerId }} label={`Message ${coachFirst}`} green /> : null
  const groupButton = groupChat ? <ThreadButton target={{ sessionId }} label="Group chat" /> : null
  const payRow = status === 'held' || (status === 'confirmed' && !past && !paid)

  return (
    <div className="space-y-2">
      {status === 'invited' && invite?.seriesText && <p className="text-sm font-medium">{invite.seriesText}</p>}
      {status === 'invited' && invite && confirmAll && invite.payOptions.length > 0 && (
        <div className="rounded-xl border bg-white p-4">
          <PayOptionPicker options={invite.payOptions} value={method} onChange={setMethod} name="invite-pay" title={invite.payTitle} first={invite.preferredMethod} showSingle />
        </div>
      )}
      {status === 'invited' && (
        <div className="grid grid-cols-2 gap-2">
          {confirmAll ? <>
            <AcceptButton label={saving ? saving.allLabel : confirmAll.allLabel} pending={accept.pending} disabled={needsPick} onAccept={() => confirm(true)} />
            <AcceptButton label={saving ? saving.oneLabel : confirmAll.oneLabel} pending={accept.pending} disabled={needsPick} onAccept={() => confirm(false)} />
          </> : <>
            <AcceptButton label={saving ? saving.oneLabel : 'Accept'} pending={accept.pending} disabled={false} onAccept={() => (payAmount == null || !inviteCard ? confirm(false) : setSheetOpen(true))} />
            <DeclineButton pending={decline.pending} onDecline={() => setDeclineAsk(true)} />
          </>}
          {confirmAll && <div className="col-span-2"><DeclineButton pending={decline.pending} onDecline={() => setDeclineAsk(true)} /></div>}
        </div>
      )}
      {status === 'invited' && sheetOpen && inviteCard && <InviteAcceptSheet invite={inviteCard} token={token} onClose={() => setSheetOpen(false)} />}
      {status === 'invited' && declineAsk && (
        <InviteDeclineQuestion title={TODO_LIST_COPY.declineInvite}
          sessionLine={`${sessionTitle} · ${inviteWhen(sessionStartsAt, sessionEndsAt, sessionTimezone)}`}
          toldLine={(sessionKind === 'group' || sessionKind === 'camp' || sessionKind === 'tournament') ? `${coachFirst} is told, and someone else can have the spot. Nothing is charged.` : `${coachFirst} is told. Nothing is charged.`}
          busy={decline.pending} notice={null}
          onConfirm={async () => { if (await decline.run({ path: { bookingId }, body: {}, headers: { 'X-Link-Token': token } })) { setDeclineAsk(false); router.refresh() } }}
          onBack={() => setDeclineAsk(false)} />
      )}
      {status === 'invited' && calendarHref && !moveWaiting && <CalendarButton href={calendarHref} />}
      {status === 'invited' && message}
      {status === 'waitlisted' && (
        <>
          {message}
          {calendarHref && !moveWaiting && <CalendarButton href={calendarHref} />}
        </>
      )}
      {status === 'offered' && message}
      {(status === 'declined' || status === 'withdrawn') && !hasJoinPanel && message}
      {(status === 'offered' || status === 'declined' || status === 'withdrawn') && !hasJoinPanel && showViewClass && (
        <Link href={`/s/${sessionId}`} className="flex h-[46px] w-full items-center justify-center rounded-[13px] text-sm font-semibold" style={{ backgroundColor: '#F1F6F3', color: '#335C4A' }}>View class</Link>
      )}
      {seriesWaiting && (
        <div className="flex items-center justify-between gap-3 rounded-xl border bg-white p-4 text-sm">
          <span>{seriesWaiting.text}</span>
          <Link className="font-semibold text-court-500 hover:underline" href={`/b/${seriesWaiting.nextBookingId}?t=${seriesWaiting.nextToken}`}>{seriesWaiting.nextLabel}</Link>
        </div>
      )}
      {needsPayment && status !== 'invited' && !(held && status === 'held') && (
        <Button className="w-full" disabled={checkout.pending} onClick={async () => {
          const result = await checkout.run({ path: { bookingId }, headers: { 'X-Link-Token': token } })
          if (result) window.location.assign(result.checkoutUrl)
        }}>{card === 'card_now' ? 'Pay to confirm' : 'Save a card to confirm'}</Button>
      )}
      {payByCard && !failed && !chargeLater && <PayByCardButton bookingId={bookingId} token={token} quote={payByCard} />}
      {afterPay}
      {payRow && !reported && !chargeLater && hasPayTarget && payAmount !== null && <a href="#pay" className="flex h-[46px] items-center justify-center rounded-[10px] text-sm font-semibold" style={{ backgroundColor: '#4F7463', color: '#fff' }}>Pay {formatMoney(payAmount)}</a>}
      {payRow && calendarHref && !moveWaiting && <CalendarButton href={calendarHref} />}
      {payRow && (
        <div className={`grid gap-2 ${groupButton ? 'grid-cols-2' : ''}`}>
          {message}
          {groupButton}
        </div>
      )}
      {payRow && !reported && !chargeLater && hasPayTarget && <IPaidScrollButton />}
      {status === 'confirmed' && !past && paid && (
        <>
          {messageGreen}
          {calendarHref && !moveWaiting && <CalendarButton href={calendarHref} />}
          {groupButton}
        </>
      )}
      {status === 'confirmed' && past && (
        <div className={`grid gap-2 ${groupButton ? 'grid-cols-2' : ''}`}>
          {messageGreen}
          {groupButton}
        </div>
      )}
      {access !== 'provider' && status === 'confirmed' && !past && <CantMakeIt bookingId={bookingId} token={token} cancel={{ cancelRule, cancelSummary, cancelLabel, cancelConfirm, cancelAll }} canCancel={canCancel} quote={cancelQuote} sessionTitle={sessionTitle} sessionKind={sessionKind} currentPlace={sessionPlace} chargeCents={plannedChargeCents ?? payByCard?.totalCents ?? null} startsAt={sessionStartsAt} endsAt={sessionEndsAt} timeZone={sessionTimezone} coachName={coachName} openRequest={openRequest} nowDay={nowDay} asking={asking} />}
      {canCancel && status === 'requested' && !hasWaitPlace && !hasJoinPanel && (
        <div className="space-y-2 rounded-xl border bg-white p-4">
          <ConfirmCancel label={CANT_MAKE_IT_COPY.withdraw}
            sentence={CANT_MAKE_IT_COPY.leaveFree} pending={cancel.pending}
            onConfirm={async () => { if (await cancel.run({ path: { bookingId }, body: {}, headers: { 'X-Link-Token': token } })) router.refresh() }} />
          {cancelAll && <ConfirmCancel variant="ghost" label={cancelAll.label} sentence={cancelAll.confirm} pending={cancel.pending}
            onConfirm={async () => { if (await cancel.run({ path: { bookingId }, body: { allInSeries: true }, headers: { 'X-Link-Token': token } })) router.refresh() }} />}
        </div>
      )}
    </div>
  )
}

export function BookingPaymentChoices({ bookingId, token, prepaidLessonsLeft, payClosed = false, children }: { bookingId: string; token: string | null; prepaidLessonsLeft: number; payClosed?: boolean; children?: React.ReactNode }) {
  const router = useRouter()
  const redeem = useAction(usePrepaidLesson)
  const submitting = useRef(false)
  const [redeemed, setRedeemed] = useState(false)
  if (payClosed || prepaidLessonsLeft <= 0) return <>{children}</>
  return (
    <div className="space-y-3">
      <Button className="w-full" variant="outline" disabled={redeem.pending || redeemed} onClick={async () => {
        if (submitting.current) return
        submitting.current = true
        const result = await redeem.run({ path: { bookingId }, headers: { 'X-Link-Token': token } })
        if (!result) {
          submitting.current = false
          router.refresh()
          return
        }
        setRedeemed(true)
        router.refresh()
      }}>{`Use a prepaid lesson (${prepaidLessonsLeft} left)`}</Button>
      <div className="space-y-3" inert={redeem.pending || redeemed}>{children}</div>
    </div>
  )
}

export function PayByCardButton({ bookingId, token, quote }: { bookingId: string; token: string | null; quote: CardQuote }) {
  const payBalance = useAction(payBookingBalance)
  return (
    <div className="space-y-1">
      <Button className="w-full" variant="outline" disabled={payBalance.pending} onClick={async () => {
        const result = await payBalance.run({ path: { bookingId }, headers: { 'X-Link-Token': token } })
        if (result) window.location.assign(result.checkoutUrl)
      }}>Pay {formatMoney(quote.totalCents)} now</Button>
      <FeeNote quote={quote} />
    </div>
  )
}

export function ChangeMethod({ bookingId, token, title, options }: { bookingId: string; token: string | null; title: string; options: { method: PayMethod }[] }) {
  const router = useRouter()
  const change = useAction(changePayMethod)
  const direct = options.filter((o): o is { method: 'venmo' | 'zelle' | 'cash' } => o.method !== 'card')
  if (!direct.length) return null
  return (
    <div className="space-y-2 rounded-xl border bg-white p-4">
      <p className="text-sm font-medium">{title}</p>
      <div className="flex flex-wrap gap-2">
        {direct.map((o) => (
          <Button key={o.method} size="sm" variant="outline" disabled={change.pending} onClick={async () => {
            const result = await change.run({ path: { bookingId }, body: { method: o.method }, headers: { 'X-Link-Token': token } })
            if (!result) return
            toast.success(result.message)
            router.refresh()
          }}>{PAY_METHOD_LABELS[o.method]}</Button>
        ))}
      </div>
    </div>
  )
}
