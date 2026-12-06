import { describe, expect, it } from 'vitest'
import { emptyLevel, levelPayload } from '@/components/level-fields'
import { playerDraftKey, playerDraftPayload, type PlayerDraft } from '@/lib/player-draft'

const draft = (over: Partial<PlayerDraft['level']> = {}, gender = ''): PlayerDraft => ({ gender, level: { ...emptyLevel(), ...over } })

describe('the player profile draft', () => {
  it('treats the same values as the same draft regardless of padding', () => {
    expect(playerDraftKey(draft({ ntrp: ' 3.5 ' }))).toBe(playerDraftKey(draft({ ntrp: '3.5' })))
    expect(playerDraftKey(draft({ ntrp: '3.5' }))).not.toBe(playerDraftKey(draft({ ntrp: '4.0' })))
    expect(playerDraftKey(draft({}, 'female'))).not.toBe(playerDraftKey(draft({}, '')))
  })
  it('sends gender as null when unset and the level payload from trimmed values', () => {
    expect(playerDraftPayload(draft({ ntrp: ' 3.5 ' }, 'male'), levelPayload)).toEqual({ gender: 'male', ntrp: '3.5', utrSingles: '', utrDoubles: '', wtn: '', utrProfileId: null, tier: null })
    expect(playerDraftPayload(draft({ tier: 'green_ball' }), levelPayload)).toMatchObject({ gender: null, tier: 'green_ball' })
  })
})
