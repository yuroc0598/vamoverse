import type { FamilyPlayer, FindResult, PeoplePage, PeopleQuery } from '@/api/types.gen'
import {
  childLevel, createFence, EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS, firstName, pickWho, playersInput, reconcileChild, sessionsInput,
  type Child, type FindSide, type PlayerFilters, type SearchInput, type SessionFilters,
} from './find-r4'

export type SessionsData = FindResult
export type PlayersData = PeoplePage
export type FamilyRows = FamilyPlayer[]

export type Load<T> = { status: 'loading'; data: T | null } | { status: 'ready'; data: T } | { status: 'failed' }

export interface FindState {
  side: FindSide
  family: 'loading' | 'ready' | 'failed'
  children: readonly Child[]
  sf: SessionFilters
  pf: PlayerFilters
  sessions: Load<SessionsData>
  players: Load<PlayersData>
}

export interface FindApi {
  familyList(): Promise<FamilyRows>
  findSearch(input: SearchInput): Promise<SessionsData>
  playersSearch(input: PeopleQuery): Promise<PlayersData>
}

export type Scheduler = (run: () => void, ms: number) => () => void

export const SEARCH_DELAY = 220

const defaultSchedule: Scheduler = (run, ms) => {
  const timer = setTimeout(run, ms)
  return () => clearTimeout(timer)
}

export function initialFindState(signedIn: boolean, restore?: Pick<FindState, 'side' | 'sf' | 'pf'> | null): FindState {
  return {
    side: restore?.side ?? 'sessions', family: signedIn ? 'loading' : 'ready', children: [],
    sf: restore?.sf ?? EMPTY_SESSION_FILTERS, pf: restore?.pf ?? EMPTY_PLAYER_FILTERS,
    sessions: { status: 'loading', data: null }, players: { status: 'loading', data: null },
  }
}

const sameChildren = (a: readonly Child[], b: readonly Child[]): boolean => a.length === b.length && a.every((c, i) => c.id === b[i].id && c.name === b[i].name)

export interface FindSession {
  getState(): FindState
  subscribe(listener: () => void): () => void
  start(): void
  setSide(side: FindSide): void
  patchSessions(patch: Partial<SessionFilters>): void
  patchPlayers(patch: Partial<PlayerFilters>): void
  submit(): void
  retry(): void
  refreshFamily(): void
  dispose(): void
}

export function createFindSession(deps: { signedIn: boolean; api: FindApi; schedule?: Scheduler; restore?: Pick<FindState, 'side' | 'sf' | 'pf'> | null; onlyChild?: boolean }): FindSession {
  const schedule = deps.schedule ?? defaultSchedule
  let picksOnlyChild = deps.onlyChild === true
  let state = initialFindState(deps.signedIn, deps.restore)
  let disposed = false
  const listeners = new Set<() => void>()
  const fences = { sessions: createFence(), players: createFence(), family: createFence() }
  const timers: Record<FindSide, (() => void) | null> = { sessions: null, players: null }
  const lastKey: Record<FindSide, string> = { sessions: '', players: '' }
  const lastQuery: Record<FindSide, string> = { sessions: state.sf.q, players: state.pf.q }

  const publish = (next: FindState) => {
    if (disposed) return
    state = next
    listeners.forEach((l) => l())
  }

  const keyOf = (side: FindSide): string => (side === 'sessions'
    ? JSON.stringify(sessionsInput(state.sf, { signedIn: deps.signedIn, children: state.children }))
    : JSON.stringify(playersInput(state.pf)))

  const canRun = (side: FindSide): boolean => (side === 'sessions' ? state.family === 'ready' : deps.signedIn)

  function run(side: FindSide): void {
    if (disposed) return
    timers[side]?.()
    timers[side] = null
    if (!canRun(side)) { fences[side].cancel(); return }
    const key = keyOf(side)
    lastKey[side] = key
    const query = side === 'sessions' ? state.sf.q : state.pf.q
    const delay = query === lastQuery[side] ? 0 : SEARCH_DELAY
    lastQuery[side] = query
    const token = fences[side].next()
    const live = () => !disposed && fences[side].current(token)
    if (side === 'sessions') {
      publish({ ...state, sessions: { status: 'loading', data: state.sessions.status === 'failed' ? null : state.sessions.data } })
      timers.sessions = schedule(() => {
        timers.sessions = null
        deps.api.findSearch(JSON.parse(key)).then((data) => { if (live()) publish({ ...state, sessions: { status: 'ready', data } }) },
          () => { if (live()) publish({ ...state, sessions: { status: 'failed' } }) })
      }, delay)
    } else {
      publish({ ...state, players: { status: 'loading', data: state.players.status === 'failed' ? null : state.players.data } })
      timers.players = schedule(() => {
        timers.players = null
        deps.api.playersSearch(JSON.parse(key)).then((data) => { if (live()) publish({ ...state, players: { status: 'ready', data } }) },
          () => { if (live()) publish({ ...state, players: { status: 'failed' } }) })
      }, delay)
    }
  }

  const sync = () => { if (keyOf(state.side) !== lastKey[state.side]) run(state.side) }

  function refreshFamily(): void {
    if (disposed || !deps.signedIn) return
    const token = fences.family.next()
    const live = () => !disposed && fences.family.current(token)
    deps.api.familyList().then((rows) => {
      if (!live()) return
      const kids = rows.filter((r) => r.guardianUserId).map((r) => ({ id: r.id, name: firstName(r.displayName), level: childLevel(r), photoUrl: r.photoUrl }))
      const known = reconcileChild(state.sf, kids)
      const sf = picksOnlyChild && kids.length === 1 && known.childId === null ? pickWho(known, kids, kids[0].id) : known
      picksOnlyChild = false
      publish({ ...state, family: 'ready', children: sameChildren(state.children, kids) ? state.children : kids, sf })
      sync()
    }, () => { if (live() && state.family !== 'ready') publish({ ...state, family: 'failed' }) })
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    start() {
      if (deps.signedIn) refreshFamily()
      else sync()
    },
    setSide(side) {
      if (disposed || (side === 'players' && !deps.signedIn)) return
      publish({ ...state, side })
      run(side)
    },
    patchSessions(patch) {
      if (disposed) return
      publish({ ...state, sf: { ...state.sf, ...patch } })
      sync()
    },
    patchPlayers(patch) {
      if (disposed) return
      publish({ ...state, pf: { ...state.pf, ...patch } })
      sync()
    },
    submit() {
      if (disposed) return
      const side = state.side
      lastQuery[side] = side === 'sessions' ? state.sf.q : state.pf.q
      run(side)
    },
    retry() {
      if (disposed) return
      if (state.family === 'failed') { publish({ ...state, family: 'loading' }); refreshFamily() } else run(state.side)
    },
    refreshFamily,
    dispose() {
      disposed = true
      fences.sessions.cancel()
      fences.players.cancel()
      fences.family.cancel()
      timers.sessions?.()
      timers.players?.()
      timers.sessions = null
      timers.players = null
      listeners.clear()
    },
  }
}
