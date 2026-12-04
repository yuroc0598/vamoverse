import type { calendarList } from '@/server/modules/calendar/list'

type CalendarListRead = Awaited<ReturnType<typeof calendarList>>

interface ScopeChip { key: string; label: string; color: number | null }
export interface ScopeItem {
  id: string
  date: string
  startsAt: string
  endsAt: string
  title: string
  place: string | null
  who: string | null
  zoneNote: string | null
  pay: { key: string; label: string } | null
  status: { key: string; label: string } | null
  clash: string | null
  path: string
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

export function scopeOf(list: CalendarListRead): CalendarScope {
  const keys = new Map<string, string>()
  let kids = 0
  for (const chip of list.chips) {
    if (chip.key === SCOPE_ALL) continue
    keys.set(chip.key, chip.key === 'teach' || chip.key === 'me' ? chip.key : `kid${kids++}`)
  }
  const chips = list.chips.map((c) => ({ key: c.key === SCOPE_ALL ? SCOPE_ALL : keys.get(c.key)!, label: c.label, color: c.color }))
  const items = list.items.map((i) => ({
    id: i.id, date: i.date, startsAt: new Date(i.startsAt).toISOString(), endsAt: new Date(i.endsAt).toISOString(), title: i.title, place: i.place, who: i.who, zoneNote: i.zoneNote,
    pay: i.pay, status: i.status, clash: i.clash, path: i.path, whose: { key: keys.get(i.whose.key) ?? i.whose.key, label: i.whose.label, color: i.whose.color },
  }))
  const signature = chips.map((c) => `${c.key}:${c.label}`).join('|')
  return { today: list.today, signature, chips: chips.length > 1 ? chips : [], items, empty: list.empty }
}

export function selectedKey(chips: { key: string }[], selected: string | null): string {
  return selected && selected !== SCOPE_ALL && chips.some((c) => c.key === selected) ? selected : SCOPE_ALL
}

export function inScope<T extends { whose: { key: string } }>(items: T[], selected: string): T[] {
  return selected === SCOPE_ALL ? items : items.filter((i) => i.whose.key === selected)
}
