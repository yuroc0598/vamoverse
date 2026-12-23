"use client"
import { useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAction } from '@/lib/client/actions'
import { formatMoney, PAY_METHOD_LABELS } from '@/lib/format'
import { toast } from 'sonner'
import type { Collection } from '@/lib/pay-methods'
import type { BookingStatus } from '@/api/types.gen'
import { FeeNote } from '@/components/fee-note'
import { PayOptionPicker } from '@/components/pay-option-picker'
import type { PayMethod } from '@/lib/pay-methods'
import type { CancelAll, CardQuote, InvitePicker, SeriesWaiting } from '@/api/types.gen'
import { CANT_MAKE_IT_COPY } from '@/lib/format'
import { CantMakeIt } from './cant-make-it'
import { ConfirmCancel } from '@/components/confirm-cancel'
import { acceptInvite, cancelBooking, changePayMethod, declineInvite, openBookingCheckout, payBookingBalance, usePrepaidLesson } from '@/api/sdk.gen'

export function BookingActions({ bookingId, token, status, card, cancelSummary, cancelRule = null, canCancel, payByCard = null, confirmAll = null, invite = null, seriesWaiting = null, cancelLabel = null, cancelAll = null, cancelConfirm = null, calendarUrl = null, afterPay = null, held = false }: {
  bookingId: string; token: string | null; status: BookingStatus; card: Collection; cancelSummary: string | null; cancelRule?: string | null; canCancel: boolean
  payByCard?: CardQuote | null; confirmAll?: { count: number; allLabel: string; oneLabel: string } | null; invite?: InvitePicker | null; seriesWaiting?: SeriesWaiting | null; cancelLabel?: string | null; cancelAll?: CancelAll | null; cancelConfirm?: string | null; calendarUrl?: string | null; afterPay?: React.ReactNode; held?: boolean
}) {
  const router = useRouter()
  const [method, setMethod] = useState<PayMethod | null>(invite?.preferredMethod ?? null)
  const picked = invite?.payOptions.find((o) => o.method === method) ?? null
  const needsPick = Boolean(invite && invite.payOptions.length > 1 && !picked)
  const saving = picked?.method === 'card' && picked.cardTiming !== 'at_booking' ? invite?.saveCard ?? null : null
  const checkout = useAction(openBookingCheckout)
  const cancel = useAction(cancelBooking, { success: 'Cancelled' })
  const decline = useAction(declineInvite, { success: 'Declined' })
  const accept = useAction(acceptInvite)
  const confirm = async (allInSeries: boolean) => {
    const result = await accept.run({ path: { bookingId }, body: { allInSeries, method: picked?.method ?? null }, headers: { 'X-Link-Token': token } })
    if (!result) return
    if (result.checkoutUrl) return window.location.assign(result.checkoutUrl)
    router.refresh()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const needsPayment = status === 'held' || status === 'offered' || status === 'invited'
  const calendarHref = calendarUrl

  return (
    <div className="space-y-3">
      {status === 'invited' && invite?.seriesText && <p className="text-sm font-medium">{invite.seriesText}</p>}
      {status === 'invited' && invite && invite.payOptions.length > 1 && (
        <div className="rounded-xl border bg-white p-4">
          <PayOptionPicker options={invite.payOptions} value={method} onChange={setMethod} name="invite-pay" title={invite.payTitle} first={invite.preferredMethod} />
        </div>
      )}
      {status === 'invited' && (
        <div className="grid gap-2 sm:grid-cols-2">
          {confirmAll ? <>
            <Button disabled={accept.pending || needsPick} onClick={() => confirm(true)}>{saving ? saving.allLabel : confirmAll.allLabel}</Button>
            <Button variant="outline" disabled={accept.pending || needsPick} onClick={() => confirm(false)}>{saving ? saving.oneLabel : confirmAll.oneLabel}</Button>
          </> : <Button className="sm:col-span-2" disabled={accept.pending || needsPick} onClick={() => confirm(false)}>{saving ? saving.oneLabel : 'Confirm'}</Button>}
        </div>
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
      {payByCard && <PayByCardButton bookingId={bookingId} token={token} quote={payByCard} />}
      {afterPay}
      {status === 'invited' && (
        <Button variant="outline" className="w-full" disabled={decline.pending}
          onClick={async () => { if (await decline.run({ path: { bookingId }, body: {}, headers: { 'X-Link-Token': token } })) router.refresh() }}>Can’t make it</Button>
      )}
      {calendarHref && (
        <a href={calendarHref} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border bg-white text-sm font-semibold hover:bg-gray-50">
          <CalendarPlus className="h-4 w-4" aria-hidden /> Add to calendar
        </a>
      )}
      {canCancel && status === 'confirmed' && <CantMakeIt bookingId={bookingId} token={token} cancel={{ cancelRule, cancelSummary, cancelLabel, cancelConfirm, cancelAll }} />}
      {canCancel && status !== 'invited' && status !== 'confirmed' && !(held && status === 'held') && (
        <div className="space-y-2 rounded-xl border bg-white p-4">
          <ConfirmCancel label={status === 'waitlisted' ? CANT_MAKE_IT_COPY.leaveWaitlist : status === 'requested' ? CANT_MAKE_IT_COPY.withdraw : CANT_MAKE_IT_COPY.cancel}
            sentence={status === 'waitlisted' || status === 'requested' ? CANT_MAKE_IT_COPY.leaveFree : cancelRule ?? cancelConfirm ?? cancelSummary} pending={cancel.pending}
            onConfirm={async () => { if (await cancel.run({ path: { bookingId }, body: {}, headers: { 'X-Link-Token': token } })) router.refresh() }} />
          {cancelAll && <ConfirmCancel variant="ghost" label={cancelAll.label} sentence={cancelAll.confirm} pending={cancel.pending}
            onConfirm={async () => { if (await cancel.run({ path: { bookingId }, body: { allInSeries: true }, headers: { 'X-Link-Token': token } })) router.refresh() }} />}
        </div>
      )}
    </div>
  )
}

export function BookingPaymentChoices({ bookingId, token, prepaidLessonsLeft, children }: { bookingId: string; token: string | null; prepaidLessonsLeft: number; children?: React.ReactNode }) {
  const router = useRouter()
  const redeem = useAction(usePrepaidLesson)
  const submitting = useRef(false)
  const [redeemed, setRedeemed] = useState(false)
  if (prepaidLessonsLeft <= 0) return <>{children}</>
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
