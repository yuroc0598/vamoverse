import { withFrom } from '@/lib/back'
import type { search } from '@/api/sdk.gen'
import type { FamilyPlayer, FindCard, PeoplePage, PeopleQuery, SearchedPerson } from '@/api/types.gen'
import type { Wish } from '@/lib/api'
import { RATING_SYSTEM_LABELS, TIER_LABELS, ratingValueText } from '@/lib/format'
import { spotOpenedLabel } from '@/lib/session-child'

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
  playersSearch: 'Name, @user or phone',
  what: 'What',
  for: 'For',
  who: 'Who',
  me: 'Me',
  level: 'Level',
  when: 'When',
  price: 'Price',
  role: 'Role',
  area: 'Area',
  any: 'Any',
  myLevel: 'My level',
  allLevels: 'All levels',
  childLevel: '{name}’s level',
  anyDay: 'Any day',
  anyTime: 'Any time',
  anyPrice: 'Any price',
  adults: 'Adults',
  kids: 'Kids',
  kidsOnly: 'Kids only',
  bookedSelf: 'You’re booked',
  invited: 'Invited',
  invitedChild: '{name} is invited',
  invitedTogether: '{names} are invited',
  full: 'Full',
  onWaitlist: 'On the waitlist · #{n}',
  enrolledIn: '{name} is in',
  enrolledTogether: '{names} are in',
  available: 'Available',
  done: 'Done',
  more: 'More',
  sessionsEmpty: 'Nothing matches. Try fewer filters.',
  playersEmpty: 'No one found.',
  near: 'Near {city}',
  day: 'Day',
  dayToday: 'Today',
  dayTomorrow: 'Tomorrow',
  dayWeekend: 'This weekend',
  dayHint: 'Pick a date, or two dates for a range.',
  dayHintPicked: '{date} · Tap another date for a range, or apply.',
  dayHintRange: '{range} · Apply this date range.',
  applyDates: 'Apply dates',
  time: 'Time',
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

type WhatOption = (typeof WHAT_OPTIONS)[number]

export const WHAT_MAIN_KEYS: readonly WhatKey[] = ['all', 'private', 'group', 'hitting']

export const WHAT_MORE_KEYS: readonly WhatKey[] = ['camp', 'tournament']

export const WHAT_MAIN_PHONE_KEYS: readonly WhatKey[] = ['all', 'private', 'group']

export const WHAT_MORE_PHONE_KEYS: readonly WhatKey[] = ['hitting', 'camp', 'tournament']

const whatByKey = (key: WhatKey): WhatOption | undefined => WHAT_OPTIONS.find((o) => o.key === key)

export const WHAT_MAIN: readonly WhatOption[] = WHAT_MAIN_KEYS.map(whatByKey).filter((o): o is WhatOption => Boolean(o))

export const WHAT_MORE: readonly WhatOption[] = WHAT_MORE_KEYS.map(whatByKey).filter((o): o is WhatOption => Boolean(o))

export const WHAT_MAIN_PHONE: readonly WhatOption[] = WHAT_MAIN_PHONE_KEYS.map(whatByKey).filter((o): o is WhatOption => Boolean(o))

export const WHAT_MORE_PHONE: readonly WhatOption[] = WHAT_MORE_PHONE_KEYS.map(whatByKey).filter((o): o is WhatOption => Boolean(o))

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

export interface Child { id: string; name: string; level: string | null; photoUrl: string | null }

export function childLevel(row: Pick<FamilyPlayer, 'ratings' | 'tier'>): string | null {
  const [first] = row.ratings
  if (first) return `${RATING_SYSTEM_LABELS[first.system]} ${ratingValueText(first.system, first.value)}`
  return row.tier ? TIER_LABELS[row.tier] : null
}

