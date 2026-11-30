import { FEE_COPY, formatMoney, MONEY_ROW_COPY, PAYMENT_PURPOSE_LABELS } from '@/lib/format'

const refundText = (total: number, fee: number) => fee
  ? MONEY_ROW_COPY.refundedWithFee.replace('{amount}', formatMoney(total)).replace('{fee}', formatMoney(fee))
  : MONEY_ROW_COPY.refunded.replace('{amount}', formatMoney(total))
import { formatDateTime } from '@/lib/time'

interface Row { id: string; purpose: string; status: string; amountCents: number; processingFeeCents: number; totalCents: number; refundedCents: number; processingFeeRefundedCents: number; createdAt: Date }

export function PaymentRows<T extends Row>({ payments, who, timeZone, side }: { payments: T[]; who: (p: T) => string; timeZone: string; side: 'coach' | 'player' }) {
  if (!payments.length) return <p className="text-sm text-muted-foreground">No payments yet.</p>
  return (
    <ul className="divide-y text-sm">
      {payments.map((p) => (
        <li key={p.id} className="flex justify-between gap-3 py-2">
          <span>
            {who(p)} · {PAYMENT_PURPOSE_LABELS[p.purpose] ?? p.purpose} · {formatDateTime(p.createdAt, timeZone)}
            {p.status === 'failed' ? ' · failed' : p.refundedCents + p.processingFeeRefundedCents ? ` · ${refundText(p.refundedCents + p.processingFeeRefundedCents, p.processingFeeRefundedCents)}` : ''}
            {p.status === 'disputed' ? ' · disputed' : ''}
            {p.processingFeeCents > 0 && (
              <span className="block text-xs text-muted-foreground">
                {side === 'player'
                  ? `${FEE_COPY.price} ${formatMoney(p.amountCents)} + ${FEE_COPY.processingFee.toLowerCase()} ${formatMoney(p.processingFeeCents)}`
                  : FEE_COPY.feeLine.replace('{fee}', formatMoney(p.processingFeeCents)) + ' (paid by the player)'}
              </span>
            )}
          </span>
          <span className="font-medium">{formatMoney(side === 'player' ? p.totalCents : p.amountCents)}</span>
        </li>
      ))}
    </ul>
  )
}
