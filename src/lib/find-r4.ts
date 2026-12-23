import { withFrom } from '@/lib/back'
import type { search } from '@/api/sdk.gen'
import type { FindCard, PeoplePage, PeopleQuery, SearchedPerson } from '@/api/types.gen'
import type { Wish } from '@/lib/api'

export type FindSide = 'sessions' | 'players'
export type { FindCard }
export type FindPlayer = SearchedPerson

export const FIND_R4_COPY = {
  title: 'Find',
  sessions: 'Sessions',
  players: 'Players',
  filters: 'Filters',
  filtersActive: 'Filters · {n}',
  sessionsSearch: 'Coach, club or area',
  playersSearch: 'Name or @username',
  what: 'What',
  for: 'For',
  me: 'Me',
  level: 'Level',
  when: 'When',
  price: 'Price',
  role: 'Role',
  area: 'Area',
  any: 'Any',
  myLevel: 'Your level',
  childLevel: '{name}’s level',
  anyDay: 'Any day',
  anyTime: 'Any time',
  anyPrice: 'Any price',
  adults: 'Adults',
  kids: 'Kids',
  kidsOnly: 'Kids only',
  booked: 'Booked',
  available: 'Available',
  sessionsEmpty: 'Nothing matches. Try fewer filters.',
  playersEmpty: 'No one found.',
  near: 'Near {city}',
  day: 'Day',
  time: 'Time',
  close: 'Close',
  searching: 'Searching…',
  failed: 'Something went wrong.',
  tryAgain: 'Try again',
} as const

export const NEAR_MILES = 20

export const WHAT_OPTIONS = [
  { key: 'all', label: 'All', what: [] },
  { key: 'private', label: 'Private', what: ['private'] },
  { key: 'hitting', label: 'Paid hitting', what: ['hitting'] },
  { key: 'group', label: 'Group', what: ['semi_private', 'group'] },
  { key: 'camp', label: 'Camps', what: ['camp'] },
  { key: 'tournament', label: 'Tournaments', what: ['tournament'] },
] as const satisfies readonly { key: string; label: string; what: readonly ('private' | 'semi_private' | 'group' | 'hitting' | 'camp' | 'tournament')[] }[]

export type WhatKey = (typeof WHAT_OPTIONS)[number]['key']

export const DAY_OPTIONS = [
  { label: 'Mon', day: 1 }, { label: 'Tue', day: 2 }, { label: 'Wed', day: 3 }, { label: 'Thu', day: 4 },
  { label: 'Fri', day: 5 }, { label: 'Sat', day: 6 }, { label: 'Sun', day: 0 },
] as const

export const TIME_OPTIONS = [
  { key: 'morning', label: 'Morning' }, { key: 'afternoon', label: 'Afternoon' }, { key: 'evening', label: 'Evening' },
] as const

export type TimeKey = (typeof TIME_OPTIONS)[number]['key']

export const PRICE_OPTIONS = [30, 40, 60, 90, 120] as const

export const PLAYER_ROLES = [
  { key: 'coach', label: 'Coach' }, { key: 'hitter', label: 'Paid hitting' }, { key: 'player', label: 'Player' },
] as const

export const PLAYER_LEVELS = [
  { key: 'low', label: 'Up to 3.5' }, { key: 'high', label: '4.0+' },
] as const

export const PLAYER_AREAS = ['Fremont', 'San Jose', 'Oakland'] as const

export interface Child { id: string; name: string }

export interface SessionFilters {
  q: string
  what: WhatKey
  day: number | null
  time: TimeKey | null
  max: number | null
  anyLevel: boolean
  audience: 'adults' | 'kids' | null
  childId: string | null
  meOnly: boolean
}

export interface PlayerFilters {
  q: string
  role: (typeof PLAYER_ROLES)[number]['key'] | null
  level: (typeof PLAYER_LEVELS)[number]['key'] | null
  area: (typeof PLAYER_AREAS)[number] | null
}

export interface Viewer { signedIn: boolean; children: readonly Child[] }

export const EMPTY_SESSION_FILTERS: SessionFilters = { q: '', what: 'all', day: null, time: null, max: null, anyLevel: false, audience: null, childId: null, meOnly: false }
export const EMPTY_PLAYER_FILTERS: PlayerFilters = { q: '', role: null, level: null, area: null }

export const isGuardian = (viewer: Viewer): boolean => viewer.children.length > 0

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name

export function reconcileChild(filters: SessionFilters, children: readonly Child[]): SessionFilters {
  if (filters.childId === null || children.some((c) => c.id === filters.childId)) return filters
  return { ...filters, childId: null, anyLevel: false }
}

export function showsLevel(viewer: Viewer, filters: SessionFilters): boolean {
  if (!viewer.signedIn) return false
  return isGuardian(viewer) ? filters.meOnly || viewer.children.some((c) => c.id === filters.childId) : true
}