export function levelChipLabel(child: Child | null, meOnly: boolean, guardian: boolean): string {
  if (!guardian || meOnly || !child) return FIND_R4_COPY.myLevel
  const base = FIND_R4_COPY.childLevel.replace('{name}', child.name)
  return child.level ? `${base} · ${child.level}` : base
}

export interface SessionFilters {
  q: string
  what: WhatKey
  dateFrom: string | null
  dateTo: string | null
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

export const EMPTY_SESSION_FILTERS: SessionFilters = { q: '', what: 'all', dateFrom: null, dateTo: null, time: null, max: null, anyLevel: true, audience: null, childId: null, meOnly: false }
export const EMPTY_PLAYER_FILTERS: PlayerFilters = { q: '', role: null, level: null, area: null }

export const isGuardian = (viewer: Viewer): boolean => viewer.children.length > 0

export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name

export function reconcileChild(filters: SessionFilters, children: readonly Child[]): SessionFilters {
  if (filters.childId === null || children.some((c) => c.id === filters.childId)) return filters
  return { ...filters, childId: null, anyLevel: true }
}

export function anyLevelFor(child: Pick<Child, 'level'> | null): boolean {
  return child?.level == null
}

export function pickWho(filters: SessionFilters, children: readonly Child[], id: string | null): SessionFilters {
  if (id === null) return { ...filters, meOnly: !filters.meOnly, childId: null, anyLevel: true }
  const next = !filters.meOnly && filters.childId === id ? null : id
  const child = next === null ? null : children.find((c) => c.id === next) ?? null
  return { ...filters, meOnly: false, childId: next, anyLevel: anyLevelFor(child) }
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
    ...(filters.dateFrom && filters.dateTo ? { dateFrom: filters.dateFrom, dateTo: filters.dateTo } : {}),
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

const CIVIL_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function todayCivil(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

export function addCivilDays(civil: string, n: number): string | null {
  const m = CIVIL_RE.exec(civil)
  if (!m) return null
  return todayCivil(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n))
}

export function shortDateLabel(civil: string): string | null {
  const m = CIVIL_RE.exec(civil)
  if (!m) return null
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
}

export function dateFilterLabel(from: string | null, to: string | null): string {
  if (!from) return FIND_R4_COPY.anyDay
  const a = shortDateLabel(from) ?? from
  if (!to || to === from) return a
  if (from.slice(0, 7) === to.slice(0, 7)) {
    const m = CIVIL_RE.exec(to)
    return m ? `${a}–${Number(m[3])}` : `${a}–${shortDateLabel(to) ?? to}`
  }
  return `${a}–${shortDateLabel(to) ?? to}`
}

export function monthLabel(year: number, month: number): string {
  return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date(year, month, 1))
}

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export interface MonthCell { d: string; outside: boolean }

export function monthGrid(year: number, month: number): MonthCell[] {
  const cells: MonthCell[] = []
  const firstDow = new Date(year, month, 1).getDay()
  const prevCount = new Date(year, month, 0).getDate()
  for (let i = firstDow - 1; i >= 0; i--) cells.push({ d: todayCivil(new Date(year, month - 1, prevCount - i)), outside: true })
  const count = new Date(year, month + 1, 0).getDate()
  for (let d = 1; d <= count; d++) cells.push({ d: `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`, outside: false })
  let n = 1
  while (cells.length % 7 !== 0) cells.push({ d: todayCivil(new Date(year, month + 1, n++)), outside: true })
  return cells
}

export function daySheetHint(pending: { from: string; to: string } | null): string {
  if (!pending) return FIND_R4_COPY.dayHint
  if (pending.to === pending.from) return FIND_R4_COPY.dayHintPicked.replace('{date}', shortDateLabel(pending.from) ?? pending.from)
  return FIND_R4_COPY.dayHintRange.replace('{range}', dateFilterLabel(pending.from, pending.to))
}

export function weekendRange(today = todayCivil()): { from: string; to: string } | null {
  const m = CIVIL_RE.exec(today)
  if (!m) return null
  const sat = addCivilDays(today, (6 - new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay() + 7) % 7)
  const sun = sat ? addCivilDays(sat, 1) : null
  return sat && sun ? { from: sat, to: sun } : null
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

export function cardHref(card: Pick<FindCard, 'target' | 'startsAt' | 'timezone' | 'link'>, forPlayerId?: string | null): string | null {
  if (card.target.kind === 'openTime') {
    if (!card.link.startsWith('/') || card.link.startsWith('//')) return null
    if (!forPlayerId || !SAFE_ID.test(forPlayerId)) return card.link
    const hash = card.link.indexOf('#')
    const base = hash < 0 ? card.link : card.link.slice(0, hash)
    const frag = hash < 0 ? '' : card.link.slice(hash)
    return `${base}${base.includes('?') ? '&' : '?'}for=${forPlayerId}${frag}`
  }
  const { kind, id } = card.target
  if (!SAFE_ID.test(id)) return null
  if (kind === 'event') return `/e/${id}`
  if (kind !== 'session') return null
  const day = card.startsAt ? civilDayInZone(card.startsAt, card.timezone) : null
  const base = day ? `/s/${id}?date=${day}` : `/s/${id}`
  const forParam = forPlayerId && SAFE_ID.test(forPlayerId) ? `${base.includes('?') ? '&' : '?'}for=${forPlayerId}` : ''
  return withFrom(`${base}${forParam}`, FIND_ORIGIN)
}

export function offeredStatus(card: { offeredPlayers?: FindCard['offeredPlayers'] }, childIds: readonly string[] = []): string | null {
  const players = card.offeredPlayers ?? []
  if (players.length === 0) return null
  const kids = new Set(childIds)
  return spotOpenedLabel(players.filter((p) => kids.has(p.playerId)).map((p) => firstName(p.name).trim()).filter(Boolean))
}

export function invitedStatus(card: { invitedPlayers?: FindCard['invitedPlayers'] }, childIds: readonly string[] = []): string | null {
  const players = card.invitedPlayers ?? []
  if (players.length === 0) return null
  const kids = new Set(childIds)
  const names = players.map((p) => ({ id: p.playerId, name: firstName(p.name).trim() })).filter((p) => p.name && kids.has(p.id))
  if (names.length !== players.length || names.length === 0) return FIND_R4_COPY.invited
  if (names.length === 1) return FIND_R4_COPY.invitedChild.replace('{name}', names[0].name)
  const joined = names.length === 2 ? `${names[0].name} and ${names[1].name}` : `${names.slice(0, -1).map((n) => n.name).join(', ')} and ${names[names.length - 1].name}`
  return FIND_R4_COPY.invitedTogether.replace('{names}', joined)
}

export function civilDayInZone(at: Date | string, timeZone: string): string | null {
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) return null
  try {
    const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
    const get = (type: string): string | null => parts.find((p) => p.type === type)?.value ?? null
    const y = get('year')
    const m = get('month')
    const d = get('day')
    return y && m && d ? `${y}-${m}-${d}` : null
  } catch {
    return null
  }
}

export function enrolledInLabel(card: Pick<FindCard, 'booked' | 'enrolled'>, childIds: readonly string[] = []): string | null {
  const enrolled = card.enrolled ?? []
  if (card.booked !== true || enrolled.length === 0) return null
  const kids = new Set(childIds)
  const names = enrolled.map((e) => ({ id: e.playerId, name: firstName(e.name).trim() })).filter((e) => e.name && kids.has(e.id))
  if (names.length !== enrolled.length || names.length === 0) return null
  if (names.length === 1) return FIND_R4_COPY.enrolledIn.replace('{name}', names[0].name)
  const joined = names.length === 2 ? `${names[0].name} and ${names[1].name}` : `${names.slice(0, -1).map((n) => n.name).join(', ')} and ${names[names.length - 1].name}`
  return FIND_R4_COPY.enrolledTogether.replace('{names}', joined)
}

const SAFE_SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/

export function playerHref(player: Pick<FindPlayer, 'target'>): string | null {
  const { kind, slug, userId, href } = player.target
  if (kind === 'provider') return slug && SAFE_SLUG.test(slug) && href === `/p/${slug}` ? withFrom(href, FIND_ORIGIN) : null
  if (kind === 'adult') return userId && SAFE_ID.test(userId) && href === `/players/${userId}` ? href : null
  return null
}

export type FindRowIcon = 'group' | 'camp' | 'tournament'

export interface SessionRowLines {
  timeStart: string | null
  timeEnd: string | null
  title: string
  icon: FindRowIcon | null
  lines: string[]
  status: string
}

const join = (parts: (string | null | undefined | false)[]): string => parts.filter((p): p is string => Boolean(p)).join(' · ')

export const isSlotCard = (card: Pick<FindCard, 'lessonKind'>): boolean => card.lessonKind === 'private' || card.lessonKind === 'hitting'

export function clockLabel(at: Date | string | null, timeZone: string): string | null {
  if (!at) return null
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) return null
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).formatToParts(date)
    const get = (type: string): string | null => parts.find((p) => p.type === type)?.value ?? null
    const hour = get('hour')
    const minute = get('minute')
    const period = get('dayPeriod')
    if (!hour || !minute || !period) return null
    return `${minute === '00' ? hour : `${hour}:${minute}`} ${period.toUpperCase()}`
  } catch {
    return null
  }
}

