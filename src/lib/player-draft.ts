import type { Level, PlayerChanges } from '@/api/types.gen'
import type { LevelForm } from '@/components/level-fields'

export interface PlayerDraft { gender: string; level: LevelForm }

const clean = (level: LevelForm): LevelForm => ({
  ntrp: level.ntrp.trim(), utrSingles: level.utrSingles.trim(), utrDoubles: level.utrDoubles.trim(), wtn: level.wtn.trim(), utrProfileId: level.utrProfileId.trim(), tier: level.tier,
})

export const playerDraftKey = (draft: PlayerDraft): string => JSON.stringify({ gender: draft.gender, level: clean(draft.level) })

export function playerDraftPatch(committed: PlayerDraft, draft: PlayerDraft, levelPayload: (level: LevelForm) => Level): PlayerChanges {
  const before = clean(committed.level)
  const after = clean(draft.level)
  const full = levelPayload(after)
  const was = levelPayload(before)
  const patch: PlayerChanges = {}
  if (committed.gender !== draft.gender) patch.gender = (draft.gender || null) as PlayerChanges['gender']
  for (const key of ['ntrp', 'utrSingles', 'utrDoubles', 'wtn', 'utrProfileId'] as const) if (before[key] !== after[key]) Object.assign(patch, { [key]: full[key] })
  if (was.tier !== full.tier) patch.tier = full.tier
  return patch
}

