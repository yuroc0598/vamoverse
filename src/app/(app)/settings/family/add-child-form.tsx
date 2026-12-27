'use client'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { EpButton } from '@/components/emerald/controls'
import { addJunior } from '@/api/sdk.gen'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { PARENTAL_CONTROLS_COPY as C } from '@/lib/format'
import { withPlayers } from '@/lib/navigation'
import { ManageSwitch, ParentalCard, ParentalError, PARENTAL_FIELD_INPUT, PARENTAL_FIELD_LABEL, PARENTAL_ROW_DIVIDER } from './parental-chrome'
import { duplicateKidName, kidFirstNameOf } from './kid-values'

interface KidName { id: string; displayName: string }
interface KidErrors { name?: string; year?: string; consent?: string }

export function AddChildForm({ kids, years, next, onDone }: { kids: KidName[]; years: number[]; next: string | null; onDone: () => void }) {
  const router = useRouter()
  const [name, setName] = useState('')
  const [year, setYear] = useState('')
  const [consent, setConsent] = useState(false)
  const [errors, setErrors] = useState<KidErrors>({})
  const [pending, setPending] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const yearRef = useRef<HTMLSelectElement>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (pending) return
    const clean = name.trim()
    const found = duplicateKidName(clean, kids)
    const nextErrors: KidErrors = {
      name: !clean ? C.nameMissing : found === 'exact' ? C.duplicateExact : found === 'first' ? C.duplicateFirst.replace('{name}', kidFirstNameOf(clean)) : undefined,
      year: !year ? C.yearMissing : undefined,
      consent: !consent ? C.switchMissing : undefined,
    }
    setErrors(nextErrors)
    const firstBad = nextErrors.name ? nameRef.current : nextErrors.year ? yearRef.current : null
    if (firstBad) {
      firstBad.focus({ preventScroll: true })
      firstBad.scrollIntoView({ block: 'center' })
    }
    if (nextErrors.name || nextErrors.year || nextErrors.consent) return
    setPending(true)
    try {
      const junior = await send(addJunior, { body: { displayName: clean, birthYear: Number(year), guardianConsent: true } })
      toast.success(C.added.replace('{name}', kidFirstNameOf(junior.displayName)))
      if (next) router.push(withPlayers(next, [junior.id]))
      else onDone()
      router.refresh()
    } catch (error) {
      if (error instanceof ApiError && error.reason === 'junior_duplicate_name') {
        setErrors({ name: C.duplicateFirst.replace('{name}', kidFirstNameOf(clean)) })
        nameRef.current?.focus({ preventScroll: true })
      } else {
        toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)}>
      <ParentalCard label={C.addChild}>
        <div className={PARENTAL_ROW_DIVIDER}>
          <label className={PARENTAL_FIELD_LABEL} htmlFor="parental-kid-name">{C.name}</label>
          <input id="parental-kid-name" ref={nameRef} value={name} maxLength={40} autoComplete="off"
            aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'parental-kid-name-error' : undefined}
            onChange={(event) => { setName(event.target.value); if (errors.name) setErrors({ ...errors, name: undefined }) }}
            className={PARENTAL_FIELD_INPUT} />
          <ParentalError id="parental-kid-name-error" message={errors.name ?? null} />
        </div>
        <div className={PARENTAL_ROW_DIVIDER}>
          <label className={PARENTAL_FIELD_LABEL} htmlFor="parental-kid-year">{C.birthYear}</label>
          <select id="parental-kid-year" ref={yearRef} value={year}
            aria-invalid={Boolean(errors.year)} aria-describedby={errors.year ? 'parental-kid-year-error' : undefined}
            onChange={(event) => { setYear(event.target.value); if (errors.year) setErrors({ ...errors, year: undefined }) }}
            className={PARENTAL_FIELD_INPUT}>
            <option value="">{C.choose}</option>
            {years.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          <ParentalError id="parental-kid-year-error" message={errors.year ?? null} />
        </div>
        <div className={PARENTAL_ROW_DIVIDER}>
          <ManageSwitch label={C.manage} checked={consent} invalid={Boolean(errors.consent)} describedBy={errors.consent ? 'parental-kid-consent-error' : undefined}
            onChange={(checked) => { setConsent(checked); if (errors.consent) setErrors({ ...errors, consent: undefined }) }} />
          <ParentalError id="parental-kid-consent-error" message={errors.consent ?? null} />
        </div>
        <div className="py-3">
          <EpButton type="submit" surface="sheet" variant="primary" size="auth" disabled={pending} className="w-full bg-[#4F7463]">{pending ? 'Adding…' : C.continue}</EpButton>
        </div>
      </ParentalCard>
    </form>
  )
}
