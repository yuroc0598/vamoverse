import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import type { FamilyPlayer } from '@/api/types.gen'
import { FindStartLink } from '@/components/find/find-start-link'
import { clearFind, holdFind, peekFind } from '@/lib/find-memory'
import { EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS } from '@/lib/find-r4'
import { createFindSession, type FindApi } from '@/lib/find-session'
import { FIND_STARTS, findStartOf } from '@/lib/find-start'

const queryOf = (address: string) => Object.fromEntries(new URL(address, 'https://vamo.example').searchParams)
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const child = (name: string, tier: string | null) => ({ id: `ply_${name.toLowerCase()}`, displayName: `${name} Kim`, guardianUserId: 'usr_dave', ratings: [], tier, photoUrl: null }) as unknown as FamilyPlayer
const dave = { id: 'ply_dave', displayName: 'Dave Kim', guardianUserId: null, ratings: [], tier: null, photoUrl: null } as unknown as FamilyPlayer

function opened(address: string, family: FamilyPlayer[]) {
  const asked: { find: unknown[]; players: unknown[] } = { find: [], players: [] }
  const api: FindApi = {
    familyList: async () => family,
    findSearch: async (input) => { asked.find.push(input); return { sessions: [] } as never },
    playersSearch: async (input) => { asked.players.push(input); return { items: [] } as never },
  }
  const start = findStartOf(queryOf(address), true)
  const session = createFindSession({ signedIn: true, api, schedule: (run) => { run(); return () => {} }, restore: start, onlyChild: start?.onlyChild })
  session.start()
  return { session, asked, family }
}

describe('each row of Next steps opens its own part of Find (163)', () => {
  afterEach(() => clearFind())

  it('Find coaches opens Players with Coach', async () => {
    const { session, asked } = opened(FIND_STARTS.coaches, [dave, child('Noah', 'beginner')])
    await flush()
    expect(session.getState()).toMatchObject({ side: 'players', pf: { ...EMPTY_PLAYER_FILTERS, role: 'coach' }, sf: EMPTY_SESSION_FILTERS })
    expect(asked.players).toEqual([{ query: '', adultOnly: true, role: 'coach' }])
    expect(asked.find).toEqual([])
  })

  it('Browse camps opens Camps for the only child at its level, in one search', async () => {
    const { session, asked } = opened(FIND_STARTS.camps, [dave, child('Noah', 'intermediate')])
    await flush()
    expect(session.getState()).toMatchObject({ side: 'sessions', sf: { what: 'camp', childId: 'ply_noah', anyLevel: false } })
    expect(asked.find).toEqual([{ matchLevel: true, what: ['camp'], forPlayerId: 'ply_noah' }])
  })

  it('a child without a level is chosen without one, and of several children nobody is', async () => {
    const one = opened(FIND_STARTS.camps, [dave, child('Noah', null)])
    await flush()
    expect(one.session.getState().sf).toMatchObject({ what: 'camp', childId: 'ply_noah', anyLevel: true })
    const two = opened(FIND_STARTS.camps, [dave, child('Noah', 'beginner'), child('Leo', 'beginner')])
    await flush()
    expect(two.session.getState().sf).toEqual({ ...EMPTY_SESSION_FILTERS, what: 'camp' })
    const none = opened(FIND_STARTS.camps, [dave])
    await flush()
    expect(none.session.getState().sf).toEqual({ ...EMPTY_SESSION_FILTERS, what: 'camp' })
  })

  it('Group lessons opens Group for nobody in particular', async () => {
    const { session, asked } = opened(FIND_STARTS.groups, [dave, child('Noah', 'beginner')])
    await flush()
    expect(session.getState()).toMatchObject({ side: 'sessions', sf: { ...EMPTY_SESSION_FILTERS, what: 'group' } })
    expect(asked.find).toEqual([{ matchLevel: false, what: ['semi_private', 'group'], forPlayerId: 'none' }])
  })

  it('Find players opens Players with Player, Find tournaments opens Tournaments', async () => {
    const players = opened(FIND_STARTS.players, [dave])
    const tournaments = opened(FIND_STARTS.tournaments, [dave])
    await flush()
    expect(players.asked.players).toEqual([{ query: '', adultOnly: true, role: 'player' }])
    expect(tournaments.asked.find).toEqual([{ matchLevel: false, what: ['tournament'] }])
  })

  it('what somebody taps afterwards stays, even when the family is read again', async () => {
    const { session } = opened(FIND_STARTS.camps, [dave, child('Noah', 'beginner')])
    await flush()
    session.patchSessions({ what: 'all', childId: null, anyLevel: true })
    session.refreshFamily()
    await flush()
    expect(session.getState().sf).toEqual(EMPTY_SESSION_FILTERS)
  })

  it('Back from a card brings back the last choice, a new tap on a row starts afresh', () => {
    const screen = readFileSync('src/components/find/find-screen.tsx', 'utf8')
    expect(screen).toContain('const first = restore ?? opened')
    expect(screen).toContain('const onlyChild = restore === null && opened?.onlyChild === true')
    holdFind('b', { side: 'sessions', sf: EMPTY_SESSION_FILTERS, pf: EMPTY_PLAYER_FILTERS, scrollY: 0 })
    const row = FindStartLink({ href: FIND_STARTS.camps, children: 'Browse camps' })
    row.props.onClick()
    expect(peekFind('b')).toBeNull()
  })

  it('no address, or for=child without a child, asks exactly what Find always asked', async () => {
    for (const address of ['/find', '/find?for=child', '/find?what=xyz&for=child']) {
      const { session, asked } = opened(address, [dave])
      await flush()
      expect(session.getState(), address).toMatchObject({ side: 'sessions', family: 'ready', sf: EMPTY_SESSION_FILTERS, pf: EMPTY_PLAYER_FILTERS })
      expect(asked, address).toEqual({ find: [{ matchLevel: false }], players: [] })
    }
  })

  it('a wrong address opens the ordinary Find, and a guest never gets Players', () => {
    for (const address of ['/find', '/find?what=xyz', '/find?what=all', '/find?tab=sessions', '/find?for=ply_other']) expect(findStartOf(queryOf(address), true), address).toBeNull()
    expect(findStartOf(queryOf('/find?tab=players&role=king'), true)).toMatchObject({ side: 'players', pf: { role: null } })
    expect(findStartOf(queryOf(FIND_STARTS.coaches), false)).toBeNull()
    expect(findStartOf(queryOf(FIND_STARTS.camps), false)).toMatchObject({ sf: { what: 'camp' }, onlyChild: false })
  })

  it('the same rows in an empty calendar and in Past sessions lead there, too', () => {
    const calendar = readFileSync('src/components/calendar-list/calendar-content.tsx', 'utf8')
    expect(calendar).toMatch(/<FindStartLink href=\{FIND_STARTS\.coaches\}[\s\S]{0,260}CALENDAR_LIST_COPY\.findCoaches\}/)
    expect(calendar).toMatch(/<FindStartLink href=\{FIND_STARTS\.groups\}[\s\S]{0,260}CALENDAR_LIST_COPY\.groupLessons\}/)
    expect(readFileSync('src/app/(app)/sessions/past-sessions-view.tsx', 'utf8')).toContain('<FindStartLink href={FIND_STARTS.coaches}')
  })
})
