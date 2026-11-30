"use client"
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { useCommand } from '@/lib/client/api'
import { formatMoney } from '@/lib/format'
import type { CardQuote } from '@/lib/fees'
import { FeeNote } from '@/components/fee-note'

export function RegistrationActions({ registrationId, token, status, cancelSummary, canCancel, payByCard, held = false }: {
  registrationId: string; token: string | null; status: string; cancelSummary: string | null; canCancel: boolean; held?: boolean; pendingPayment: boolean; payByCard: CardQuote | null
}) {
  const router = useRouter()
  const checkout = useCommand('events.checkout')
  const cancel = useCommand('events.cancelRegistration', { success: 'Cancelled' })
  return (
    <div className="space-y-3">
      {((status === 'held' && !held) || status === 'offered') && (
        <Button className="w-full" disabled={checkout.pending} onClick={async () => { const r = await checkout.run({ registrationId, token }); if (r) window.location.assign(r.checkoutUrl) }}>
          {status === 'offered' ? 'Claim the spot and pay' : 'Pay to confirm'}
        </Button>
      )}
      {payByCard && <RegistrationPayByCard registrationId={registrationId} token={token} quote={payByCard} />}
      {canCancel && (
        <div className="rounded-xl border bg-white p-4">
          <p className="mb-3 text-sm text-muted-foreground">{cancelSummary}</p>
          <Button variant="outline" className="w-full" disabled={cancel.pending} onClick={async () => {
            if (window.confirm(`Cancel this sign-up? ${cancelSummary ?? ''}`) && (await cancel.run({ registrationId, token }))) router.refresh()
          }}>{status === 'waitlisted' ? 'Leave the waitlist' : 'Cancel sign-up'}</Button>
        </div>
      )}
    </div>
  )
}

export function RegistrationPayByCard({ registrationId, token, quote }: { registrationId: string; token: string | null; quote: CardQuote }) {
  const pay = useCommand('events.payBalance')
  return (
    <div className="space-y-1">
      <Button className="w-full" variant="outline" disabled={pay.pending} onClick={async () => { const r = await pay.run({ registrationId, token }); if (r) window.location.assign(r.checkoutUrl) }}>Pay {formatMoney(quote.totalCents)} now</Button>
      <FeeNote quote={quote} />
    </div>
  )
}
