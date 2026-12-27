"use client"
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAction } from '@/lib/client/actions'
import { HOLD_COPY } from '@/lib/format'
import { openBookingCheckout, openRegistrationCheckout, releaseBookingCheckout, releaseRegistrationCheckout } from '@/api/sdk.gen'

type Target = { bookingId: string } | { registrationId: string }

export function HoldNotice({ hold, target, token, checking = false }: { hold: { text: string; payLabel: string; letGoLabel: string }; target: Target; token: string | null; checking?: boolean }) {
  const router = useRouter()
  const payBooking = useAction(openBookingCheckout)
  const payRegistration = useAction(openRegistrationCheckout)
  const letGoBooking = useAction(releaseBookingCheckout)
  const letGoEvent = useAction(releaseRegistrationCheckout)
  const pending = payBooking.pending || payRegistration.pending || letGoBooking.pending || letGoEvent.pending
  return (
    <section className="space-y-3 rounded-2xl bg-amber-50 p-5 text-amber-900">
      <p className="text-sm font-medium">{hold.text}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button disabled={pending || checking} onClick={async () => {
          const result = 'bookingId' in target ? await payBooking.run({ path: { bookingId: target.bookingId }, headers: { 'X-Link-Token': token } }) : await payRegistration.run({ path: { registrationId: target.registrationId }, headers: { 'X-Link-Token': token } })
          if (result?.checkoutUrl) return window.location.assign(result.checkoutUrl)
          if (result && 'repriced' in result && result.repriced?.line) toast.warning(result.repriced.line, { duration: 8000 })
          router.refresh()
        }}>{hold.payLabel}</Button>
        <Button variant="outline" disabled={pending} onClick={async () => {
          if (!(await ('bookingId' in target ? letGoBooking.run({ path: { bookingId: target.bookingId } }) : letGoEvent.run({ path: { registrationId: target.registrationId } })))) return
          toast.success(HOLD_COPY.letGoDone)
          router.refresh()
        }}>{hold.letGoLabel}</Button>
      </div>
    </section>
  )
}
