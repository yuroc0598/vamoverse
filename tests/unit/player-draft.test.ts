import { describe, expect, it } from 'vitest'
import { emptyLevel, levelPayload } from '@/components/level-fields'
import { playerDraftKey, playerDraftPatch, playerDraftPayload, type PlayerDraft } from '@/lib/player-draft'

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

describe('the player profile patch sends only what changed', () => {
  const patch = (before: PlayerDraft, after: PlayerDraft) => playerDraftPatch(before, after, levelPayload)

  it('changing gender sends only gender, and clearing it sends null', () => {
    expect(patch(draft({ ntrp: '3.5' }, ''), draft({ ntrp: '3.5' }, 'female'))).toEqual({ gender: 'female' })
    expect(patch(draft({ ntrp: '3.5' }, 'female'), draft({ ntrp: '3.5' }, ''))).toEqual({ gender: null })
  })

  it('changing one rating sends only that rating, trimmed, and a cleared one sends an empty value', () => {
    expect(patch(draft({ ntrp: '3.5', wtn: '20' }), draft({ ntrp: ' 4.0 ', wtn: '20' }))).toEqual({ ntrp: '4.0' })
    expect(patch(draft({ ntrp: '3.5', wtn: '20' }), draft({ ntrp: '3.5', wtn: '' }))).toEqual({ wtn: '' })
    expect(patch(draft({ utrSingles: '5' }), draft({ utrSingles: '5', utrDoubles: '6' }))).toEqual({ utrDoubles: '6' })
  })

  it('the UTR profile id is sent alone, with null when cleared', () => {
    expect(patch(draft({ ntrp: '3.5', utrProfileId: '' }), draft({ ntrp: '3.5', utrProfileId: ' 123 ' }))).toEqual({ utrProfileId: '123' })
    expect(patch(draft({ ntrp: '3.5', utrProfileId: '123' }), draft({ ntrp: '3.5', utrProfileId: '' }))).toEqual({ utrProfileId: null })
  })

  it('picking a level with no rating sends only the level, and adding a rating to a level player sends the rating and clears the level', () => {
    expect(patch(draft({}), draft({ tier: 'intermediate' }))).toEqual({ tier: 'intermediate' })
    expect(patch(draft({ tier: 'intermediate' }), draft({ tier: 'intermediate', ntrp: '3.5' }))).toEqual({ ntrp: '3.5', tier: null })
  })

  it('removing the last rating and choosing a level sends both, in one request', () => {
    expect(patch(draft({ ntrp: '3.5' }), draft({ ntrp: '', tier: 'intermediate' }))).toEqual({ ntrp: '', tier: 'intermediate' })
  })

  it('an unchanged draft, including padding only, is an empty patch', () => {
    expect(patch(draft({ ntrp: '3.5' }, 'male'), draft({ ntrp: ' 3.5 ' }, 'male'))).toEqual({})
  })

  it('never carries a field that did not change, so a stale form cannot overwrite a level changed elsewhere', () => {
    const keys = Object.keys(patch(draft({ ntrp: '3.5', wtn: '20', utrProfileId: '9' }, 'male'), draft({ ntrp: '3.5', wtn: '20', utrProfileId: '9' }, 'female')))
    expect(keys).toEqual(['gender'])
  })
})
