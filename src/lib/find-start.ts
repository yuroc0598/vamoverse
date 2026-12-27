import { EMPTY_PLAYER_FILTERS, EMPTY_SESSION_FILTERS, PLAYER_ROLES, WHAT_OPTIONS, type FindSide, type PlayerFilters, type SessionFilters } from './find-r4'

export interface FindStart { side: FindSide; sf: SessionFilters; pf: PlayerFilters; onlyChild: boolean }

export const FIND_STARTS = { coaches: '/find?tab=players&role=coach', camps: '/find?what=camp&for=child', groups: '/find?what=group', players: '/find?tab=players&role=player', tournaments: '/find?what=tournament' } as const

export function findStartOf(query: Record<string, string | string[] | undefined>, signedIn: boolean): FindStart | null {
  if (query.tab === 'players') {
    const role = PLAYER_ROLES.find((one) => one.key === query.role)?.key ?? null
    return signedIn ? { side: 'players', sf: EMPTY_SESSION_FILTERS, pf: { ...EMPTY_PLAYER_FILTERS, role }, onlyChild: false } : null
  }
  const what = WHAT_OPTIONS.find((one) => one.key === query.what)?.key ?? 'all'
  const onlyChild = signedIn && query.for === 'child'
  return what === 'all' && !onlyChild ? null : { side: 'sessions', sf: { ...EMPTY_SESSION_FILTERS, what }, pf: EMPTY_PLAYER_FILTERS, onlyChild }
}
