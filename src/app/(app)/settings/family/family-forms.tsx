"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { CheckboxField, SelectField, TextField } from '@/components/ui/field'
import { useCommand } from '@/lib/client/api'
import { LevelFields, emptyLevel, levelPayload } from '@/components/level-fields'
import { ONBOARDING_COPY } from '@/lib/format'
import { withPlayers } from '@/lib/navigation'
import { ask } from '@/lib/client/ask'

const EMPTY = { displayName: '', birthDate: '', gender: '', consent: false }

export function AddJuniorForm({ next = null }: { next?: string | null }) {
  const router = useRouter()
  const add = useCommand('family.addJunior', { success: 'Junior added' })
  const [form, setForm] = useState(EMPTY)
  const [level, setLevel] = useState(emptyLevel())
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      const junior = await add.run({
        displayName: form.displayName, birthDate: form.birthDate,
        gender: (form.gender || null) as 'male' | 'female' | 'nonbinary' | null,
        guardianConsent: form.consent as true, level: levelPayload(level),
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
      <Button disabled={add.pending}>{add.pending ? 'Adding…' : 'Add junior'}</Button>
    </form>
  )
}

export function RemoveJuniorButton({ playerId, name }: { playerId: string; name: string }) {
  const router = useRouter()
  const remove = useCommand('family.removeJunior', { success: `${name} removed` })
  return (
    <Button variant="ghost" size="sm" disabled={remove.pending} onClick={async () => {
      if (!await ask(`Remove ${name} and delete their data?`)) return
      if (await remove.run({ playerId })) router.refresh()
    }}>Remove</Button>
  )
}
