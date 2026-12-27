import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { addDays } from '@/lib/time'
import type { ScopeItem } from '@/lib/calendar-scope'
import { movesTime } from '@/lib/calendar-scope'

const AGENDA_DAYS = 21
export const LATER_SPAN = 21
export const AGENDA_SPAN = 92
export const EARLIER_DAYS = 7

export interface AgendaDay { date: string; title: string; items: ScopeItem[]; emptyToday: boolean }

const dateLabel = (date: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${date}T00:00:00Z`))

export function agendaTitle(date: string, today: string): string {
  const label = dateLabel(date)
  return date === today ? COACH_CALENDAR_COPY.today.replace('{date}', label) : date === addDays(today, 1) ? COACH_CALENDAR_COPY.tomorrow.replace('{date}', label) : label
}

export interface AgendaWindow { extraDays?: number; skipEmptyToday?: boolean; extend?: boolean }

export function buildAgenda(items: ScopeItem[], today: string, window: AgendaWindow = {}): AgendaDay[] {
  const extraDays = window.extraDays ?? 0
  const spanEnd = addDays(today, AGENDA_DAYS - 1 + extraDays)
  const spanStart = extraDays > 0 ? addDays(today, AGENDA_DAYS - 1 + extraDays - LATER_SPAN) : addDays(today, -1)
  let end = spanEnd
  if (window.extend && !items.some((x) => x.date > spanStart && x.date <= spanEnd)) {
    const next = items.filter((x) => x.date > spanEnd).map((x) => x.date).sort()[0]
    if (next) end = next
  }
  const days: AgendaDay[] = []
  for (let date = today; date <= end; date = addDays(date, 1)) {
    const day = items.filter((x) => x.date === date)
    if (!day.length && date !== today) continue
    days.push({ date, title: agendaTitle(date, today), items: day, emptyToday: !day.length })
  }
  if (window.skipEmptyToday && days.some((d) => !d.emptyToday)) return days.filter((d) => !d.emptyToday)
  return days
}

export function buildEarlier(items: ScopeItem[], today: string): AgendaDay[] {
  const days: AgendaDay[] = []
  for (let i = EARLIER_DAYS; i >= 1; i--) {
    const date = addDays(today, -i)
    const day = items.filter((x) => x.date === date)
    if (!day.length) continue
    days.push({ date, title: agendaTitle(date, today), items: day, emptyToday: false })
  }
  return days
}


const DASHED = new Set(['invited', 'requested', 'waitlisted', 'offered', 'held'])
export const isDashed = (item: ScopeItem) => DASHED.has(item.status?.key ?? '') || movesTime(item.pendingMove)
