import { PAY_COPY } from '@/lib/format'
export function PaymentChecking({ pending }: { pending: boolean }) {
  if (!pending) return null
  return (
    <p role="status" className="rounded-xl bg-gray-100 p-4 text-sm">
      <strong className="font-semibold">{PAY_COPY.checkingPayment}</strong><br />{PAY_COPY.checkingPaymentHelp}
    </p>
  )
}
