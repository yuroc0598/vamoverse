"use client"
import { useState } from 'react'
import { SelectField, TextField } from '@/components/ui/field'
import { JUNIOR_TIERS, LEVEL_FIELDS_COPY, TIERS, TIER_LABELS, type Tier } from '@/lib/format'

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
  const [ratingsOpen, setRatingsOpen] = useState(() => !junior || hasRating(value) || Boolean(value.utrProfileId))
  const picker = !hasRating(value) && (
    <SelectField label={junior ? LEVEL_FIELDS_COPY.kidLevel : LEVEL_FIELDS_COPY.adultLevel} value={value.tier} onChange={set('tier')}
      options={[{ value: '', label: LEVEL_FIELDS_COPY.choose }, ...tiers.map((t) => ({ value: t, label: TIER_LABELS[t] }))]} />
  )
  const ratings = (
    <>
      <TextField label="NTRP" inputMode="decimal" placeholder="e.g. 3.5" value={value.ntrp} onChange={set('ntrp')} />
      <TextField label="UTR singles" inputMode="decimal" value={value.utrSingles} onChange={set('utrSingles')} />
      <TextField label="UTR doubles" inputMode="decimal" value={value.utrDoubles} onChange={set('utrDoubles')} />
      <TextField label="WTN" inputMode="decimal" value={value.wtn} onChange={set('wtn')} />
      <TextField label="UTR profile number" hint="The number at the end of the UTR profile link. Shown as “UTR profile linked”."
        inputMode="numeric" value={value.utrProfileId} onChange={set('utrProfileId')} />
    </>
  )
  if (!junior) return <div className="grid gap-4 sm:grid-cols-2">{ratings}{picker}</div>
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {picker}
      {ratingsOpen ? ratings : (
        <button type="button" className="flex min-h-11 items-center self-end text-left text-sm font-medium text-court-500 underline sm:col-span-2" onClick={() => setRatingsOpen(true)}>{LEVEL_FIELDS_COPY.addRating}</button>
      )}
    </div>
  )
}
