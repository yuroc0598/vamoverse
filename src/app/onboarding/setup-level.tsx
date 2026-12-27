"use client"
import { ONBOARDING_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface SetupLevelValue { kind: '' | 'beginner' | 'utr' | 'ntrp'; rating: string }

export const emptySetupLevel = (): SetupLevelValue => ({ kind: '', rating: '' })

export function setupLevelPayload(value: SetupLevelValue): { tier?: 'beginner'; utrSingles?: string; ntrp?: string } | undefined {
  const rating = value.rating.trim()
  if (value.kind === 'beginner') return { tier: 'beginner' }
  if (value.kind === 'utr' && rating) return { utrSingles: rating }
  if (value.kind === 'ntrp' && rating) return { ntrp: rating }
  return undefined
}

const PILLS: { kind: SetupLevelValue['kind']; label: string }[] = [
  { kind: 'beginner', label: C.levelBeginner },
  { kind: 'utr', label: C.levelUtr },
  { kind: 'ntrp', label: C.levelNtrp },
]

export function SetupLevel({ value, onChange }: { value: SetupLevelValue; onChange: (next: SetupLevelValue) => void }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label={C.levelTitle}>
        {PILLS.map((pill) => (
          <button key={pill.kind} type="button" aria-pressed={value.kind === pill.kind} data-log="setup.levelPill"
            onClick={() => onChange(value.kind === pill.kind ? { kind: '', rating: '' } : { kind: pill.kind, rating: '' })}
            className={cn('inline-flex min-h-11 items-center rounded-full border px-4 text-[15px] font-semibold',
              value.kind === pill.kind ? 'border-[#426D57] bg-[#426D57] text-white' : 'border-[#CCDCD3] bg-white text-[#1D2124]')}>
            {pill.label}
          </button>
        ))}
      </div>
      {(value.kind === 'utr' || value.kind === 'ntrp') && (
        <div className="space-y-1.5">
          <label htmlFor="setup-rating" className="text-sm font-medium">{C.ratingLabel}</label>
          <input id="setup-rating" value={value.rating} inputMode="decimal" autoComplete="off"
            placeholder={value.kind === 'utr' ? C.ratingUtr : C.ratingNtrp}
            onChange={(e) => onChange({ ...value, rating: e.target.value })}
            className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
          <p className="text-[13px] text-[#61686B]">{value.kind === 'utr' ? C.ratingHintUtr : C.ratingHintNtrp}</p>
        </div>
      )}
    </div>
  )
}
