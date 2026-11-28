"use client"
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useCommand } from '@/lib/client/api'
import { PAY_COPY } from '@/lib/format'

type Target = { bookingId: string } | { registrationId: string }

export function RemindButton({ target, canRemind }: { target: Target; canRemind: boolean }) {
  const router = useRouter()
  const remind = useCommand('money.remind', { success: 'Reminder sent' })
  return (
    <Button size="sm" variant="outline" disabled={!canRemind || remind.pending}
      onClick={async () => { if (await remind.run(target)) router.refresh() }}>
      {canRemind ? 'Send reminder' : 'Reminded today'}
    </Button>
  )
}

export function NotReceivedButton({ target, playerName }: { target: Target; playerName: string }) {
  const router = useRouter()
  const booking = useCommand('bookings.notReceived')
  const event = useCommand('events.notReceived')
  const pending = booking.pending || event.pending
  return (
    <Button size="sm" variant="outline" disabled={pending} onClick={async () => {
      if (!window.confirm(PAY_COPY.notReceivedConfirm.replace('{player}', playerName))) return
      const done = 'bookingId' in target ? await booking.run(target) : await event.run(target)
      if (!done) return
      toast.success(PAY_COPY.notReceivedDone.replace('{player}', playerName))
      router.refresh()
    }}>{PAY_COPY.notReceivedButton}</Button>
  )
}

export function RefundSentButton({ target, confirm }: { target: Target; confirm: string }) {
  const router = useRouter()
  const booking = useCommand('bookings.refundSent')
  const event = useCommand('events.refundSent')
  return (
    <Button size="sm" variant="outline" disabled={booking.pending || event.pending} onClick={async () => {
      if (!window.confirm(confirm)) return
      const done = 'bookingId' in target ? await booking.run(target) : await event.run(target)
      if (done) router.refresh()
    }}>{PAY_COPY.refundSentButton}</Button>
  )
}

export function MarkPaidButton({ target }: { target: Target }) {
  const router = useRouter()
  const booking = useCommand('bookings.markPaid', { success: 'Marked paid' })
  const event = useCommand('events.markPaid', { success: 'Marked paid' })
  return (
    <Button size="sm" variant="outline" disabled={booking.pending || event.pending} onClick={async () => {
      const done = 'bookingId' in target ? await booking.run(target) : await event.run(target)
      if (done) router.refresh()
    }}>{PAY_COPY.markPaidButton}</Button>
  )
}
