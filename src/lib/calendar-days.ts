import { dayFrame } from '@/lib/calendar-grid/frame'
import { buildDay, UNKNOWN, visibleRange, type DayModel, type GridItem, type ItemLike } from '@/lib/calendar-grid/model'
import { whoseColor, isDashed } from '@/lib/calendar-agenda'
import type { ScopeItem } from '@/lib/calendar-scope'
import { addDays, weekdayOf } from '@/lib/time'

export const weekStartOf = (date: string) => addDays(date, -weekdayOf(date))
export const weekDatesOf = (date: string) => Array.from({ length: 7 }, (_, i) => addDays(weekStartOf(date), i))

const KIND: Record<ScopeItem['kind'], ItemLike['kind']> = { lesson: 'lesson', group: 'group_lesson', hitting: 'hitting', camp: 'camp', tournament: 'tournament' }

export function itemLikeOf(item: ScopeItem): ItemLike {
  return { id: item.id, kind: KIND[item.kind], title: item.title, startsAt: item.startsAt, endsAt: item.endsAt, cancelled: item.status?.key === 'cancelled', statusLabel: item.status && item.status.key !== 'cancelled' ? item.status.label : null }
}

export function dayModelOf(date: string, zone: string, items: ScopeItem[]): DayModel {
  const frame = dayFrame(date, zone)
  const bounds = frame.supported ? { startsAt: new Date(frame.startMs).toISOString(), endsAt: new Date(frame.endMs).toISOString() } : { startsAt: null, endsAt: null }
  const inDay = frame.supported ? items.filter((i) => Date.parse(i.endsAt) > frame.startMs && Date.parse(i.startsAt) < frame.endMs) : items
  const hrefs = new Map(inDay.map((i) => [i.id, i.path]))
  return buildDay({ date, timeZone: zone, bounds, items: inDay.map(itemLikeOf), blocks: [], availability: UNKNOWN, hrefOf: (i) => hrefs.get(i.id) ?? null })
}

export function weekRangeOf(models: DayModel[]): { fromMin: number; toMin: number } | null {
  const usable = models.filter((m) => m.status === 'ok' && m.frame.lengthMin === 24 * 60)
  const ranges = usable.map((m) => visibleRange(m.frame, m.items.filter((i) => !i.cancelled)))
  return ranges.length ? { fromMin: Math.min(...ranges.map((r) => r.fromMin)), toMin: Math.max(...ranges.map((r) => r.toMin)) } : null
}

export function toneFor(items: ScopeItem[]): (item: GridItem) => string | null {
  const byId = new Map(items.map((i) => [i.id, i]))
  return (item) => {
    const source = byId.get(item.id)
    if (!source) return null
    const color = whoseColor(source.whose.color)
    return isDashed(source) ? `border-dashed border-[1.5px] bg-white ${color.ink} ${color.edge}` : `${color.fill} ${color.ink} ${color.edge}`
  }
}
