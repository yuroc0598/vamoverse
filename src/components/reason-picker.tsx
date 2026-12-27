"use client"
import { Bandage, Briefcase, CloudRain, Landmark, MoreHorizontal, Thermometer } from 'lucide-react'
import { TextAreaField } from '@/components/ui/field'
import { CANCEL_REASON_COPY } from '@/lib/format'
import { CANCEL_REASON_VALUES, type CancelReasonValue } from '@/lib/cancel-reasons'
import { cn } from '@/lib/utils'

const REASON_ICONS = { court: Landmark, weather: CloudRain, sick: Thermometer, injury: Bandage, work: Briefcase, other: MoreHorizontal } as const

export function ReasonPicker({ value, note, error, sees, onValue, onNote }: {
  value: CancelReasonValue | ''
  note: string
  error: string | null
  sees: string
  onValue: (value: CancelReasonValue) => void
  onNote: (note: string) => void
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Reason</p>
      <div role="radiogroup" aria-label="Reason" className="grid gap-2 sm:grid-cols-2">
        {CANCEL_REASON_VALUES.map((v) => {
          const Icon = REASON_ICONS[v]
          const on = value === v
          return (
            <button key={v} type="button" role="radio" aria-checked={on} onClick={() => onValue(v)}
              className={cn('flex h-11 items-center gap-2 rounded-lg border bg-white px-3 text-sm', on && 'border-clay-500 ring-1 ring-clay-500')}>
              <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
              {CANCEL_REASON_COPY.options[v]}
            </button>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">{sees}</p>
      {value && <TextAreaField label={CANCEL_REASON_COPY.noteLabel} value={note} onChange={(e) => onNote(e.target.value)} />}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
