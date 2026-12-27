"use client"
import { payWayLabel, type PayWay } from '@/lib/pay-quote'
import { PAY_COPY, formatMoney } from '@/lib/format'

export type PayChoice = PayWay | 'prepaid'

export interface PayWayChoice {
  method: PayWay
  totalCents: number
  feeCents?: number
  cardSaved?: boolean | null
}

export function PayWaysPicker({ options, prepaid, playersText, sentence, value, onChange, box }: {
  options: PayWayChoice[]
  prepaid: { label: string } | null
  playersText: string
  sentence: string | null
  value: PayChoice
  onChange: (choice: PayChoice) => void
  box?: React.ReactNode
}) {
  const picked = options.find((o) => o.method === value)
  const pickedFee = picked?.feeCents ?? 0
  const pickedTotal = picked?.totalCents ?? 0
  const wayLabel = (o: PayWayChoice) => o.method === 'card' && o.cardSaved ? PAY_COPY.savedCard : payWayLabel(o.method)
  return (
    <>
      <fieldset className="mt-4 space-y-2">
        <legend className="mb-1 text-sm font-medium">{PAY_COPY.howToPay}</legend>
        {prepaid && (
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm has-[:checked]:border-[#4F7463]">
            <input type="radio" name="pay-way" className="accent-[#4F7463]" checked={value === 'prepaid'} onChange={() => onChange('prepaid')} />
            <span className="font-medium">{prepaid.label}</span>
          </label>
        )}
        {options.map((o) => (
          <label key={o.method} className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm has-[:checked]:border-[#4F7463]">
            <input type="radio" name="pay-way" className="accent-[#4F7463]" checked={o.method === value} onChange={() => onChange(o.method)} />
            <span className="font-medium">{wayLabel(o)} · {formatMoney(o.totalCents)}</span>
          </label>
        ))}
      </fieldset>
      {box !== undefined ? box : (
      <dl className="mt-4 space-y-1 text-sm">
        <div className="flex justify-between"><dt className="text-muted-foreground">Player</dt><dd className="font-medium">{playersText}</dd></div>
        {picked && <div className="flex justify-between"><dt className="text-muted-foreground">Method</dt><dd className="font-medium">{wayLabel(picked)}</dd></div>}
        {picked?.method === 'card' && pickedFee > 0 && (
          <div className="flex justify-between"><dt className="text-muted-foreground">Card fee</dt><dd className="font-medium">{formatMoney(pickedFee)}</dd></div>
        )}
        {picked && <div className="flex justify-between"><dt className="text-muted-foreground">To pay</dt><dd className="font-medium">{formatMoney(pickedTotal)}</dd></div>}
      </dl>
      )}
      {sentence && <p className="mt-3 whitespace-pre-line text-sm text-muted-foreground">{sentence}</p>}
    </>
  )
}
