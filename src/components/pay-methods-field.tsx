"use client"
import { CheckboxField, SelectField } from '@/components/ui/field'
import { CARD_TIMING_LABELS, PAY_METHOD_LABELS } from '@/lib/format'
import { CARD_TIMINGS, PAY_METHODS, type OfferingCardTiming as CardTiming, type PayMethod } from '@/lib/pay-methods'
import type { PayHow } from '@/api/types.gen'

export function PayMethodsField({ choices, methods, onMethods, cardTiming, onCardTiming, atBookingLabel, afterSessionLabel }: {
  choices: PayHow['methodChoices']; methods: PayMethod[]; onMethods: (m: PayMethod[]) => void
  cardTiming?: CardTiming; onCardTiming?: (t: CardTiming) => void; atBookingLabel?: string; afterSessionLabel?: string
}) {
  const toggle = (m: PayMethod, on: boolean) => onMethods(PAY_METHODS.filter((x) => (x === m ? on : methods.includes(x))))
  return (
    <div className="space-y-3">
      <div className="text-sm font-medium">How players can pay</div>
      {choices.map((c) => (
        <CheckboxField key={c.value} label={PAY_METHOD_LABELS[c.value]} hint={c.allowed ? undefined : c.message ?? undefined}
          checked={methods.includes(c.value)} disabled={!c.allowed && !methods.includes(c.value)} onChange={(e) => toggle(c.value, e.target.checked)} />
      ))}
      {methods.includes('card') && cardTiming && onCardTiming && (
        <SelectField label="Card is charged" value={cardTiming} onChange={(e) => onCardTiming(e.target.value as CardTiming)}
          options={CARD_TIMINGS.map((t) => ({ value: t, label: t === 'at_booking' && atBookingLabel ? atBookingLabel : t === 'after_session' && afterSessionLabel ? afterSessionLabel : CARD_TIMING_LABELS[t] }))} />
      )}
    </div>
  )
}
