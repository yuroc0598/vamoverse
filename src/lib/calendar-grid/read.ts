import type { AvailabilityDay, AvailabilityRead, CourtResolution } from '@/server/modules/availability/derive'
import { buildDay, detailBlockers, type BlockLike, type DayModel, type GridItem, type ItemLike } from './model'
import { itemModeOf } from './mode'
import { parseInstant } from './instant'

export interface SourceItem extends ItemLike {
  href: string | null
}

export interface SourceDay {
  date: string
  title: string
  isToday: boolean
  items: SourceItem[]
}

export interface FragmentInfo {
  key: string
  occurrenceKey: string
  recurrence: 'weekly' | 'once'
  court: CourtResolution
  startsAt: string
  endsAt: string
  startTime: string
  endTime: string
  bookable: boolean
}

export interface GridDay {
  date: string
  title: string
  isToday: boolean
  model: DayModel
  fragments: Record<string, FragmentInfo>
  unknownBecause: string | null
  past: boolean
  blockable: boolean
}

export interface GridMeta {
  timezone: string
  asOf: string
  role: AvailabilityRead['role']
  minimumMinutes: number | null
  gapMinutes: number
  courts: AvailabilityRead['courts']
  prerequisite: AvailabilityRead['prerequisite']
  capabilities: AvailabilityRead['capabilities']
  blockAllowed: boolean
}

export interface GridView {
  meta: GridMeta
  days: GridDay[]
}

export type GridUnavailable = { ok: false; reason: 'read_failed' | 'range_mismatch' | 'day_unusable' | 'writes_not_enabled'; dates: string[] }
export type GridResult = ({ ok: true } & GridView) | GridUnavailable

const sameInstant = (a: unknown, b: unknown): boolean => {
  const x = parseInstant(a instanceof Date ? a.toISOString() : a)
  const y = parseInstant(b instanceof Date ? b.toISOString() : b)
  return x !== null && y !== null && x === y
}

function blocksOf(day: AvailabilityDay, items: SourceItem[]): BlockLike[] {
  const busy = day.busy.map((b) => ({ id: b.id, startsAt: b.startsAt, endsAt: b.endsAt }))
  const loose = day.occupied
    .filter((o) => !items.some((i) => sameInstant(i.startsAt, o.startsAt) && sameInstant(i.endsAt, o.endsAt)))
    .map((o) => ({ id: `occupied:${o.startsAt}`, startsAt: o.startsAt, endsAt: o.endsAt }))
  return [...busy, ...loose]
}

function availabilityOf(day: AvailabilityDay): { availability: unknown; fragments: Record<string, FragmentInfo> } {
  if (day.state !== 'known') return { availability: { state: 'unknown' }, fragments: {} }
  const fragments: Record<string, FragmentInfo> = {}
  const list: { key: string; startsAt: string; endsAt: string }[] = []
  for (const occurrence of day.occurrences) {
    for (const f of occurrence.fragments) {
      list.push({ key: f.fragmentId, startsAt: f.startsAt, endsAt: f.endsAt })
      fragments[f.fragmentId] = {
        key: f.fragmentId, occurrenceKey: occurrence.key, recurrence: occurrence.recurrence, court: occurrence.court,
        startsAt: f.startsAt, endsAt: f.endsAt, startTime: f.startTime, endTime: f.endTime, bookable: f.bookable,
      }
    }
  }
  return { availability: list.length ? { state: 'known', fragments: list } : { state: 'empty' }, fragments }
}

export function gridFrom(input: { read: AvailabilityRead | null; days: SourceDay[]; dates: string[] }): GridResult {
  const { read, days, dates } = input
  if (!read) return { ok: false, reason: 'read_failed', dates }
  const byDate = new Map(read.days.map((d) => [d.date, d]))
  if (days.length !== dates.length || days.some((d, i) => d.date !== dates[i]) || dates.some((d) => !byDate.has(d))) return { ok: false, reason: 'range_mismatch', dates }
  const out: GridDay[] = []
  const unusable: string[] = []
  for (const day of days) {
    const a = byDate.get(day.date)!
    const { availability, fragments } = availabilityOf(a)
    const model = buildDay({
      date: day.date, timeZone: read.timezone, bounds: { startsAt: a.startsAt, endsAt: a.endsAt },
      items: day.items, blocks: blocksOf(a, day.items), availability,
      hrefOf: (item) => day.items.find((i) => i.id === item.id)?.href ?? null,
    })
    if (model.status !== 'ok' || detailBlockers(model, (item: GridItem) => itemModeOf(model, item)).length > 0) unusable.push(day.date)
    out.push({ date: day.date, title: day.title, isToday: day.isToday, model, fragments, unknownBecause: a.unknownBecause, past: a.past, blockable: (a as unknown as { blockable?: unknown }).blockable === true })
  }
  if (unusable.length) return { ok: false, reason: 'day_unusable', dates: unusable }
  const minutes = read.minimum.minutes
  return {
    ok: true,
    meta: { timezone: read.timezone, asOf: read.asOf, role: read.role, minimumMinutes: minutes, gapMinutes: read.gapMinutes, courts: read.courts, prerequisite: read.prerequisite, capabilities: read.capabilities, blockAllowed: capabilityAllowed(read, 'block') },
    days: out,
  }
}

const capabilityAllowed = (read: AvailabilityRead, key: string): boolean =>
  (read.capabilities as unknown as Record<string, { allowed?: unknown } | undefined>)[key]?.allowed === true

export const writesEnabled = (meta: GridMeta): boolean => meta.capabilities.create.allowed && meta.capabilities.edit.allowed && meta.capabilities.remove.allowed
