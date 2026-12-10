"use client"
import { AGE_RANGE_MAX, AGE_RANGE_MIN, ageRangeLabel } from '@/lib/age-range'

export function AgeRangeField({ label, hint, min, max, onChange }: {
  label: string; hint?: string; min: number; max: number
  onChange: (min: number, max: number) => void
}) {
  const pct = (v: number) => ((v - AGE_RANGE_MIN) / (AGE_RANGE_MAX - AGE_RANGE_MIN)) * 100
  const move = (which: 'lo' | 'hi', value: number) => {
    const v = Math.max(AGE_RANGE_MIN, Math.min(AGE_RANGE_MAX, Math.round(value)))
    if (which === 'lo') onChange(Math.min(v, max), max)
    else onChange(min, Math.max(v, min))
  }
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-medium">{label}</legend>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      <p className="text-sm font-bold" aria-live="polite">{ageRangeLabel(min, max)}</p>
      <div className="relative mx-3 h-11" role="group" aria-label={label}>
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[#6F9986]" aria-hidden="true" />
        <div className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[#4F7463]" aria-hidden="true"
          style={{ left: `${pct(min)}%`, width: `${pct(max) - pct(min)}%` }} />
        <input type="range" aria-label="Minimum age" min={AGE_RANGE_MIN} max={AGE_RANGE_MAX} step={1} value={min}
          onChange={(e) => move('lo', Number(e.target.value))}
          className="absolute inset-x-[-12px] top-0 h-11 w-[calc(100%+24px)] cursor-grab appearance-none bg-transparent" />
        <input type="range" aria-label="Maximum age" min={AGE_RANGE_MIN} max={AGE_RANGE_MAX} step={1} value={max}
          onChange={(e) => move('hi', Number(e.target.value))}
          className="absolute inset-x-[-12px] top-0 h-11 w-[calc(100%+24px)] cursor-grab appearance-none bg-transparent" />
      </div>
      <div className="mx-3 flex justify-between text-xs text-muted-foreground" aria-hidden="true">
        <span>{AGE_RANGE_MIN}</span><span>18+</span>
      </div>
    </fieldset>
  )
}
