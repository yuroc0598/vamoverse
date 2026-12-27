'use client'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { EpButton } from '@/components/emerald/controls'
import { removeJunior, updatePlayer } from '@/api/sdk.gen'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { KID_COPY, PARENTAL_CONTROLS_COPY as C } from '@/lib/format'
import { KidDialog } from './kid-dialog'
import { KidPhotoSheet } from './kid-photo-sheet'
import { ParentalCard, ParentalError, PARENTAL_FIELD_INPUT, PARENTAL_FIELD_LABEL, PARENTAL_ROW_DIVIDER } from './parental-chrome'
import { duplicateKidName, juniorOpenRequests, kidFirstNameOf, kidLevelText, kidYearOf, type Junior } from './kid-values'

interface KidName { id: string; displayName: string }
type RemoveDialog = { kind: 'confirm' } | { kind: 'refused'; count: number } | { kind: 'settling' } | null

const GENDERS = [{ value: '', label: 'Prefer not to say' }, { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'nonbinary', label: 'Non-binary' }]

export function KidEditor({ kid, siblings, years, onBack, onRemoved, onOpenLevel }: { kid: Junior; siblings: KidName[]; years: number[]; onBack: () => void; onRemoved: () => void; onOpenLevel: () => void }) {
  const router = useRouter()
  const first = kidFirstNameOf(kid.displayName)
  const startYear = kidYearOf(kid)
  const [name, setName] = useState(kid.displayName)
  const [year, setYear] = useState(startYear == null ? '' : String(startYear))
  const [gender, setGender] = useState(kid.gender ?? '')
  const [nameError, setNameError] = useState<string | null>(null)
  const [yearError, setYearError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [dialog, setDialog] = useState<RemoveDialog>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const yearRef = useRef<HTMLSelectElement>(null)

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) return
    const clean = name.trim()
    const found = duplicateKidName(clean, siblings, kid.id)
    const badName = !clean ? C.nameMissing : found === 'exact' ? C.duplicateExact : found === 'first' ? C.duplicateFirst.replace('{name}', kidFirstNameOf(clean)) : null
    const badYear = !year ? C.yearMissing : null
    setNameError(badName)
    setYearError(badYear)
    if (badName || badYear) {
      const target = badName ? nameRef.current : yearRef.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'center' })
      return
    }
    setSaving(true)
    try {
      const body: { displayName?: string; birthDate?: string; gender?: 'male' | 'female' | 'nonbinary' | null } = {}
      if (clean !== kid.displayName) body.displayName = clean
      if (Number(year) !== startYear) body.birthDate = `${year}-12-31`
      if (gender !== (kid.gender ?? '')) body.gender = (gender || null) as 'male' | 'female' | 'nonbinary' | null
      if (Object.keys(body).length) await send(updatePlayer, { path: { playerId: kid.id }, body })
      toast.success(C.saved)
      onBack()
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.reason === 'junior_duplicate_name') {
        setNameError(C.duplicateFirst.replace('{name}', kidFirstNameOf(clean)))
        nameRef.current?.focus({ preventScroll: true })
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setSaving(false)
    }
  }

  const askRemove = () => {
    if (kid.upcomingCount > 0) return setDialog({ kind: 'refused', count: kid.upcomingCount })
    if (kid.settling) return setDialog({ kind: 'settling' })
    setDialog({ kind: 'confirm' })
  }

  const remove = async () => {
    if (removing) return
    setRemoving(true)
    try {
      await send(removeJunior, { path: { playerId: kid.id } })
      setDialog(null)
      toast.success(C.removed.replace('{name}', first))
      onRemoved()
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.reason === 'kid_has_upcoming') {
        const count = typeof error.details?.upcomingCount === 'number' && error.details.upcomingCount > 0 ? error.details.upcomingCount : Math.max(kid.upcomingCount, 1)
        setDialog({ kind: 'refused', count })
      } else if (error instanceof ApiError && error.reason === 'kid_payments_settling') {
        setDialog({ kind: 'settling' })
      } else {
        setDialog(null)
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setRemoving(false)
    }
  }

  const refusedBody = (count: number) => C.hasUpcoming.replace('{name}', first).replace('{n}', String(count)).replace('{s}', count === 1 ? '' : 's')
  const openRequests = juniorOpenRequests(kid)
  const confirmBody = openRequests.length === 0 ? C.removeBody.replaceAll('{name}', first)
    : openRequests.length === 1
      ? `${C.removeBody.replaceAll('{name}', first)} ${C.removeOpenOne.replace('{coach}', kidFirstNameOf(openRequests[0].coachName))}`
      : `${C.removeBody.replaceAll('{name}', first)} ${C.removeOpenMany.replace('{n}', String(openRequests.length))}`

  return (
    <>
      <div className="flex justify-center">
        <KidPhotoSheet kidId={kid.id} first={first} photoUrl={kid.photoUrl} coaches={(kid.coaches ?? []).map((coach) => coach.name)} />
      </div>
      <form noValidate onSubmit={(event) => void save(event)}>
        <ParentalCard label={kid.displayName}>
          <div className={PARENTAL_ROW_DIVIDER}>
            <label className={PARENTAL_FIELD_LABEL} htmlFor={`parental-kid-name-${kid.id}`}>{C.name}</label>
            <input id={`parental-kid-name-${kid.id}`} ref={nameRef} value={name} maxLength={40} autoComplete="off"
              aria-invalid={Boolean(nameError)} aria-describedby={nameError ? `parental-kid-name-error-${kid.id}` : undefined}
              onChange={(event) => { setName(event.target.value); if (nameError) setNameError(null) }}
              className={PARENTAL_FIELD_INPUT} />
            <ParentalError id={`parental-kid-name-error-${kid.id}`} message={nameError} />
          </div>
          <div className={PARENTAL_ROW_DIVIDER}>
            <label className={PARENTAL_FIELD_LABEL} htmlFor={`parental-kid-year-${kid.id}`}>{C.birthYear}</label>
            <select id={`parental-kid-year-${kid.id}`} ref={yearRef} value={year}
              aria-invalid={Boolean(yearError)} aria-describedby={yearError ? `parental-kid-year-error-${kid.id}` : undefined}
              onChange={(event) => { setYear(event.target.value); if (yearError) setYearError(null) }}
              className={PARENTAL_FIELD_INPUT}>
              <option value="">{C.choose}</option>
              {years.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
            <ParentalError id={`parental-kid-year-error-${kid.id}`} message={yearError} />
          </div>
          <div className={PARENTAL_ROW_DIVIDER}>
            <button type="button" data-log="family.level" onClick={onOpenLevel}
              className="flex w-full items-center gap-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green">
              <span className="min-w-0 flex-1">
                <span className={PARENTAL_FIELD_LABEL}>{C.level}</span>
                <span className="block text-[17px] text-[#1D2124]">{kidLevelText(kid)}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-[#B9BFC2]" aria-hidden />
            </button>
          </div>
          <div className={PARENTAL_ROW_DIVIDER}>
            <label className={PARENTAL_FIELD_LABEL} htmlFor={`parental-kid-gender-${kid.id}`}>{C.gender}</label>
            <select id={`parental-kid-gender-${kid.id}`} value={gender} onChange={(event) => setGender(event.target.value)} className={PARENTAL_FIELD_INPUT}>
              {GENDERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </div>
          <div className="py-3">
            <EpButton type="submit" surface="sheet" variant="primary" size="auth" disabled={saving} className="w-full bg-[#4F7463]">{saving ? 'Saving…' : C.save}</EpButton>
          </div>
        </ParentalCard>
      </form>
      <ParentalCard>
        <button type="button" data-log="family.removeKid" onClick={askRemove}
          className="w-full py-3 text-center text-[17px] font-semibold text-[#A3262B] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green">
          {C.remove.replace('{name}', first)}
        </button>
      </ParentalCard>
      {dialog?.kind === 'confirm' && (
        <KidDialog title={C.removeTitle.replace('{name}', first)} body={confirmBody} onClose={() => setDialog(null)} buttons={[
          { label: C.removeConfirm, kind: 'danger', onClick: () => void remove() },
          { label: C.back, kind: 'plain', onClick: () => setDialog(null) },
        ]} />
      )}
      {dialog?.kind === 'refused' && (
        <KidDialog title={C.cantRemoveTitle.replace('{name}', first)} body={refusedBody(dialog.count)} onClose={() => setDialog(null)} buttons={[
          { label: C.viewBookings.replace('{name}', first), kind: 'primary', onClick: () => router.push(`/calendar?who=${encodeURIComponent(first)}`) },
          { label: C.ok, kind: 'plain', onClick: () => setDialog(null) },
        ]} />
      )}
      {dialog?.kind === 'settling' && (
        <KidDialog title={C.cantRemoveTitle.replace('{name}', first)} body={KID_COPY.settling} onClose={() => setDialog(null)} buttons={[
          { label: C.ok, kind: 'plain', onClick: () => setDialog(null) },
        ]} />
      )}
    </>
  )
}
