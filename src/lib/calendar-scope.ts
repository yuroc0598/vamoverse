import type { CalendarList, ListItem, SeriesInfo } from '@/api/types.gen'

type CalendarListRead = CalendarList

interface ScopeChip { key: string; label: string; color: number | null; photoUrl?: string | null }
export interface ScopeItem {
  id: string
  kind: 'lesson' | 'group' | 'hitting' | 'camp' | 'tournament'
  date: string
  startsAt: string
  endsAt: string
  title: string
  place: string | null
  who: string | null
  zoneNote: string | null
  pay: { key: string; label: string } | null
  kindDetail?: string | null
  priceCents?: number | null
  photoUrl?: string | null
  whoPhotos?: string[] | null
  whoTotal?: number | null
  series?: SeriesInfo | null
  status: { key: string; label: string } | null
  clash: string | null
  path: string
  bookingId?: string | null
  whose: { key: string; label: string; color: number }
}
export interface CalendarScope {
  today: string
  signature: string
  chips: ScopeChip[]
  items: ScopeItem[]
  empty: { text: string; action: { label: string; path: string } } | null
}

const SCOPE_ALL = 'all'

const ROLE_KEYS = new Set(['teach', 'me'])

export function scopeOf(list: CalendarListRead, marker: string): CalendarScope {
  const keys = new Map<string, string>()
  let kids = 0
  for (const key of [...list.chips.map((c) => c.key), ...list.items.map((i) => i.whose.key)]) {
    if (key === SCOPE_ALL || keys.has(key)) continue
    keys.set(key, ROLE_KEYS.has(key) ? key : `kid${kids++}`)
  }
  const chips = list.chips.map((c) => ({ key: c.key === SCOPE_ALL ? SCOPE_ALL : keys.get(c.key)!, label: c.label, color: c.color, ...(c.key === 'me' ? { photoUrl: c.photoUrl ?? null } : {}) }))
  const items = list.items.map((i) => ({
    id: i.id, kind: i.kind, date: i.date, startsAt: new Date(i.startsAt).toISOString(), endsAt: new Date(i.endsAt).toISOString(), title: i.title, place: i.place, who: i.who, zoneNote: i.zoneNote,
    pay: i.pay, kindDetail: kindDetailOf(i), priceCents: priceOf(i), bookingId: i.link.bookingId ?? null, series: seriesOf(i), photoUrl: i.photoUrl ?? null, whoPhotos: whoPhotosOf(i), whoTotal: whoTotalOf(i), status: i.status, clash: i.clash, path: i.path, whose: { key: keys.get(i.whose.key)!, label: i.whose.label, color: i.whose.color },
  }))
  const signature = `${marker}|${chips.map((c) => `${c.key}:${c.label}`).join('|')}`
  return { today: list.today, signature, chips: chips.length > 1 ? chips : [], items, empty: list.empty }
}

// The three item kinds carry different extras; read them with `in` so the union narrows.
const kindDetailOf = (i: ListItem): string | null => ('kindDetail' in i ? i.kindDetail : null)
const priceOf = (i: ListItem): number | null => ('priceCents' in i ? i.priceCents : null)
const seriesOf = (i: ListItem): SeriesInfo | null => ('series' in i ? (i.series ?? null) : null)
const whoPhotosOf = (i: ListItem): string[] | null => ('whoPhotos' in i ? i.whoPhotos : null)
const whoTotalOf = (i: ListItem): number | null => ('whoTotal' in i ? i.whoTotal : null)

export type CalendarTypeKey = 'all' | 'private' | 'group' | 'hitting' | 'camp' | 'tournament'

export const TYPE_OPTIONS: { key: CalendarTypeKey; label: string; short: string }[] = [
  { key: 'all', label: 'All types', short: 'All types' },
  { key: 'private', label: 'Private lessons', short: 'Private' },
  { key: 'group', label: 'Group lessons', short: 'Group' },
  { key: 'hitting', label: 'Paid hitting', short: 'Hitting' },
  { key: 'camp', label: 'Camps', short: 'Camps' },
  { key: 'tournament', label: 'Tournaments', short: 'Tournaments' },
]

export function typeMatch(item: { kind: ScopeItem['kind']; kindDetail?: string | null; priceCents?: number | null }, t: CalendarTypeKey): boolean {
  switch (t) {
    case 'all': return true
    case 'private': return (item.kindDetail ?? null) === 'private'
    case 'group': return item.kind === 'group'
    case 'hitting': return item.kind === 'hitting' && (item.priceCents ?? 0) > 0
    case 'camp': return item.kind === 'camp'
    case 'tournament': return item.kind === 'tournament'
    default: return true
  }
}

const held: { signature: string; key: string }[] = []

export function holdChip(signature: string, key: string): void {
  held.length = 0
  held.push({ signature, key })
}

export function heldChip(signature: string): string | null {
  const hit = held[0]
  if (!hit) return null
  if (hit.signature !== signature) { held.length = 0; return null }
  return hit.key
}

export function selectedKey(chips: { key: string }[], selected: string | null): string {
  return selected && selected !== SCOPE_ALL && chips.some((c) => c.key === selected) ? selected : SCOPE_ALL
}

export function inScope<T extends { whose: { key: string } }>(items: T[], selected: string): T[] {
  return selected === SCOPE_ALL ? items : items.filter((i) => i.whose.key === selected)
}