export function occurrenceDay(at: Date | string | null, timeZone: string): string | null {
  if (!at) return null
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) return null
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(date)
  } catch {
    return null
  }
}

export function sessionRow(card: FindCard, childIds: readonly string[] = []): SessionRowLines {
  const slot = isSlotCard(card)
  const lines = slot
    ? [card.typeText, join([occurrenceDay(card.startsAt, card.timezone) ?? card.occurrenceText ?? card.rangeText ?? card.whenText, card.priceText])]
    : card.kind === 'session'
      ? [card.typeText, join([card.scheduleText ?? card.recurrence ?? card.rangeText ?? card.occurrenceText ?? card.whenText, card.levelText]), join([card.providerName, card.priceText])]
      : [card.typeText, join([card.rangeText ?? card.whenText, card.providerName, card.priceText])]
  if (card.kidsOnly) lines.push(FIND_R4_COPY.kidsOnly)
  const opened = slot ? null : offeredStatus(card, childIds)
  const named = slot ? null : enrolledInLabel(card, childIds)
  const invite = slot ? null : invitedStatus(card, childIds)
  const waitlisted = card.waitlistPosition !== null && card.waitlistPosition !== undefined
    ? FIND_R4_COPY.onWaitlist.replace('{n}', String(card.waitlistPosition))
    : null
  const status = opened ?? invite ?? named
    ?? (card.booked === true ? FIND_R4_COPY.bookedSelf : waitlisted ?? (card.availability === 'waitlist' ? FIND_R4_COPY.full : slot ? FIND_R4_COPY.available : (card.spotsText ?? FIND_R4_COPY.available)))
  return {
    timeStart: clockLabel(card.startsAt, card.timezone),
    timeEnd: clockLabel(card.endsAt, card.timezone),
    title: slot ? card.providerName : card.title,
    icon: card.kind === 'camp' ? 'camp' : card.kind === 'tournament' ? 'tournament' : slot ? null : 'group',
    lines,
    status,
  }
}

export function visibleSessions(cards: readonly FindCard[]): FindCard[] {
  return cards.filter((c) => !(isSlotCard(c) && c.booked === true))
}

export function playerLine(player: Pick<FindPlayer, 'roleLabel' | 'ratingText' | 'city' | 'username'>): string {
  return join([player.roleLabel, player.ratingText, player.city, player.username ? `@${player.username}` : null])
}
