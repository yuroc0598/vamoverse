"use client"
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { CheckboxField, TextField } from '@/components/ui/field'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { completeOnboarding, suggestUsername } from '@/api/sdk.gen'
import { ME_EDIT_COPY, ONBOARDING_COPY } from '@/lib/format'
import { withPlayers } from '@/lib/navigation'
import { LevelFields, emptyLevel, levelPayload, type LevelForm } from '@/components/level-fields'

interface KidForm { displayName: string; birthDate: string; level: LevelForm; guardianConsent: boolean }

const emptyKid = (): KidForm => ({ displayName: '', birthDate: '', level: emptyLevel(), guardianConsent: false })

export function OnboardingForm({ defaultName, next }: { defaultName: string; next: string }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<{ field: string; message: string } | null>(null)
  const [name, setName] = useState(defaultName)
  const [username, setUsername] = useState('')
  const [usernameEdited, setUsernameEdited] = useState(false)
  const [adult, setAdult] = useState(false)
  const [plays, setPlays] = useState(false)
  const [level, setLevel] = useState(emptyLevel())
  const [booksForKids, setBooksForKids] = useState(false)
  const [kids, setKids] = useState<KidForm[]>([emptyKid()])
  const [coaching, setCoaching] = useState(false)
  const [hitting, setHitting] = useState(false)
  const on = (field: string) => error && (error.field === field || error.field.startsWith(`${field}.`))
  const clear = (...fields: string[]) => { if (fields.some(on)) setError(null) }
  const errorFor = (field: string) => (on(field) ? <p role="alert" className="text-sm text-red-600">{error!.message}</p> : null)
  const setKid = (i: number, patch: Partial<KidForm>) => { clear(`kids.${i}`); setKids(kids.map((k, j) => (j === i ? { ...k, ...patch } : k))) }
  useEffect(() => {
    if (error) document.querySelector('form [role=alert]')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [error])
  useEffect(() => {
    if (usernameEdited || !name.trim()) return
    let live = true
    const wait = setTimeout(() => {
      send(suggestUsername, { body: { name: name.trim() } }).then((r) => { if (live) setUsername(r.username) }).catch(() => undefined)
    }, 400)
    return () => { live = false; clearTimeout(wait) }
  }, [name, usernameEdited])
  const pick = (set: (v: boolean) => void) => (e: React.ChangeEvent<HTMLInputElement>) => { clear('picks'); set(e.target.checked) }

  return (
    <form className="space-y-5" onSubmit={async (e) => {
      e.preventDefault()
      setPending(true)
      setError(null)
      const done = await send(completeOnboarding, {
        body: {
          displayName: name, username: username.trim().replace(/^@/, '') || undefined, adult, playsTennis: plays, level: plays ? levelPayload(level) : undefined,
          booksForKids, kids: booksForKids ? kids.map((k) => ({ displayName: k.displayName, birthDate: k.birthDate, level: levelPayload(k.level), guardianConsent: k.guardianConsent })) : [],
          offersCoaching: coaching, offersHitting: hitting,
        },
      }).catch((failure: unknown) => {
        const field = failure instanceof ApiError && typeof failure.details?.field === 'string' ? failure.details.field : null
        if (field) setError({ field, message: failure instanceof Error ? failure.message.replace(/^[\w.]+: /, '') : '' })
        else toast.error(failure instanceof Error ? failure.message : 'Something went wrong.')
        return undefined
      })
      setPending(false)
      if (!done) return
      const back = withPlayers(next, done.kids.map((k) => k.id))
      router.replace(done.next === 'business' ? `/settings/business?welcome=1${back === '/today' ? '' : `&next=${encodeURIComponent(back)}`}` : back)
      router.refresh()
    }}>
      <TextField label={ONBOARDING_COPY.nameLabel} autoComplete="name" required value={name} onChange={(e) => { clear('displayName'); setName(e.target.value) }} />
      {errorFor('displayName')}
      <div className="space-y-1.5">
        <label htmlFor="onboarding-username" className="text-sm font-medium">{ME_EDIT_COPY.username}</label>
        <div className="flex items-center gap-2">
          <span className="text-lg text-muted-foreground" aria-hidden>@</span>
          <input id="onboarding-username" value={username} autoCapitalize="none" autoCorrect="off" spellCheck={false}
            onChange={(e) => { clear('username'); setUsernameEdited(true); setUsername(e.target.value) }}
            className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
        </div>
      </div>
      {errorFor('username')}
      <CheckboxField label={ONBOARDING_COPY.adult} hint={ONBOARDING_COPY.adultHint} checked={adult} onChange={(e) => { clear('adult'); setAdult(e.target.checked) }} />
      {errorFor('adult')}
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{ONBOARDING_COPY.useTitle}</legend>
        {errorFor('picks')}
        <CheckboxField label={ONBOARDING_COPY.plays} hint={ONBOARDING_COPY.playsHint} checked={plays} onChange={(e) => { clear('picks', 'level'); setPlays(e.target.checked) }} />
        {plays && <LevelFields value={level} onChange={(l) => { clear('level'); setLevel(l) }} junior={false} />}
        {errorFor('level')}
        <CheckboxField label={ONBOARDING_COPY.kids} hint={ONBOARDING_COPY.kidsHint} checked={booksForKids} onChange={(e) => { clear('picks', 'kids'); setBooksForKids(e.target.checked) }} />
        {errorFor('kids')}
        {booksForKids && (
          <div className="space-y-4">
            {kids.map((kid, i) => {
              const first = kid.displayName.trim().split(/\s+/)[0]
              return (
                <div key={i} className="space-y-3 rounded-xl border p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-medium">{ONBOARDING_COPY.childNumber.replace('{number}', String(i + 1))}</p>
                    {kids.length > 1 && <button type="button" className="text-sm text-court-500 underline" onClick={() => { clear('kids'); setKids(kids.filter((_, j) => j !== i)) }}>{ONBOARDING_COPY.removeKid}</button>}
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField label={ONBOARDING_COPY.kidName} required value={kid.displayName} onChange={(e) => setKid(i, { displayName: e.target.value })} />
                    <TextField label={ONBOARDING_COPY.kidBirth} type="date" required value={kid.birthDate} onChange={(e) => setKid(i, { birthDate: e.target.value })} />
                  </div>
                  <LevelFields value={kid.level} onChange={(l) => setKid(i, { level: l })} junior />
                  <CheckboxField label={ONBOARDING_COPY.kidConsent.replace('{name}', first || ONBOARDING_COPY.thisChild)}
                    checked={kid.guardianConsent} onChange={(e) => setKid(i, { guardianConsent: e.target.checked })} />
                  {errorFor(`kids.${i}`)}
                </div>
              )
            })}
            <Button type="button" variant="outline" onClick={() => { clear('kids'); setKids([...kids, emptyKid()]) }}>{ONBOARDING_COPY.addKid}</Button>
          </div>
        )}
        <CheckboxField label={ONBOARDING_COPY.coach} hint={ONBOARDING_COPY.coachHint} checked={coaching} onChange={pick(setCoaching)} />
        <CheckboxField label={ONBOARDING_COPY.hitting} hint={ONBOARDING_COPY.hittingHint} checked={hitting} onChange={pick(setHitting)} />
      </fieldset>
      <Button className="w-full" disabled={pending}>{pending ? ONBOARDING_COPY.saving : ONBOARDING_COPY.continue}</Button>
    </form>
  )
}
