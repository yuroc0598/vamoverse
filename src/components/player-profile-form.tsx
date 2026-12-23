"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { SelectField, TextField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { updatePlayer } from '@/api/sdk.gen'
import { LevelFields, emptyLevel, levelPayload } from './level-fields'
import type { Player } from '@/api/types.gen'
import { withPlayers } from '@/lib/navigation'
import { R4_PRIMARY } from '@/components/r4-buttons'

export function PlayerProfileForm({ player, showName = false, next = null }: { player: Player; showName?: boolean; next?: string | null }) {
  const router = useRouter()
  const save = useAction(updatePlayer, { success: 'Profile saved' })
  const [form, setForm] = useState({
    displayName: player.displayName,
    birthDate: player.birthDate ?? '',
    gender: player.gender ?? '',
  })
  const [level, setLevel] = useState(emptyLevel(player))
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.value })
  const isJunior = Boolean(player.guardianUserId)

  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault()
      const result = await save.run({
        path: { playerId: player.id },
        body: {
          displayName: showName ? form.displayName : undefined,
          birthDate: isJunior ? form.birthDate : undefined,
          gender: (form.gender || null) as Player['gender'],
          ...levelPayload(level),
        },
      })
      if (!result) return
      if (next) router.push(withPlayers(next, [player.id]))
      else router.refresh()
    }}>
      <div className="grid gap-4 sm:grid-cols-2">
        {showName && <TextField label="Name" required value={form.displayName} onChange={set('displayName')} />}
        {isJunior && <TextField label="Birth date" type="date" required value={form.birthDate} onChange={set('birthDate')} />}
        <SelectField label="Gender" hint="Only used for men’s, women’s, and mixed lessons." value={form.gender} onChange={set('gender')}
          options={[{ value: '', label: 'Prefer not to say' }, { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'nonbinary', label: 'Non-binary' }]} />
      </div>
      <LevelFields value={level} onChange={setLevel} junior={isJunior} />
      <p className="text-xs text-muted-foreground">Ratings are self-reported. Players need a rating, or a level if they have none. Coaches can always approve players outside a lesson’s level range.</p>
      <Button className={R4_PRIMARY} disabled={save.pending}>{save.pending ? 'Saving…' : 'Save'}</Button>
    </form>
  )
}
