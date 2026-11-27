"use client"
import { SelectField, TextField } from '@/components/ui/field'
import { JUNIOR_TIERS, TIERS, TIER_LABELS, type Tier } from '@/lib/format'

export interface LevelForm { ntrp: string; utrSingles: string; utrDoubles: string; wtn: string; utrProfileId: string; tier: string }

export const emptyLevel = (p?: { ntrp?: number | null; utrSingles?: number | null; utrDoubles?: number | null; wtn?: number | null; utrProfileId?: string | null; tier?: Tier | null }): LevelForm => ({
  ntrp: p?.ntrp?.toString() ?? '', utrSingles: p?.utrSingles?.toString() ?? '', utrDoubles: p?.utrDoubles?.toString() ?? '',
  wtn: p?.wtn?.toString() ?? '', utrProfileId: p?.utrProfileId ?? '', tier: p?.tier ?? '',
})

const hasRating = (f: LevelForm) => [f.ntrp, f.utrSingles, f.utrDoubles, f.wtn].some((v) => v.trim() !== '')

export function levelPayload(f: LevelForm) {
  return {
    ntrp: f.ntrp, utrSingles: f.utrSingles, utrDoubles: f.utrDoubles, wtn: f.wtn, utrProfileId: f.utrProfileId.trim() || null,
    tier: hasRating(f) ? null : ((f.tier || null) as Tier | null),
  }
}

export function LevelFields({ value, onChange, junior }: { value: LevelForm; onChange: (next: LevelForm) => void; junior: boolean }) {
  const set = (key: keyof LevelForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...value, [key]: e.target.value })
  const tiers = TIERS.filter((t) => junior || !JUNIOR_TIERS.includes(t))
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField label="NTRP (optional)" inputMode="decimal" placeholder="e.g. 3.5" value={value.ntrp} onChange={set('ntrp')} />
      <TextField label="UTR singles (optional)" inputMode="decimal" value={value.utrSingles} onChange={set('utrSingles')} />
      <TextField label="UTR doubles (optional)" inputMode="decimal" value={value.utrDoubles} onChange={set('utrDoubles')} />
      <TextField label="WTN (optional)" inputMode="decimal" value={value.wtn} onChange={set('wtn')} />
      <TextField label="UTR profile number (optional)" hint="The number at the end of the UTR profile link. Shown as “UTR profile linked”."
        inputMode="numeric" value={value.utrProfileId} onChange={set('utrProfileId')} />
      {!hasRating(value) && (
        <SelectField label="No rating? Pick a level" value={value.tier} onChange={set('tier')}
          options={[{ value: '', label: 'Choose a level' }, ...tiers.map((t) => ({ value: t, label: TIER_LABELS[t] }))]} />
      )}
    </div>
  )
}
