"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckboxField, SelectField, TextField } from '@/components/ui/field'
import { ApiError } from '@/lib/api'
import { send, useAction } from '@/lib/client/actions'
import { addJunior, removeJunior } from '@/api/sdk.gen'
import { choose } from '@/lib/client/choose'
import { toast } from 'sonner'
import { LevelFields, emptyLevel, levelPayload } from '@/components/level-fields'
import { KID_COPY, ONBOARDING_COPY, REMOVE_KID_COPY } from '@/lib/format'
import { withPlayers } from '@/lib/navigation'
import { ask } from '@/lib/client/ask'
import { R4_PRIMARY } from '@/components/r4-buttons'

const EMPTY = { displayName: '', birthDate: '', gender: '', consent: false }

export function AddJuniorForm({ next = null }: { next?: string | null }) {
  const router = useRouter()
  const add = useAction(addJunior, { success: 'Junior added' })
  const [form, setForm] = useState(EMPTY)
  const [level, setLevel] = useState(emptyLevel())
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      const junior = await add.run({
        body: {
          displayName: form.displayName, birthDate: form.birthDate,
          gender: (form.gender || null) as 'male' | 'female' | 'nonbinary' | null,
          guardianConsent: form.consent as true, level: levelPayload(level),
        },
      })
      if (!junior) return
      if (next) return router.push(withPlayers(next, [junior.id]))
      setForm(EMPTY)
      setLevel(emptyLevel())
      router.refresh()
    }}>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField label="Junior’s name" required value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
        <TextField label="Birth date" type="date" required value={form.birthDate} onChange={(e) => setForm({ ...form, birthDate: e.target.value })} />
        <SelectField label="Gender" value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}
          options={[{ value: '', label: 'Prefer not to say' }, { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'nonbinary', label: 'Non-binary' }]} />
      </div>
      <LevelFields value={level} onChange={setLevel} junior />
      <div className="rounded-xl bg-gray-50 p-4 text-sm">
        <CheckboxField required checked={form.consent} onChange={(e) => setForm({ ...form, consent: e.target.checked })}
          label={ONBOARDING_COPY.kidConsent.replace('{name}', form.displayName.trim().split(/\s+/)[0] || ONBOARDING_COPY.thisChild)} />
      </div>
      <Button className={R4_PRIMARY} disabled={add.pending}>{add.pending ? 'Adding…' : 'Add junior'}</Button>
    </form>
  )
}

export function RemoveJuniorButton({ playerId, name, upcomingCount, settling }: { playerId: string; name: string; upcomingCount: number; settling: boolean }) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const first = name.trim().split(/\s+/)[0]
  const refuse = (title: string, message: string) => choose(message, { ok: REMOVE_KID_COPY.ok }, ['ok'], title)
  return (
    <Button variant="ghost" size="sm" className="h-11 text-red-700" disabled={pending} data-log="family.removeKid" onClick={async () => {
      if (upcomingCount > 0) {
        const message = upcomingCount === 1 ? KID_COPY.hasUpcomingOne.replace('{name}', first) : KID_COPY.hasUpcomingMany.replace('{name}', first).replace('{n}', String(upcomingCount))
        await refuse(KID_COPY.cantRemoveTitle.replace('{name}', first), message)
        return
      }
      if (settling) {
        await refuse(KID_COPY.cantRemoveTitle.replace('{name}', first), KID_COPY.settling)
        return
      }
      if (!await ask(REMOVE_KID_COPY.confirm.replaceAll('{name}', first), REMOVE_KID_COPY.remove)) return
      setPending(true)
      try {
        await send(removeJunior, { path: { playerId } })
        toast.success(REMOVE_KID_COPY.removed.replace('{name}', first))
        router.refresh()
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Something went wrong.'
        if (error instanceof ApiError && (error.reason === 'kid_has_upcoming' || error.reason === 'kid_payments_settling')) await refuse(String(error.details?.title ?? ''), message)
        else toast.error(message)
      } finally {
        setPending(false)
      }
    }}>{REMOVE_KID_COPY.remove}</Button>
  )
}
