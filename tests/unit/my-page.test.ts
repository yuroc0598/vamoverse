import { describe, expect, it } from 'vitest'
import { ME_COPY } from '@/lib/format'
import { canAddFirstChild } from '@/lib/settings-layout'
import { MY_PAGE_ORIGIN, myRole, ownRating, setupBackMarker, setupBackValues, setupFromMyPage, START_COACHING_FROM_MY_PAGE, START_COACHING_PATH, startCoachingEligible } from '@/lib/my-page'

const adult = { adultConfirmed: true, providerId: null }
const groups = (rows: string[]) => async () => ({ groups: [{ key: 'settings', rows: rows.map((key) => ({ key })) }] })
const boom = async (): Promise<never> => { throw new Error('offline') }

describe('Start coaching eligibility on My page', () => {
  it('needs only a confirmed adult who is not a provider, whatever the role label or managed children', () => {
    expect(startCoachingEligible(adult)).toBe(true)
    expect(startCoachingEligible({ adultConfirmed: false, providerId: null })).toBe(false)
    expect(startCoachingEligible({ adultConfirmed: true, providerId: 'prv_1' })).toBe(false)
    expect(startCoachingEligible({ adultConfirmed: false, providerId: 'prv_1' })).toBe(false)
  })

  it('does not look at the role, the managed children or the me.get read at all', () => {
    expect(startCoachingEligible.length).toBe(1)
    const grant = (viewer: { adultConfirmed: boolean; providerId: string | null }, _role: 'player' | 'parent' | null) => startCoachingEligible(viewer)
    for (const role of ['player', 'parent', null] as const) {
      expect(grant(adult, role)).toBe(true)
      expect(grant({ adultConfirmed: false, providerId: null }, role)).toBe(false)
      expect(grant({ adultConfirmed: true, providerId: 'prv_1' }, role)).toBe(false)
    }
  })

  it('keeps the role label rule: Player on the first-child row, Parent on the Family group, none for neither or both', () => {
    expect(myRole(true, false)).toBe('player')
    expect(myRole(false, true)).toBe('parent')
    expect(myRole(false, false)).toBeNull()
    expect(myRole(true, true)).toBeNull()
  })

  it('still counts only a successful read that carries the first-child row as no children for the Profile Add child link', async () => {
    expect(await canAddFirstChild(groups(['addChild', 'notifications']))).toBe(true)
    expect(await canAddFirstChild(groups(['notifications']))).toBe(false)
    expect(await canAddFirstChild(async () => ({ groups: [] }))).toBe(false)
    expect(await canAddFirstChild(boom)).toBe(false)
  })

  it('opens only the existing setup form and invents no destination', () => {
    expect(START_COACHING_PATH).toBe('/settings/business?welcome=1')
  })
})

describe('the My page setup Back marker', () => {
  it('is one fixed scalar appended only to the My page link, leaving the legacy setup path unchanged', () => {
    expect(MY_PAGE_ORIGIN).toBe('my-page')
    expect(START_COACHING_FROM_MY_PAGE).toBe('/settings/business?welcome=1&from=my-page')
    expect(START_COACHING_PATH).toBe('/settings/business?welcome=1')
  })

  it('is true only for exactly one from value equal to my-page', () => {
    expect(setupBackMarker(['my-page'])).toBe(true)
    for (const values of [[], ['my-page', 'my-page'], ['my-page', 'profile'], [''], ['My-Page'], ['MY-PAGE'], ['my-page '], [' my-page'], ['my-page\n'], ['my%2Dpage'], ['my-page2'], ['my-pag'], ['/me/my-page'], ['me/my-page'], ['https://evil.example'], ['//evil.example'], ['javascript:alert(1)'], ['profile'], ['onboarding']]) {
      expect(setupBackMarker(values), JSON.stringify(values)).toBe(false)
    }
  })

  it('normalizes a missing, single or repeated query value to a list', () => {
    expect(setupBackValues(undefined)).toEqual([])
    expect(setupBackValues('my-page')).toEqual(['my-page'])
    expect(setupBackValues(['my-page', 'my-page'])).toEqual(['my-page', 'my-page'])
  })

  it('applies only to the exact welcome=1 setup entry without any next', () => {
    expect(setupFromMyPage({ welcome: '1', from: 'my-page' })).toBe(true)
    expect(setupFromMyPage({ from: 'my-page' })).toBe(false)
    expect(setupFromMyPage({ welcome: '0', from: 'my-page' })).toBe(false)
    expect(setupFromMyPage({ welcome: '', from: 'my-page' })).toBe(false)
    expect(setupFromMyPage({ welcome: ['1', '1'], from: 'my-page' })).toBe(false)
    expect(setupFromMyPage({ welcome: '1', from: ['my-page', 'my-page'] })).toBe(false)
    expect(setupFromMyPage({ welcome: '1', from: 'my-page', next: '/today' })).toBe(false)
    expect(setupFromMyPage({ welcome: '1', from: 'my-page', next: '' })).toBe(false)
    expect(setupFromMyPage({ welcome: '1' })).toBe(false)
    expect(setupFromMyPage({ welcome: '1', from: 'profile' })).toBe(false)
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
