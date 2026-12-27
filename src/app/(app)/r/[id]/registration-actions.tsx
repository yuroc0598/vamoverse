"use client"
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAction } from '@/lib/client/actions'
import { cancelRegistration, openRegistrationCheckout, payRegistrationBalance } from '@/api/sdk.gen'
import { formatMoney } from '@/lib/format'
import type { CardQuote } from '@/api/types.gen'
import { FeeNote } from '@/components/fee-note'
import { PaymentChecking } from '@/components/payment-checking'
import { ConfirmCancel } from '@/components/confirm-cancel'
import { CANT_MAKE_IT_COPY } from '@/lib/format'
import { WholeCancelFlow } from './camp-day-cancel'

export function RegistrationActions({ registrationId, token, status, cancelSummary, canCancel, payByCard, held = false, pendingPayment, returnChecking = false, wholeCancel = null }: {
  registrationId: string; token: string | null; status: string; cancelSummary: string | null; canCancel: boolean; held?: boolean; pendingPayment: boolean; returnChecking?: boolean; payByCard: CardQuote | null
  wholeCancel?: { eventId: string; eventTitle: string; days: { id: string; date: string; startsAt: Date | string; status: string; movedByCoach?: boolean | null; sessionLabel?: string | null }[]; timeZone: string; coachFirst: string } | null
}) {
  const router = useRouter()
  const [wholeOpen, setWholeOpen] = useState(false)
  const [wholeDone, setWholeDone] = useState<string | null>(null)
  const checkout = useAction(openRegistrationCheckout)
  const cancel = useAction(cancelRegistration, { success: 'Cancelled' })
  const payEntryShown = held || status === 'held' || status === 'offered' || Boolean(payByCard)
  return (
    <div className="space-y-3">
      <PaymentChecking pending={(pendingPayment || returnChecking) && !payEntryShown} />
      {((status === 'held' && !held) || status === 'offered') && (
        <Button className="w-full" disabled={checkout.pending} onClick={async () => { const r = await checkout.run({ path: { registrationId }, headers: { 'X-Link-Token': token } }); if (r?.checkoutUrl) return window.location.assign(r.checkoutUrl); if (r?.repriced?.line) toast.warning(r.repriced.line, { duration: 8000 }); router.refresh() }}>
          {status === 'offered' ? 'Claim the spot and pay' : 'Pay to confirm'}
        </Button>
      )}
      {payByCard && <RegistrationPayByCard registrationId={registrationId} token={token} quote={payByCard} />}
      {wholeDone && (
        <div className="space-y-2 rounded-xl bg-red-50 p-4 text-sm text-red-900">
          <p className="font-medium">{wholeDone}</p>
        </div>
      )}
      {canCancel && !(held && status === 'held') && (
        wholeCancel && status !== 'waitlisted' ? (
          wholeOpen ? <WholeCancelFlow eventId={wholeCancel.eventId} eventTitle={wholeCancel.eventTitle} days={wholeCancel.days} timeZone={wholeCancel.timeZone} coachFirst={wholeCancel.coachFirst} token={token} onClose={() => setWholeOpen(false)} onDone={(notice) => { setWholeDone(notice); setWholeOpen(false) }} />
            : <Button variant="ghost" className="w-full text-red-700" onClick={() => setWholeOpen(true)}>Cancel sign-up</Button>
        ) : (
          <div className="rounded-xl border bg-white p-4">
            <ConfirmCancel label={status === 'waitlisted' ? CANT_MAKE_IT_COPY.leaveWaitlist : CANT_MAKE_IT_COPY.cancel} sentence={status === 'waitlisted' ? CANT_MAKE_IT_COPY.leaveFree : cancelSummary}
              pending={cancel.pending} onConfirm={async () => { if (await cancel.run({ path: { registrationId }, headers: { 'X-Link-Token': token } })) router.refresh() }} />
          </div>
        )
      )}
    </div>
  )
}

export function RegistrationPayByCard({ registrationId, token, quote }: { registrationId: string; token: string | null; quote: CardQuote }) {
  const router = useRouter()
  const pay = useAction(payRegistrationBalance)
  return (
    <div className="space-y-1">
      <Button className="w-full" variant="outline" disabled={pay.pending} onClick={async () => { const r = await pay.run({ path: { registrationId }, headers: { 'X-Link-Token': token } }); if (r?.checkoutUrl) window.location.assign(r.checkoutUrl); else if (!r) router.refresh() }}>Pay {formatMoney(quote.totalCents)} now</Button>
      <FeeNote quote={quote} />
    </div>
  )
}
