"use client"
import { CARD_TIMING_LABELS, FEE_COPY, PAY_METHOD_LABELS, formatMoney } from '@/lib/format'
import type { PayMethod } from '@/lib/pay-methods'
import type { PayOption } from '@/server/modules/payments/payhow'

export function feeText(o: Pick<PayOption, 'processingFeeCents'>): string {
  return o.processingFeeCents ? FEE_COPY.feeLine.replace('{fee}', formatMoney(o.processingFeeCents)) : FEE_COPY.noFee
}

export function PayOptionPicker({ options, value, onChange, name, title = 'How you’ll pay' }: { options: (PayOption & { timingText?: string })[]; value: PayMethod | null; onChange: (m: PayMethod) => void; name: string; title?: string }) {
  if (options.length < 2) return null
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium">{title}</legend>
      {options.map((o) => (
        <label key={o.method} className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm has-[:checked]:border-clay-500">
          <input type="radio" name={name} className="mt-1 accent-clay-500" checked={value === o.method} onChange={() => onChange(o.method)} />
          <span>
            <span className="font-medium">{PAY_METHOD_LABELS[o.method]}</span>
            <span className="block text-xs text-muted-foreground">
              {o.timingText ? `${o.timingText} · ` : o.cardTiming === 'after_session' || o.cardTiming === 'day_before' ? `${CARD_TIMING_LABELS[o.cardTiming]} · ` : ''}{feeText(o)}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
