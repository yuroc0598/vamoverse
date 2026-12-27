import { readFileSync } from 'fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { campsHint, keepSetupDraft, pageOfField, readSetupDraft, stepsFor, wishedPage } from '@/lib/setup-draft'

const role = (...on: string[]) => ({ parent: on.includes('parent'), player: on.includes('player'), coach: on.includes('coach'), hitter: on.includes('hitter') })
const flow = readFileSync('src/app/onboarding/setup-flow.tsx', 'utf8')

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
  })
})

describe('the pages of the setup (1, 2, 166)', () => {
  it('every role sees About you, a parent the children, a player the goals', () => {
    expect(stepsFor(role('parent'))).toEqual(['roles', 'about', 'kids'])
    expect(stepsFor(role('player'))).toEqual(['roles', 'about', 'goals'])
    expect(stepsFor(role('coach'))).toEqual(['roles', 'about'])
    expect(stepsFor(role('coach', 'hitter'))).toEqual(['roles', 'about'])
    expect(stepsFor(role('parent', 'coach'))).toEqual(['roles', 'about', 'kids'])
    expect(stepsFor(role('parent', 'player', 'coach', 'hitter'))).toEqual(['roles', 'about', 'kids', 'goals'])
  })

  it('only a real page somebody came with counts as a wish, never the page after a normal sign-in', () => {
    for (const none of [null, '/', '/messages', '/messages?tab=todo', '/today', '/calendar', '/find', '/me', '/money']) expect(wishedPage(none)).toBeNull()
    for (const link of ['/e/evt_1', '/e/evt_1?players=ply_1', '/s/ses_1', '/b/bkg_1?t=abc', '/messages/cnv_1']) expect(wishedPage(link)).toBe(link)
  })

  it('a family gets to coaches, camps and group lessons it can book, on both apps', () => {
    expect(flow).toContain('find: [C.nextFind, C.nextFindHint, FIND_STARTS.coaches]')
    expect(flow).toContain('camps: [C.nextCamps, C.nextCampsHint, FIND_STARTS.camps]')
    expect(flow).toContain('groups: [C.nextGroups, C.nextGroupsHint, FIND_STARTS.groups]')
    expect(flow).toContain('players: [C.nextPlayers, C.nextPlayersHint, FIND_STARTS.players]')
    expect(flow).toContain('tournaments: [C.nextTournaments, C.nextTournamentsHint, FIND_STARTS.tournaments]')
    const phone = readFileSync('ios-native/Vamoverse/OnboardingScreen.swift', 'utf8')
    const next = phone.slice(phone.indexOf('private var nextStep'), phone.indexOf('private var chosen: SetupNext'))
    expect(next).toContain('SetupNextRows(next: chosen) { finish(link: $0) }')
    expect(next).not.toContain('.lessons()')
  })

  it('a refused field opens the page it is on', () => {
    expect(pageOfField('level.Level.utrSingles')).toBe('about')
    expect(pageOfField('displayName')).toBe('about')
    expect(pageOfField('kids.0.birthYear')).toBe('kids')
    expect(pageOfField('goals')).toBe('goals')
    expect(pageOfField('adult')).toBe('roles')
    expect(pageOfField(undefined)).toBeNull()
  })

  it('keeps the answers through a reload, for this person only, and forgets them when all is saved', () => {
    const kid = { key: 1, firstName: 'Avery', birthYear: '2016', level: { kind: '' as const, rating: '' }, interests: [], manage: true, more: false }
    const draft = { adult: true, roles: role('parent'), name: 'Taylor', city: 'Fremont', level: { kind: '' as const, rating: '' }, kids: [kid], goals: [] }
    keepSetupDraft('usr_1', draft)
    expect(readSetupDraft('usr_1')).toEqual(draft)
    expect(readSetupDraft('usr_2')).toBeNull()
    keepSetupDraft('usr_1', null)
    expect(readSetupDraft('usr_1')).toBeNull()
    store.set('vv:setup:usr_1', '{broken')
    expect(readSetupDraft('usr_1')).toBeNull()
  })

  it('saves once, after the last page, and leaves only when the server has said so', () => {
    expect(flow.match(/send\(completeOnboarding/g)).toHaveLength(1)
    expect(flow.match(/saveSetupOnce\(/g)).toHaveLength(1)
    expect(flow.indexOf('if (following) { show(following); return }')).toBeLessThan(flow.indexOf("how: 'finish', key: newId()"))
    expect(flow).toContain('setLeaving(true)\n    window.location.replace(wish ? withPlayers(wish, kidIds) : elsewhere)')
    expect(flow).toContain('const busy = saving || moving || leaving')
    expect(flow).toContain('useResetOnReturn(useCallback(() => setLeaving(false), []))')
    expect(flow).toContain("keepNoticeForNextPage({ text: C.laterToast, kind: 'success' })")
    expect(flow).toContain('booksForKids: roles.parent,')
    expect(flow).toContain('setUnsure(readSetupSave(userId))')
    expect(flow).toContain('onClick={() => void save(unsure)}')
  })
})

describe('Next steps after the setup', () => {
  it('names the only child, and nobody when there are more, from the saved family and not from the page’s memory', () => {
    const page = readFileSync('src/app/onboarding/page.tsx', 'utf8')
    expect(page).toContain('childNames={children.map((one) => one.displayName)}')
    expect(page).toContain("family.filter((one) => one.guardianUserId === actor.userId)")
    expect(campsHint([])).toBe('See camps.')
    expect(campsHint(['Ava Rivera'])).toBe('See camps for Ava.')
    expect(campsHint(['Ava Rivera', 'Ben Rivera'])).toBe('Explore dates and age groups.')
  })
})
