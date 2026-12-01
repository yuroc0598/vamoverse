"use client"
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useCommand } from '@/lib/client/api'
import { HOLD_COPY } from '@/lib/format'

type Target = { bookingId: string } | { registrationId: string }

export function HoldNotice({ hold, target, token }: { hold: { text: string; payLabel: string; letGoLabel: string }; target: Target; token: string | null }) {
  const router = useRouter()
  const payBooking = useCommand('bookings.checkout')
  const payRegistration = useCommand('events.checkout')
  const letGo = useCommand('checkout.letGo')
  const pending = payBooking.pending || payRegistration.pending || letGo.pending
  return (
    <section className="space-y-3 rounded-2xl bg-amber-50 p-5 text-amber-900">
      <p className="text-sm font-medium">{hold.text}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button disabled={pending} onClick={async () => {
          const result = 'bookingId' in target ? await payBooking.run({ bookingId: target.bookingId, token }) : await payRegistration.run({ registrationId: target.registrationId, token })
          if (result) window.location.assign(result.checkoutUrl)
        }}>{hold.payLabel}</Button>
        <Button variant="outline" disabled={pending} onClick={async () => {
          if (!(await letGo.run(target))) return
          toast.success(HOLD_COPY.letGoDone)
          router.refresh()
        }}>{hold.letGoLabel}</Button>
      </div>
    </section>
  )
}
