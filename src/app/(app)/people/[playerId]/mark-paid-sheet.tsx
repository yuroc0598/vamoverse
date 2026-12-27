"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EpButton } from '@/components/emerald/controls'
import { Sheet } from '@/components/sheet'
import { useAction } from '@/lib/client/actions'
import { MARK_PAID_COPY, PAY_COPY, PAY_METHOD_LABELS, formatMoney } from '@/lib/format'
import { SENT_REPORT_COPY } from '@/lib/sent-confirm'
import { markBookingPaid, markRegistrationPaid, undoMarkBookingPaid, undoMarkRegistrationPaid } from '@/api/sdk.gen'

type Way = 'cash' | 'venmo' | 'zelle'
type Target = { bookingId: string } | { registrationId: string }

export function MarkPaidSheetButton({ target, bill, payerFirst, amountCents, seenCents, methods }: { target: Target; bill: string; payerFirst: string; amountCents: number; seenCents: number | null; methods: Way[] }) {
  const router = useRouter()
  const booking = useAction(markBookingPaid)
  const event = useAction(markRegistrationPaid)
  const undoBooking = useAction(undoMarkBookingPaid)
  const undoEvent = useAction(undoMarkRegistrationPaid)
  const [open, setOpen] = useState(false)
  const pending = booking.pending || event.pending
  if (methods.length === 0) return null
  if (!open) return <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{PAY_COPY.markPaidButton}</Button>
  return (
    <Sheet title={MARK_PAID_COPY.markTitle.replace('{name}', payerFirst).replace('{amount}', formatMoney(amountCents))} open onClose={() => { if (!pending) setOpen(false) }}>
      <p className="text-sm text-muted-foreground">{bill}</p>
      <p className="mt-1 text-sm text-muted-foreground">{MARK_PAID_COPY.howPaid.replace('{name}', payerFirst)}</p>
      <div className="mt-3 space-y-2" role="group" aria-label={MARK_PAID_COPY.howPaid.replace('{name}', payerFirst)}>
        {methods.map((m) => (
          <EpButton key={m} surface="sheet" variant="secondary" className="min-h-12 w-full" disabled={pending} onClick={async () => {
            const done = 'bookingId' in target
              ? await booking.run({ path: { bookingId: target.bookingId }, body: { method: m, seenCents } })
              : await event.run({ path: { registrationId: target.registrationId }, body: { method: m, seenCents } })
            if (!done) return router.refresh()
            setOpen(false)
            toast.success(MARK_PAID_COPY.markedTold.replace('{method}', PAY_METHOD_LABELS[m]).replace('{name}', payerFirst), {
              duration: Math.min(15_000, Math.max(1000, new Date(done.undoUntil).getTime() - Date.now())),
              action: { label: done.undoLabel, onClick: async () => {
                const undone = 'bookingId' in target ? await undoBooking.run({ path: { bookingId: target.bookingId } }) : await undoEvent.run({ path: { registrationId: target.registrationId } })
                if (undone) { toast.success(undone.message); router.refresh() }
              } },
            })
            router.refresh()
          }}>{PAY_METHOD_LABELS[m]}</EpButton>
        ))}
      </div>
      <button type="button" disabled={pending} onClick={() => setOpen(false)} className="mt-2 min-h-11 w-full text-center text-sm font-semibold text-emerald-pearl-emerald-green disabled:opacity-50">{SENT_REPORT_COPY.back}</button>
    </Sheet>
  )
}
