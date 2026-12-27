"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EpButton } from '@/components/emerald/controls'
import { useAction } from '@/lib/client/actions'
import { MARK_PAID_COPY, PAY_COPY, PAY_METHOD_LABELS } from '@/lib/format'

import type { PaidFix } from '@/api/types.gen'
import { ask } from '@/lib/client/ask'
import { useKeepInView } from '@/lib/client/keep-in-view'
import { answerPaymentCheck, changeBookingPaid, changeRegistrationPaid, markBookingNotPaid, markBookingPaid, markBookingRefundSent, markOrderPaid, markRegistrationNotPaid, markRegistrationPaid, markRegistrationRefundSent, undoMarkBookingPaid, undoMarkRegistrationPaid } from '@/api/sdk.gen'

type Target = { bookingId: string } | { registrationId: string }
type PaidTarget = Target | { orderId: string }

export function RefundSentButton({ target, confirm }: { target: Target; confirm: string }) {
  const router = useRouter()
  const booking = useAction(markBookingRefundSent)
  const event = useAction(markRegistrationRefundSent)
  return (
    <Button size="sm" variant="outline" disabled={booking.pending || event.pending} onClick={async () => {
      if (!await ask(confirm)) return
      const done = 'bookingId' in target ? await booking.run({ path: { bookingId: target.bookingId }, body: {} }) : await event.run({ path: { registrationId: target.registrationId }, body: {} })
      if (done) router.refresh()
    }}>{PAY_COPY.refundSentButton}</Button>
  )
}

type Way = 'cash' | 'venmo' | 'zelle'

export function MarkPaidButton({ target, confirm, onDone, methods, preferred = null, label = PAY_COPY.markPaidButton, seenCents }: { target: PaidTarget; confirm: string; onDone?: () => void; methods: Way[]; preferred?: Way | null; label?: string; seenCents?: number }) {
  const router = useRouter()
  const order = useAction(markOrderPaid)
  const booking = useAction(markBookingPaid)
  const event = useAction(markRegistrationPaid)
  const undoBooking = useAction(undoMarkBookingPaid)
  const undoEvent = useAction(undoMarkRegistrationPaid)
  const [asking, setAsking] = useState(false)
  const panel = useKeepInView<HTMLSpanElement>(asking)
  const pending = booking.pending || event.pending || order.pending
  if (!asking) return <Button size="sm" variant="outline" onClick={() => setAsking(true)}>{label}</Button>
  return (
    <span ref={panel} className="flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 p-2 text-sm">
      <span className="w-full">{confirm}</span>
      {methods.map((method) => (
        <Button key={method} size="sm" variant={method === preferred ? 'default' : 'outline'} disabled={pending} onClick={async () => {
          if ('orderId' in target) {
            if (await order.run({ path: { orderId: target.orderId }, body: { method } })) { setAsking(false); toast.success(MARK_PAID_COPY.done); if (onDone) onDone(); else router.refresh() }
            return
          }
          const done = 'bookingId' in target ? await booking.run({ path: { bookingId: target.bookingId }, body: { method, seenCents } }) : await event.run({ path: { registrationId: target.registrationId }, body: { method, seenCents } })
          if (!done) return router.refresh()
          setAsking(false)
          const refresh = () => (onDone ? onDone() : router.refresh())
          toast.success(done.message, {
            duration: Math.min(15_000, Math.max(1000, new Date(done.undoUntil).getTime() - Date.now())),
            action: { label: done.undoLabel, onClick: async () => {
              const undone = 'bookingId' in target ? await undoBooking.run({ path: { bookingId: target.bookingId } }) : await undoEvent.run({ path: { registrationId: target.registrationId } })
              if (undone) { toast.success(undone.message); refresh() }
            } },
          })
          refresh()
        }}>{PAY_METHOD_LABELS[method]}</Button>
      ))}
      <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
    </span>
  )
}

export function FixPaidButton({ fix, onDone }: { fix: PaidFix; onDone?: () => void }) {
  const router = useRouter()
  const changeBooking = useAction(changeBookingPaid)
  const changeEvent = useAction(changeRegistrationPaid)
  const notPaidBooking = useAction(markBookingNotPaid)
  const notPaidEvent = useAction(markRegistrationNotPaid)
  const [open, setOpen] = useState(false)
  const panel = useKeepInView<HTMLSpanElement>(open)
  const pending = changeBooking.pending || changeEvent.pending || notPaidBooking.pending || notPaidEvent.pending
  const refresh = () => (onDone ? onDone() : router.refresh())
  const bookingId = fix.target.bookingId ?? null
  const registrationId = fix.target.registrationId ?? null
  if (!open) return <button type="button" className="text-xs text-court-500 underline" onClick={() => setOpen(true)}>{fix.changeLabel}</button>
  return (
    <span ref={panel} className="flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 p-2 text-sm">
      {fix.methods.filter((m) => m !== fix.current).map((method) => (
        <Button key={method} size="sm" variant="outline" disabled={pending} onClick={async () => {
          const done = bookingId !== null ? await changeBooking.run({ path: { bookingId }, body: { method } }) : await changeEvent.run({ path: { registrationId: registrationId ?? '' }, body: { method } })
          if (done) { toast.success(done.message); setOpen(false); refresh() }
        }}>{PAY_METHOD_LABELS[method]}</Button>
      ))}
      <Button size="sm" variant="ghost" className="text-red-700" disabled={pending} onClick={async () => {
        if (!await ask(fix.notPaidConfirm)) return
        const done = bookingId !== null ? await notPaidBooking.run({ path: { bookingId } }) : await notPaidEvent.run({ path: { registrationId: registrationId ?? '' } })
        if (done) { toast.success(done.message); setOpen(false); refresh() }
      }}>{fix.notPaidLabel}</Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
    </span>
  )
}

export function ClaimAnswerButtons({ checkId, yesLabel, reload, emerald = false }: { checkId: string; yesLabel: string; reload?: () => Promise<void>; emerald?: boolean }) {
  const router = useRouter()
  const answer = useAction(answerPaymentCheck)
  const gotIt = async () => {
    const done = await answer.run({ path: { checkId }, body: { got: true } })
    if (done) {
      toast.success(done.message)
      if (reload) await reload()
      else router.refresh()
    }
  }
  if (emerald) return <EpButton surface="sheet" variant="primary" disabled={answer.pending} onClick={gotIt}>{yesLabel}</EpButton>
  return <Button size="sm" variant="outline" disabled={answer.pending} onClick={gotIt}>{yesLabel}</Button>
}
