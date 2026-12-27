import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ONBOARDING_COPY as C } from '@/lib/format'
import { keepNextGoals, nextRowsFor, readNextGoals, type SetupRoles } from '@/lib/setup-draft'

const role = (...on: (keyof SetupRoles)[]): SetupRoles => ({ parent: on.includes('parent'), player: on.includes('player'), coach: on.includes('coach'), hitter: on.includes('hitter') })
const both = [C.goalTournament, C.goalPeople]

describe('who sees which row of Next steps (163), in the drawn order', () => {
  it('a parent, a player and both together', () => {
    expect(nextRowsFor(role('parent'), [])).toEqual(['find', 'camps'])
    expect(nextRowsFor(role('player'), [])).toEqual(['find', 'groups'])
    expect(nextRowsFor(role('player'), both)).toEqual(['find', 'players', 'tournaments', 'groups'])
    expect(nextRowsFor(role('player'), [C.goalFit, C.goalTeam])).toEqual(['find', 'groups'])
    expect(nextRowsFor(role('parent', 'player'), [C.goalPeople])).toEqual(['find', 'camps', 'players', 'groups'])
    expect(nextRowsFor(role('parent'), both)).toEqual(['find', 'camps'])
  })

  it('a coach keeps the own rows, and somebody with several roles gets both', () => {
    expect(nextRowsFor(role('coach'), [])).toEqual(['finish', 'share'])
    expect(nextRowsFor(role('hitter'), both)).toEqual(['finish', 'share'])
    expect(nextRowsFor(role('parent', 'coach'), [])).toEqual(['find', 'camps', 'finish', 'share'])
    expect(nextRowsFor(role('player', 'hitter'), [C.goalTournament])).toEqual(['find', 'tournaments', 'groups', 'finish', 'share'])
  })

  it('the iPhone knows the same goals and words, and shows the rows on both of its pages', () => {
    const swift = (name: string) => readFileSync(`ios-native/${name}.swift`, 'utf8')
    const rule = swift('VamoKit/Sources/VamoKit/SetupNext'), rows = swift('Vamoverse/SetupNextRows'), setup = swift('Vamoverse/OnboardingScreen'), coach = swift('Vamoverse/OfferingsSetup')
    expect(rule).toContain(`static let meetPeople = "${C.goalPeople}"`)
    expect(rule).toContain(`static let compete = "${C.goalTournament}"`)
    for (const goal of [C.goalPeople, C.goalTournament]) expect(setup.slice(setup.indexOf('onboardingGoals = ['), setup.indexOf('onboardingInterests'))).toContain(`"${goal}"`)
    for (const text of [C.nextFind, C.nextFindHint, C.nextCamps, C.nextPlayers, C.nextPlayersHint, C.nextTournaments, C.nextTournamentsHint, C.nextGroups, C.nextGroupsHint]) expect(rows).toContain(`"${text}")`)
    for (const text of [C.nextCampsHintNone, C.nextCampsHint, C.nextCampsHintMany]) expect(rule).toContain(`"${text}")`)
    expect(rows).toContain('Button { open(.findStart(row.start)) }')
    expect(setup).toContain('SetupNextRows(next: chosen) { finish(link: $0) }')
    expect(setup.match(/navigator\.setupNext = chosen/g)).toHaveLength(2)
    expect(coach).toContain('if let family { SetupNextRows(next: family) { navigator.open($0, isProvider: true) } }')
    expect(coach).toContain('navigator.setupNext?.userId == account.userId ? navigator.setupNext : nil')
  })

  it('has the drawn words', () => {
    expect([C.nextPlayers, C.nextPlayersHint, C.nextTournaments, C.nextTournamentsHint]).toEqual(['Find players', 'Message a practice partner.', 'Find tournaments', 'See upcoming events.'])
    expect([C.goalPeople, C.goalTournament]).toEqual(['Meet people to play with', 'Compete in tournaments'])
  })

  describe('the goals travel to the page after saving', () => {
    afterEach(() => vi.unstubAllGlobals())
    it('for this account only, and never as an address', () => {
      const kept = new Map<string, string>()
      vi.stubGlobal('sessionStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) }, removeItem: (key: string) => { kept.delete(key) } })
      keepNextGoals('usr_1', both)
      expect(readNextGoals('usr_1')).toEqual(both)
      expect(readNextGoals('usr_2')).toEqual([])
      kept.set('vv:setup:goals:usr_3', '{"broken"')
      expect(readNextGoals('usr_3')).toEqual([])
      const flow = readFileSync('src/app/onboarding/setup-flow.tsx', 'utf8')
      expect(flow).toContain('keepNextGoals(userId, goals)\n    keepSetupDraft(userId, null)')
      expect(flow).toContain("useEffect(() => { if (step === 'next') setGoals(readNextGoals(userId)) }, [step, userId])")
      expect(flow).not.toMatch(/goals=/)
    })
  })
})
