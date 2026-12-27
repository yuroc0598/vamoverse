import type { CalendarList, ListItem, SeriesInfo } from '@/api/types.gen'

type CalendarListRead = CalendarList

interface ScopeChip { key: string; label: string; color: number | null; photoUrl?: string | null }
export interface PendingMoveCounts { accepted: number; declined: number; pending: number; total: number }
export interface PendingMoveInfo { changeId: string; which: 'current' | 'new'; changes: Array<'time' | 'place'>; waitingFor: string | null; counts: PendingMoveCounts | null; yourTurn?: boolean | null }
export const movesTime = (m: PendingMoveInfo | null | undefined): m is PendingMoveInfo => !!m && m.changes.includes('time')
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
  payTagText?: string | null
  payTagKind?: string | null
  notPaid?: string | null
  capacity?: number | null
  status: { key: string; label: string } | null
  clash: string | null
  cancelReason?: string | null
  path: string
  bookingId?: string | null
  bookingIds?: string[] | null
  sessionId?: string | null
  eventDayId?: string | null
  pendingMove?: PendingMoveInfo | null
  whose: { key: string; label: string; color: number }
}
export interface CalendarScope {
  today: string
  signature: string
  chips: ScopeChip[]
  items: ScopeItem[]
  empty: { text: string; action: { label: string; path: string } } | null
}

export const SCOPE_ALL = 'all'

const ROLE_KEYS = new Set(['teach', 'me'])

export function keyMapOf(list: CalendarListRead): Map<string, string> {
  const keys = new Map<string, string>()
  let kids = 0
  for (const key of [...list.chips.map((c) => c.key), ...list.items.map((i) => i.whose.key)]) {
    if (key === SCOPE_ALL || keys.has(key)) continue
    keys.set(key, ROLE_KEYS.has(key) ? key : `kid${kids++}`)
  }
  return keys
}

export function opaqueKeyFor(list: CalendarListRead, raw: string): string | null {
  if (raw === SCOPE_ALL || ROLE_KEYS.has(raw)) return raw
  return keyMapOf(list).get(raw) ?? null
}

export function validWho(chips: ScopeChip[], raw: string | null): string | null {
  if (!raw) return null
  return chips.some((c) => c.key === raw || c.label === raw) ? raw : null
}

export function scopeOf(list: CalendarListRead, marker: string): CalendarScope {
  const keys = keyMapOf(list)
  const chips = list.chips.map((c) => ({ key: c.key === SCOPE_ALL ? SCOPE_ALL : keys.get(c.key)!, label: c.label, color: c.color, ...(c.key === 'me' ? { photoUrl: c.photoUrl ?? null } : {}) }))
  const items = list.items.map((i) => ({
    id: i.id, kind: i.kind, date: i.date, startsAt: new Date(i.startsAt).toISOString(), endsAt: new Date(i.endsAt).toISOString(), title: i.title, place: i.place, who: i.who, zoneNote: i.zoneNote,
    pay: i.pay, kindDetail: kindDetailOf(i), priceCents: priceOf(i), bookingId: i.link.bookingId ?? null, sessionId: i.link.sessionId ?? null, eventDayId: i.link.eventId != null && i.link.dayId != null ? `${i.link.eventId}:${i.link.dayId}` : null, series: seriesOf(i), photoUrl: i.photoUrl ?? null, whoPhotos: whoPhotosOf(i), whoTotal: whoTotalOf(i), payTagText: 'payTag' in i ? i.payTag?.text ?? null : null, payTagKind: 'payTag' in i ? i.payTag?.kind ?? null : null, notPaid: 'notPaid' in i ? i.notPaid : null, capacity: 'capacity' in i ? i.capacity ?? null : null, status: i.status, clash: i.clash, cancelReason: 'cancelReason' in i ? i.cancelReason?.label ?? null : null, path: i.path, pendingMove: (i as unknown as { pendingMove?: PendingMoveInfo | null }).pendingMove ?? null, whose: { key: keys.get(i.whose.key)!, label: i.whose.label, color: i.whose.color },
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

const mergeKeyOf = (i: ScopeItem): string | null => {
  const session = i.sessionId ?? i.eventDayId
  if (session == null || i.whose.key === 'teach' || i.whose.key === 'me' || i.whose.key === SCOPE_ALL) return null
  return `${session} | ${i.status?.key ?? ''} | ${i.pendingMove?.changeId ?? ''} | ${i.pendingMove?.which ?? ''} | ${i.startsAt}`
}

const PAY_FIRST = ['not_paid', 'pay_at_court', 'sent', 'paid']

export function mergeSessionItems(items: ScopeItem[], order: readonly string[] = []): ScopeItem[] {
  const rank = (key: string) => { const i = order.indexOf(key); return i < 0 ? Number.MAX_SAFE_INTEGER : i }
  const groups = new Map<string, ScopeItem[]>()
  for (const i of items) {
    const key = mergeKeyOf(i)
    if (!key) continue
    const list = groups.get(key)
    if (list) list.push(i)
    else groups.set(key, [i])
  }
  const mergedOf = new Map<string, ScopeItem>()
  for (const [key, list] of groups) {
    if (list.length < 2) continue
    const whoses = list.map((m) => m.whose.key)
    if (new Set(whoses).size !== whoses.length) continue
    const first = list[0]
    const pairs = list.map((m, i) => ({ kid: (m.who ?? '').split('·')[0]?.trim() ?? '', key: m.whose.key, i })).filter((p) => p.kid !== '')
    pairs.sort((a, b) => rank(a.key) - rank(b.key) || a.i - b.i)
    const kids = pairs.map((p) => p.kid)
    const coach = (first.who ?? '').split('·').slice(1).map((s) => s.trim()).filter(Boolean).join(' · ')
    const names = kids.length > 2 ? `${kids.slice(0, -1).join(', ')} and ${kids[kids.length - 1]}` : kids.join(' and ')
    const pays = list.map((m) => m.pay).filter((p) => p != null)
    const pay = [...pays].sort((a, b) => PAY_FIRST.indexOf(a!.key) - PAY_FIRST.indexOf(b!.key))[0] ?? null
    const opens = list.find((m) => m.pay?.key === pay?.key) ?? first
    const clashes = [...new Set(list.map((m) => m.clash).filter((c) => c != null))]
    mergedOf.set(key, {
      ...first, path: opens.path, who: coach ? `${names} · ${coach}` : names, pay,
      bookingIds: list.map((m) => m.bookingId).filter((b) => b != null),
      clash: clashes.length ? clashes.join(' · ') : null,
    })
  }
  if (!mergedOf.size) return items
  const emitted = new Set<string>()
  const out: ScopeItem[] = []
  for (const i of items) {
    const key = mergeKeyOf(i)
    const merged = key ? mergedOf.get(key) : undefined
    if (merged) {
      if (!emitted.has(key!)) { emitted.add(key!); out.push(merged) }
    } else out.push(i)
  }
  return out
}