export type SearchInput = NonNullable<Wish<typeof search>['query']>

export function sessionsInput(filters: SessionFilters, viewer: Viewer): SearchInput {
  const guardian = viewer.signedIn && isGuardian(viewer)
  const child = guardian ? viewer.children.find((c) => c.id === filters.childId) ?? null : null
  const what = WHAT_OPTIONS.find((o) => o.key === filters.what)?.what ?? []
  const q = filters.q.trim()
  return {
    matchLevel: viewer.signedIn && showsLevel(viewer, filters) ? !filters.anyLevel : false,
    ...(what.length ? { what: [...what] } : {}),
    ...(q ? { q } : {}),
    ...(filters.day === null ? {} : { days: [filters.day] }),
    ...(filters.time ? { times: [filters.time] } : {}),
    ...(filters.max === null ? {} : { maxPriceCents: filters.max * 100 }),
    ...(guardian ? (filters.meOnly ? {} : { forPlayerId: child ? child.id : 'none' }) : filters.audience && !guardian ? { audience: filters.audience } : {}),
  }
}

export function filteringPlayers(filters: PlayerFilters): boolean {
  return Boolean(filters.q.trim() || filters.role || filters.level || filters.area)
}

export function playersInput(filters: PlayerFilters): PeopleQuery {
  const query = filters.q.trim()
  return {
    query,
    adultOnly: true,
    ...(filters.role ? { role: filters.role } : {}),
    ...(filters.level ? { level: filters.level } : {}),
    ...(filters.area ? { area: filters.area } : {}),
    ...(filteringPlayers(filters) ? {} : { nearMiles: NEAR_MILES }),
  }
}

export function nearHeading(result: Pick<PeoplePage, 'nearApplied' | 'nearCity'>): string | null {
  return result.nearApplied && result.nearCity ? FIND_R4_COPY.near.replace('{city}', result.nearCity) : null
}

export function priceLabel(max: number | null): string {
  return max === null ? FIND_R4_COPY.anyPrice : `Up to $${max}`
}

export function dayLabel(day: number | null): string {
  return DAY_OPTIONS.find((o) => o.day === day)?.label ?? FIND_R4_COPY.anyDay
}

export function timeLabel(time: TimeKey | null): string {
  return TIME_OPTIONS.find((o) => o.key === time)?.label ?? FIND_R4_COPY.anyTime
}

export function createFence() {
  let latest = 0
  return {
    next: (): number => ++latest,
    current: (token: number): boolean => token === latest,
    cancel: (): void => { latest++ },
  }
}

export const FIND_ORIGIN = '/find'

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/

export function cardHref(card: Pick<FindCard, 'target'>): string | null {
  const { kind, id } = card.target
  if (!SAFE_ID.test(id)) return null
  return kind === 'session' ? withFrom(`/s/${id}`, FIND_ORIGIN) : kind === 'event' ? `/e/${id}` : null
}

export function cameFromFind(from: unknown): boolean {
  return from === FIND_ORIGIN
}

const SAFE_SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/

export function playerHref(player: Pick<FindPlayer, 'target'>): string | null {
  const { kind, slug, userId, href } = player.target
  if (kind === 'provider') return slug && SAFE_SLUG.test(slug) && href === `/p/${slug}` ? withFrom(href, FIND_ORIGIN) : null
  if (kind === 'adult') return userId && SAFE_ID.test(userId) && href === `/players/${userId}` ? href : null
  return null
}

export interface CardLines { title: string; type: string; facts: string; extra: string | null; needsOk: string | null; kidsOnly: boolean }

const join = (parts: (string | null | undefined | false)[]): string => parts.filter((p): p is string => Boolean(p)).join(' · ')

export function cardLines(card: FindCard): CardLines {
  const slot = card.lessonKind === 'private' || card.lessonKind === 'hitting'
  const when = card.occurrenceText || card.rangeText || card.whenText
  const full = card.availability === 'waitlist'
  if (slot) {
    return {
      title: card.providerName, type: card.typeText, extra: null, needsOk: card.needsOk, kidsOnly: card.kidsOnly,
      facts: join([card.booked === true ? FIND_R4_COPY.booked : full ? card.spotsText : FIND_R4_COPY.available, when, card.priceText]),
    }
  }
  return {
    title: card.title, type: card.typeText, needsOk: card.needsOk, kidsOnly: card.kidsOnly,
    facts: join([when, card.levelText]),
    extra: join([card.providerName, card.booked === true ? FIND_R4_COPY.booked : card.spotsText, card.priceText]),
  }
}

export function playerLine(player: Pick<FindPlayer, 'roleLabel' | 'ratingText' | 'city' | 'username'>): string {
  return join([player.roleLabel, player.ratingText, player.city, player.username ? `@${player.username}` : null])
}
