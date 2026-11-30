"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { CalendarPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { apiUrl, useCommand } from '@/lib/client/api'
import { formatMoney, PAY_METHOD_LABELS } from '@/lib/format'
import { toast } from 'sonner'
import type { Collection } from '@/lib/pay-methods'
import type { BookingStatus } from '@/server/modules/bookings/status'
import type { CardQuote } from '@/lib/fees'
import { FeeNote } from '@/components/fee-note'
import { PayOptionPicker } from '@/components/pay-option-picker'
import type { PayMethod } from '@/lib/pay-methods'
import type { CancelAll, InvitePicker, SeriesWaiting } from '@/server/modules/bookings/invite-texts'
import { CANT_MAKE_IT_COPY } from '@/lib/format'
import { CantMakeIt } from './cant-make-it'

export function BookingActions({ bookingId, token, status, card, cancelSummary, canCancel, payByCard = null, confirmAll = null, invite = null, seriesWaiting = null, cancelLabel = null, cancelAll = null, cancelConfirm = null, calendarUrl = null, afterPay = null, held = false }: {
  bookingId: string; token: string | null; status: BookingStatus; card: Collection; cancelSummary: string | null; canCancel: boolean
  payByCard?: CardQuote | null; confirmAll?: { count: number; allLabel: string; oneLabel: string } | null; invite?: InvitePicker | null; seriesWaiting?: SeriesWaiting | null; cancelLabel?: string | null; cancelAll?: CancelAll | null; cancelConfirm?: string | null; calendarUrl?: string | null; afterPay?: React.ReactNode; held?: boolean
}) {
  const router = useRouter()
  const [method, setMethod] = useState<PayMethod | null>(invite?.preferredMethod ?? null)
  const picked = invite?.payOptions.find((o) => o.method === method) ?? null
  const needsPick = Boolean(invite && invite.payOptions.length > 1 && !picked)
  const saving = picked?.method === 'card' && picked.cardTiming !== 'at_booking' ? invite?.saveCard ?? null : null
  const checkout = useCommand('bookings.checkout')
  const cancel = useCommand('bookings.cancel', { success: 'Cancelled' })
  const decline = useCommand('bookings.declineInvite', { success: 'Declined' })
  const accept = useCommand('bookings.acceptInvite')
  const acceptInvite = async (allInSeries: boolean) => {
    const result = await accept.run({ bookingId, token, allInSeries, method: picked?.method ?? null })
    if (!result) return
    if (result.checkoutUrl) window.location.assign(result.checkoutUrl)
    else router.refresh()
  }
  const needsPayment = status === 'held' || status === 'offered' || status === 'invited'
  const calendarHref = calendarUrl ? apiUrl(calendarUrl) : null

  return (
    <div className="space-y-3">
      {status === 'invited' && invite?.seriesText && <p className="text-sm font-medium">{invite.seriesText}</p>}
      {status === 'invited' && invite && invite.payOptions.length > 1 && (
        <div className="rounded-xl border bg-white p-4">
          <PayOptionPicker options={invite.payOptions} value={method} onChange={setMethod} name="invite-pay" title={invite.payTitle} />
        </div>
      )}
      {status === 'invited' && (
        <div className="grid gap-2 sm:grid-cols-2">
          {confirmAll ? <>
            <Button disabled={accept.pending || needsPick} onClick={() => acceptInvite(true)}>{saving ? saving.allLabel : confirmAll.allLabel}</Button>
            <Button variant="outline" disabled={accept.pending || needsPick} onClick={() => acceptInvite(false)}>{saving ? saving.oneLabel : confirmAll.oneLabel}</Button>
          </> : <Button className="sm:col-span-2" disabled={accept.pending || needsPick} onClick={() => acceptInvite(false)}>{saving ? saving.oneLabel : 'Confirm'}</Button>}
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
          const result = await checkout.run({ bookingId, token })
          if (result) window.location.assign(result.checkoutUrl)
        }}>{card === 'card_now' ? 'Pay to confirm' : 'Save a card to confirm'}</Button>
      )}
      {payByCard && <PayByCardButton bookingId={bookingId} token={token} quote={payByCard} />}
      {afterPay}
      {status === 'invited' && (
        <Button variant="outline" className="w-full" disabled={decline.pending}
          onClick={async () => { if (await decline.run({ bookingId, token })) router.refresh() }}>Can’t make it</Button>
      )}
      {calendarHref && (
        <a href={calendarHref} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border bg-white text-sm font-semibold hover:bg-gray-50">
          <CalendarPlus className="h-4 w-4" aria-hidden /> Add to calendar
        </a>
      )}
      {canCancel && status === 'confirmed' && <CantMakeIt bookingId={bookingId} token={token} cancel={{ cancelSummary, cancelLabel, cancelConfirm, cancelAll }} />}
      {canCancel && status !== 'invited' && status !== 'confirmed' && (
        <div className="rounded-xl border bg-white p-4">
          {(status === 'waitlisted' || status === 'requested' || cancelSummary) && <p className="mb-3 text-sm text-muted-foreground">{status === 'waitlisted' || status === 'requested' ? CANT_MAKE_IT_COPY.leaveFree : cancelSummary}</p>}
          <Button variant="outline" className="w-full" disabled={cancel.pending} onClick={async () => {
            if (!window.confirm(cancelConfirm ?? `Cancel this booking? ${cancelSummary ?? ''}`)) return
            if (await cancel.run({ bookingId, token })) router.refresh()
          }}>{status === 'waitlisted' ? 'Leave the waitlist' : status === 'requested' ? 'Withdraw request' : cancelLabel ?? 'Cancel booking'}</Button>
          {cancelAll && (
            <Button variant="ghost" className="mt-2 w-full text-red-700" disabled={cancel.pending} onClick={async () => {
              if (!window.confirm(cancelAll.confirm)) return
              if (await cancel.run({ bookingId, token, allInSeries: true })) router.refresh()
            }}>{cancelAll.label}</Button>
          )}
        </div>
      )}
    </div>
  )
}

export function PayByCardButton({ bookingId, token, quote }: { bookingId: string; token: string | null; quote: CardQuote }) {
  const payBalance = useCommand('bookings.payBalance')
  return (
    <div className="space-y-1">
      <Button className="w-full" variant="outline" disabled={payBalance.pending} onClick={async () => {
        const result = await payBalance.run({ bookingId, token })
        if (result) window.location.assign(result.checkoutUrl)
      }}>Pay {formatMoney(quote.totalCents)} now</Button>
      <FeeNote quote={quote} />
    </div>
  )
}

export function ChangeMethod({ bookingId, token, title, options }: { bookingId: string; token: string | null; title: string; options: { method: PayMethod }[] }) {
  const router = useRouter()
  const change = useCommand('bookings.changeMethod')
  const direct = options.filter((o): o is { method: 'venmo' | 'zelle' | 'cash' } => o.method !== 'card')
  if (!direct.length) return null
  return (
    <div className="space-y-2 rounded-xl border bg-white p-4">
      <p className="text-sm font-medium">{title}</p>
      <div className="flex flex-wrap gap-2">
        {direct.map((o) => (
          <Button key={o.method} size="sm" variant="outline" disabled={change.pending} onClick={async () => {
            const result = await change.run({ bookingId, token, method: o.method })
            if (!result) return
            toast.success(result.message)
            router.refresh()
          }}>{PAY_METHOD_LABELS[o.method]}</Button>
        ))}
      </div>
    </div>
  )
}
