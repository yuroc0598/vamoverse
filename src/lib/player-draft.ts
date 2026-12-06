import type { LevelForm } from '@/components/level-fields'

export interface PlayerDraft { gender: string; level: LevelForm }

const clean = (level: LevelForm): LevelForm => ({
  ntrp: level.ntrp.trim(), utrSingles: level.utrSingles.trim(), utrDoubles: level.utrDoubles.trim(), wtn: level.wtn.trim(), utrProfileId: level.utrProfileId.trim(), tier: level.tier,
})

export const playerDraftKey = (draft: PlayerDraft): string => JSON.stringify({ gender: draft.gender, level: clean(draft.level) })

export function playerDraftPayload(draft: PlayerDraft, levelPayload: (level: LevelForm) => Record<string, unknown>): Record<string, unknown> {
  return { gender: draft.gender || null, ...levelPayload(clean(draft.level)) }
}
