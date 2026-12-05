import { describe, expect, it } from 'vitest'
import { ME_COPY } from '@/lib/format'
import { canAddFirstChild } from '@/lib/settings-layout'
import { myRole, ownRating, START_COACHING_PATH, startCoachingEligible } from '@/lib/my-page'

const adult = { adultConfirmed: true, providerId: null }
const groups = (rows: string[]) => async () => ({ groups: [{ key: 'settings', rows: rows.map((key) => ({ key })) }] })
const boom = async (): Promise<never> => { throw new Error('offline') }

describe('Start coaching eligibility on My page', () => {
  it('needs a confirmed adult, not a provider, and a confirmed absence of managed children', () => {
    expect(startCoachingEligible(adult, true)).toBe(true)
    expect(startCoachingEligible(adult, false)).toBe(false)
    expect(startCoachingEligible({ adultConfirmed: false, providerId: null }, true)).toBe(false)
    expect(startCoachingEligible({ adultConfirmed: true, providerId: 'prv_1' }, true)).toBe(false)
  })

  it('counts only a successful read that carries the first-child row as no children; missing rows, an empty read and a failure never do', async () => {
    expect(await canAddFirstChild(groups(['addChild', 'notifications']))).toBe(true)
    expect(await canAddFirstChild(groups(['notifications']))).toBe(false)
    expect(await canAddFirstChild(async () => ({ groups: [] }))).toBe(false)
    expect(await canAddFirstChild(boom)).toBe(false)
  })

  it('refuses Start coaching when the fresh state is contradictory or unknown, because only a confirmed Player role grants it', () => {
    const grant = (noChildren: boolean, family: boolean) => startCoachingEligible(adult, myRole(noChildren, family) === 'player')
    expect(grant(true, false)).toBe(true)
    expect(grant(true, true)).toBe(false)
    expect(grant(false, true)).toBe(false)
    expect(grant(false, false)).toBe(false)
  })

  it('opens only the existing setup form and invents no destination', () => {
    expect(START_COACHING_PATH).toBe('/settings/business?welcome=1')
  })
})

describe('My page role', () => {
  it('is Player on the first-child row, Parent on the Family group, and omitted when neither or both are present', () => {
    expect(myRole(true, false)).toBe('player')
    expect(myRole(false, true)).toBe('parent')
    expect(myRole(false, false)).toBeNull()
    expect(myRole(true, true)).toBeNull()
  })
})

describe('My page rating', () => {
  it('shows a real rating line and nothing for the add-rating prompt, a blank or a missing value', () => {
    expect(ownRating('NTRP 3.5', ME_COPY.addRating)).toBe('NTRP 3.5')
    expect(ownRating(ME_COPY.addRating, ME_COPY.addRating)).toBeNull()
    expect(ownRating('  ', ME_COPY.addRating)).toBeNull()
    expect(ownRating(null, ME_COPY.addRating)).toBeNull()
    expect(ownRating(undefined, ME_COPY.addRating)).toBeNull()
  })
})
