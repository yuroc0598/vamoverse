"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EpButton } from '@/components/emerald/controls'
import { useCommand } from '@/lib/client/api'
import { MARK_PAID_COPY, PAY_COPY, PAY_METHOD_LABELS } from '@/lib/format'

import type { PaidFix } from '@/server/modules/payments/paid-fix'
import { ask } from '@/lib/client/ask'
import { useKeepInView } from '@/lib/client/keep-in-view'

type Target = { bookingId: string } | { registrationId: string }
type PaidTarget = Target | { orderId: string }

export function RefundSentButton({ target, confirm }: { target: Target; confirm: string }) {
  const router = useRouter()
  const booking = useCommand('bookings.refundSent')
  const event = useCommand('events.refundSent')
  return (
    <Button size="sm" variant="outline" disabled={booking.pending || event.pending} onClick={async () => {
      if (!await ask(confirm)) return
      const done = 'bookingId' in target ? await booking.run(target) : await event.run(target)
      if (done) router.refresh()
    }}>{PAY_COPY.refundSentButton}</Button>
  )
}

type Way = 'cash' | 'venmo' | 'zelle'

export function MarkPaidButton({ target, confirm, onDone, methods, preferred = null, label = PAY_COPY.markPaidButton }: { target: PaidTarget; confirm: string; onDone?: () => void; methods: Way[]; preferred?: Way | null; label?: string }) {
  const router = useRouter()
  const order = useCommand('orders.markPaid')
  const booking = useCommand('bookings.markPaid')
  const event = useCommand('events.markPaid')
  const undoBooking = useCommand('bookings.unmarkPaid')
  const undoEvent = useCommand('events.unmarkPaid')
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
            if (await order.run({ ...target, method })) { setAsking(false); toast.success(MARK_PAID_COPY.done); if (onDone) onDone(); else router.refresh() }
            return
          }
          const done = 'bookingId' in target ? await booking.run({ ...target, method }) : await event.run({ ...target, method })
          if (!done) return
          setAsking(false)
          const refresh = () => (onDone ? onDone() : router.refresh())
          toast.success(done.message, {
            duration: Math.min(15_000, Math.max(1000, new Date(done.undoUntil).getTime() - Date.now())),
            action: { label: done.undoLabel, onClick: async () => {
              const undone = 'bookingId' in target ? await undoBooking.run(target) : await undoEvent.run(target)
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
  const changeBooking = useCommand('bookings.changePaid')
  const changeEvent = useCommand('events.changePaid')
  const notPaidBooking = useCommand('bookings.markNotPaid')
  const notPaidEvent = useCommand('events.markNotPaid')
  const [open, setOpen] = useState(false)
  const panel = useKeepInView<HTMLSpanElement>(open)
  const pending = changeBooking.pending || changeEvent.pending || notPaidBooking.pending || notPaidEvent.pending
  const refresh = () => (onDone ? onDone() : router.refresh())
  const target = fix.target
  if (!open) return <button type="button" className="text-xs text-court-500 underline" onClick={() => setOpen(true)}>{fix.changeLabel}</button>
  return (
    <span ref={panel} className="flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 p-2 text-sm">
      {fix.methods.filter((m) => m !== fix.current).map((method) => (
        <Button key={method} size="sm" variant="outline" disabled={pending} onClick={async () => {
          const done = 'bookingId' in target ? await changeBooking.run({ bookingId: target.bookingId, method }) : await changeEvent.run({ registrationId: target.registrationId, method })
          if (done) { toast.success(done.message); setOpen(false); refresh() }
        }}>{PAY_METHOD_LABELS[method]}</Button>
      ))}
      <Button size="sm" variant="ghost" className="text-red-700" disabled={pending} onClick={async () => {
        if (!await ask(fix.notPaidConfirm)) return
        const done = 'bookingId' in target ? await notPaidBooking.run({ bookingId: target.bookingId }) : await notPaidEvent.run({ registrationId: target.registrationId })
        if (done) { toast.success(done.message); setOpen(false); refresh() }
      }}>{fix.notPaidLabel}</Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
    </span>
  )
}

export function ClaimAnswerButtons({ checkId, yesLabel, reload, emerald = false }: { checkId: string; yesLabel: string; reload?: () => Promise<void>; emerald?: boolean }) {
  const router = useRouter()
  const [held, setHeld] = useState(false)
  // Pending is sticky: on 409 review_pending, refresh so the server-held
  // state renders everywhere; the inline note covers this row meanwhile.
  const refresh = () => (reload ? reload() : router.refresh())
  const answer = useCommand('money.claimAnswer', { quiet: { reason: 'review_pending', status: 409, onRefused: () => { setHeld(true); void refresh() } } })
  const gotIt = async () => {
    const done = await answer.run({ checkId, got: true })
    if (done) {
      toast.success(done.message)
      if (reload) await reload()
      else router.refresh()
    }
  }
  if (emerald) return (<>
    <EpButton surface="sheet" variant="primary" disabled={answer.pending} onClick={gotIt}>{yesLabel}</EpButton>
    {held && <p role="status" className="text-sm text-muted-foreground">{PAY_COPY.paymentHeld}</p>}
  </>)
  return (<span className="inline-flex flex-wrap items-center gap-2">
    <Button size="sm" variant="outline" disabled={answer.pending} onClick={gotIt}>{yesLabel}</Button>
    {held && <span role="status" className="text-sm text-muted-foreground">{PAY_COPY.paymentHeld}</span>}
  </span>)
}
