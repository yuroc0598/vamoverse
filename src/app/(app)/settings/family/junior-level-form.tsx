'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { LevelFields, emptyLevel, levelPayload, type LevelForm } from '@/components/level-fields'
import { SelectField } from '@/components/ui/field'
import { send } from '@/lib/client/actions'
import { listPlayers, updatePlayer } from '@/api/sdk.gen'
import type { FamilyPlayer } from '@/api/types.gen'
import { classifyWrite } from '@/lib/client/autosave-failure'
import { playerDraftKey, playerDraftPatch, type PlayerDraft } from '@/lib/player-draft'
import { AutosaveStatus, useAutosave } from '../autosave'

const GENDERS = [{ value: '', label: 'Prefer not to say' }, { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'nonbinary', label: 'Non-binary' }]

export function JuniorLevelForm({ player }: { player: FamilyPlayer }) {
  const router = useRouter()
  const [initial] = useState<PlayerDraft>(() => ({ gender: player.gender ?? '', level: emptyLevel(player) }))
  const form = useAutosave<PlayerDraft>({
    initial,
    equal: (left, right) => playerDraftKey(left) === playerDraftKey(right),
    classify: classifyWrite,
    persist: async (draft, confirmed) => {
      const patch = playerDraftPatch(confirmed, draft, levelPayload)
      await send(updatePlayer, { path: { playerId: player.id }, body: patch })
      router.refresh()
    },
    reconcile: async () => {
      const mine = (await send(listPlayers, {})).items.find((p) => p.id === player.id)
      if (!mine) throw new Error('player not found')
      return { gender: mine.gender ?? '', level: emptyLevel(mine) }
    },
  })
  const draft = form.view.value
  return (
    <div className="space-y-4"
      onChange={(event) => { if ((event.target as HTMLElement).tagName === 'SELECT') void form.commit() }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) void form.commit() }}
      onKeyDown={(event) => { if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') { event.preventDefault(); void form.commit() } }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Gender" hint="Only used for men’s, women’s, and mixed lessons." value={draft.gender} onChange={(event) => form.edit({ ...draft, gender: event.target.value })} options={GENDERS} />
      </div>
      <LevelFields value={draft.level} onChange={(level: LevelForm) => form.edit({ ...draft, level })} junior />
      <p className="text-xs text-muted-foreground">Ratings are self-reported. Players need a rating, or a level if they have none. Coaches can always approve players outside a lesson’s level range.</p>
      <AutosaveStatus view={form.view} onCheck={() => void form.check()} />
    </div>
  )
}
