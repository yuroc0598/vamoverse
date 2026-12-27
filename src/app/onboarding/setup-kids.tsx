"use client"
import { useState } from 'react'
import { ONBOARDING_COPY as C, PARENTAL_CONTROLS_COPY } from '@/lib/format'
import { duplicateKidName, kidFirstNameOf } from '@/app/(app)/settings/family/kid-values'
import { SetupLevel, emptySetupLevel, type SetupLevelValue } from './setup-level'
import { cn } from '@/lib/utils'

export interface SetupKid {
  key: number
  firstName: string
  birthYear: string
  level: SetupLevelValue
  interests: string[]
  manage: boolean
  more: boolean
}

export const emptySetupKid = (key: number): SetupKid => ({
  key, firstName: '', birthYear: '', level: emptySetupLevel(), interests: [], manage: false, more: false,
})

export const INTERESTS: { value: string; label: string }[] = [
  { value: 'lessons', label: 'Lessons' },
  { value: 'groups', label: 'Groups' },
  { value: 'hiring a paid hitter', label: 'Hiring a paid hitter' },
  { value: 'casual practice', label: 'Casual practice' },
  { value: 'camps', label: 'Camps' },
  { value: 'tournaments', label: 'Tournaments' },
]

export const birthYears = (): number[] => {
  const year = new Date().getFullYear()
  return Array.from({ length: 17 }, (_, i) => year - 1 - i)
}

export const kidAge = (birthYear: string): number | null => {
  const year = Number(birthYear)
  return birthYear && Number.isInteger(year) ? new Date().getFullYear() - year : null
}

export function kidDraftError(draft: { firstName: string; birthYear: string }, children: string[]): string | null {
  const name = draft.firstName.trim()
  if (!name) return C.kidNameError
  if (duplicateKidName(name, children.map((displayName, i) => ({ id: String(i), displayName })))) {
    return PARENTAL_CONTROLS_COPY.duplicateFirst.replace('{name}', kidFirstNameOf(name))
  }
  return draft.birthYear ? null : C.kidYearError
}

function KidCard({ kid, onChange }: { kid: SetupKid; onChange: (next: SetupKid) => void }) {
  const age = kidAge(kid.birthYear)
  const shown = kid.more ? INTERESTS : INTERESTS.slice(0, 2)
  return (
    <div className="space-y-3 rounded-xl border bg-white p-4" data-setup-kid={kid.key}>
      <p className="text-[16px] font-bold text-[#1D2124]">
        {kid.firstName || C.kidFirstName}{age !== null ? ` · ${age}` : ''}
      </p>
      <label className="flex cursor-pointer items-start gap-3 text-[15px] text-[#1D2124]">
        <input type="checkbox" checked={kid.manage} onChange={(e) => onChange({ ...kid, manage: e.target.checked })}
          className="mt-1 h-5 w-5 shrink-0 accent-[#426D57]" />
        {C.kidConsent.replace('{name}', kid.firstName || C.kidFirstName)}
      </label>
      <SetupLevel value={kid.level} onChange={(level) => onChange({ ...kid, level })} />
      <div className="flex flex-wrap gap-2" role="group" aria-label={kid.firstName || C.kidFirstName}>
        {shown.map((interest) => {
          const picked = kid.interests.includes(interest.value)
          return (
            <button key={interest.value} type="button" aria-pressed={picked} data-log="setup.interest"
              onClick={() => onChange({ ...kid, interests: picked ? kid.interests.filter((v) => v !== interest.value) : [...kid.interests, interest.value] })}
              className={cn('inline-flex min-h-11 items-center rounded-full border px-4 text-[15px] font-semibold',
                picked ? 'border-[#426D57] bg-[#426D57] text-white' : 'border-[#CCDCD3] bg-white text-[#1D2124]')}>
              {interest.label}
            </button>
          )
        })}
        <button type="button" onClick={() => onChange({ ...kid, more: !kid.more })}
          className="inline-flex min-h-11 items-center px-2 text-[15px] font-semibold text-[#426D57]">
          {kid.more ? C.lessInterests : C.moreInterests}
        </button>
      </div>
    </div>
  )
}

export function SetupKids({ kids, family, onChange }: { kids: SetupKid[]; family: string[]; onChange: (next: SetupKid[]) => void }) {
  const [draft, setDraft] = useState({ firstName: '', birthYear: '' })
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const add = () => {
    const wrong = kidDraftError(draft, [...family, ...kids.map((kid) => kid.firstName)])
    setError(wrong)
    if (wrong) return
    onChange([...kids, { ...emptySetupKid(Date.now()), firstName: draft.firstName.trim(), birthYear: draft.birthYear }])
    setDraft({ firstName: '', birthYear: '' })
    setAdding(false)
  }
  return (
    <div className="space-y-4">
      <p className="text-[15px] text-[#61686B]">{C.kidsHint}</p>
      {kids.length === 0 && !adding && <p className="text-[15px] text-[#61686B]">{C.noKids}</p>}
      {kids.map((kid) => (
        <KidCard key={kid.key} kid={kid} onChange={(next) => onChange(kids.map((k) => (k.key === kid.key ? next : k)))} />
      ))}
      {adding ? (
        <div className="space-y-3 rounded-xl border bg-white p-4">
          <div className="space-y-1.5">
            <label htmlFor="setup-kid-name" className="text-sm font-medium">{C.kidFirstName}</label>
            <input id="setup-kid-name" value={draft.firstName} autoComplete="off"
              onChange={(e) => { setError(null); setDraft({ ...draft, firstName: e.target.value }) }}
              className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="setup-kid-year" className="text-sm font-medium">{C.kidBirthYear}</label>
            <select id="setup-kid-year" value={draft.birthYear}
              onChange={(e) => { setError(null); setDraft({ ...draft, birthYear: e.target.value }) }}
              className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm">
              <option value="">{C.chooseOption}</option>
              {birthYears().map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </div>
          {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
          <button type="button" onClick={add}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#426D57] px-6 text-[15px] font-semibold text-white">{C.addButton}</button>
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)} data-log="setup.addKid"
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#CCDCD3] bg-white px-6 text-[15px] font-semibold text-[#1D2124]">
          {kids.length === 0 ? C.addKid : C.addAnotherKid}
        </button>
      )}
    </div>
  )
}
