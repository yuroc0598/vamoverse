import { dayFrame } from '@/lib/calendar-grid/frame'
import { buildDay, UNKNOWN, visibleRange, type DayModel, type ItemLike } from '@/lib/calendar-grid/model'
import type { ScopeItem } from '@/lib/calendar-scope'
import { SCOPE_ALL } from '@/lib/calendar-scope'
import { coachStateOf, payLabelOf, rowTitleOf } from '@/lib/calendar-row'
import { addDays, weekdayOf } from '@/lib/time'

export const weekStartOf = (date: string) => addDays(date, -weekdayOf(date))
export const weekDatesOf = (date: string) => Array.from({ length: 7 }, (_, i) => addDays(weekStartOf(date), i))

const KIND: Record<ScopeItem['kind'], ItemLike['kind']> = { lesson: 'lesson', group: 'group_lesson', hitting: 'hitting', camp: 'camp', tournament: 'tournament' }

const kidOf = (item: ScopeItem): string | null => {
  if (item.whose.key === 'teach' || item.whose.key === 'me' || item.whose.key === SCOPE_ALL) return null
  const kid = (item.who ?? '').split('·')[0]?.trim() ?? ''
  return kid === '' ? null : kid
}

export function itemLikeOf(item: ScopeItem): ItemLike {
  return { id: item.id, kind: KIND[item.kind], kid: kidOf(item), title: rowTitleOf({ title: item.title, kind: item.kind, who: item.who, teach: item.whose.key === 'teach', capacity: item.capacity }), startsAt: item.startsAt, endsAt: item.endsAt, cancelled: item.status?.key === 'cancelled', statusLabel: item.status && item.status.key !== 'cancelled' ? item.status.label : null, pay: payLabelOf(item.pay) ?? coachStateOf({ kind: item.kind, who: item.who, payTagText: item.payTagText ?? null, payTagKind: item.payTagKind ?? null, notPaid: item.notPaid ?? null }), entryId: item.bookingId ?? null, entryIds: item.bookingIds ?? null, pendingMove: item.pendingMove ? { changeId: item.pendingMove.changeId, which: item.pendingMove.which, changes: item.pendingMove.changes, waitingFor: item.pendingMove.waitingFor, counts: item.pendingMove.counts, yourTurn: item.pendingMove.yourTurn } : null }
}

export function dayModelOf(date: string, zone: string, items: ScopeItem[]): DayModel {
  const frame = dayFrame(date, zone)
  const bounds = frame.supported ? { startsAt: new Date(frame.startMs).toISOString(), endsAt: new Date(frame.endMs).toISOString() } : { startsAt: null, endsAt: null }
  const inDay = (frame.supported ? items.filter((i) => Date.parse(i.endsAt) > frame.startMs && Date.parse(i.startsAt) < frame.endMs) : items).filter((i) => i.status?.key !== 'off_class')
  const hrefs = new Map(inDay.map((i) => [i.id, i.path]))
  return buildDay({ date, timeZone: zone, bounds, items: inDay.map(itemLikeOf), blocks: [], availability: UNKNOWN, hrefOf: (i) => hrefs.get(i.id) ?? null })
}

export function weekRangeOf(models: DayModel[]): { fromMin: number; toMin: number } | null {
  const usable = models.filter((m) => m.status === 'ok' && m.frame.lengthMin === 24 * 60)
  const ranges = usable.map((m) => visibleRange(m.frame, m.items.filter((i) => !i.cancelled)))
  return ranges.length ? { fromMin: Math.min(...ranges.map((r) => r.fromMin)), toMin: Math.max(...ranges.map((r) => r.toMin)) } : null
}
