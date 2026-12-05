import { describe, expect, it } from 'vitest'
import { ME_COPY } from '@/lib/format'
import { canAddFirstChild } from '@/lib/settings-layout'
import { MY_PAGE_ORIGIN, myRole, ownRating, setupBackMarker, setupBackValues, setupFromMyPage, START_COACHING_FROM_MY_PAGE, START_COACHING_PATH, startCoachingEligible, startCoachingEligibleNow } from '@/lib/my-page'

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

describe('the current eligibility re-check for the setup Back', () => {
  const player = async () => ({ groups: [{ key: 'settings', rows: [{ key: 'addChild' }, { key: 'notifications' }] }] })
  const parent = async () => ({ groups: [{ key: 'family', rows: [{ key: 'kid:1' }] }, { key: 'settings', rows: [{ key: 'notifications' }] }] })
  const both = async () => ({ groups: [{ key: 'family', rows: [] }, { key: 'settings', rows: [{ key: 'addChild' }] }] })

  it('grants only a confirmed adult non-provider whose fresh read is a Player', async () => {
    expect(await startCoachingEligibleNow(adult, player)).toBe(true)
    expect(await startCoachingEligibleNow({ adultConfirmed: false, providerId: null }, player)).toBe(false)
    expect(await startCoachingEligibleNow({ adultConfirmed: true, providerId: 'prv_1' }, player)).toBe(false)
  })

  it('fails closed for a parent, a contradictory read, an empty read, a null read and a thrown read', async () => {
    expect(await startCoachingEligibleNow(adult, parent)).toBe(false)
    expect(await startCoachingEligibleNow(adult, both)).toBe(false)
    expect(await startCoachingEligibleNow(adult, async () => ({ groups: [] }))).toBe(false)
    expect(await startCoachingEligibleNow(adult, async () => null)).toBe(false)
    expect(await startCoachingEligibleNow(adult, boom)).toBe(false)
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
