import { isCivilDate } from '@/lib/calendar-origin'
import { weekStartOf } from '@/lib/calendar-days'
import { addDays } from '@/lib/time'

const CALENDAR_VIEWS = ['list', 'day', 'week', 'month'] as const
export type CalendarView = (typeof CALENDAR_VIEWS)[number]
export const CALENDAR_VIEW_COOKIE = 'calendar_view'
export const CALENDAR_RETURN_COOKIE = 'calendar_return'
export const CALENDAR_SCOPE_COOKIE = 'calendar_scope'
export const CALENDAR_VIEW_LABELS: Record<CalendarView, string> = { list: 'List', day: 'Day', week: 'Week', month: 'Month' }
const CALENDAR_RANGE_DAYS = 366
export const WEEK_START = 0

export interface CalendarState { view: CalendarView; date: string; who: string | null }

const isView = (v: string | null | undefined): v is CalendarView => CALENDAR_VIEWS.includes(v as CalendarView)
const isDate = (d: string | null | undefined): d is string => typeof d === 'string' && isCivilDate(d)

export function calendarState(
  params: { view?: string; date?: string; who?: string },
  { today, saved, savedDate, savedWho, fallback, available }: { today: string; saved: string | null | undefined; savedDate?: string | null; savedWho?: string | null; fallback: CalendarView; available: readonly CalendarView[] },
): CalendarState {
  const view = [params.view, saved].find((v): v is CalendarView => isView(v) && available.includes(v)) ?? fallback
  const min = addDays(today, -CALENDAR_RANGE_DAYS)
  const max = addDays(today, CALENDAR_RANGE_DAYS)
  const clamp = (d: string) => (d < min ? min : d > max ? max : d)
  const fresh = isDate(savedDate) && weekStartOf(savedDate) === weekStartOf(today) ? savedDate : null
  const date = isDate(params.date) ? clamp(params.date) : fresh ?? today
  const who = params.who?.trim() || (fresh && savedWho?.trim()) || null
  return { view, date, who }
}

export function calendarHref({ view, date, who, now, later, type }: Partial<CalendarState> & { now?: string; later?: number; type?: string }): string {
  const query = new URLSearchParams()
  if (view) query.set('view', view)
  if (date) query.set('date', date)
  if (who) query.set('who', who)
  if (now) query.set('now', now)
  if (later) query.set('later', String(later))
  if (type && type !== 'all') query.set('type', type)
  const text = query.toString()
  return text ? `/calendar?${text}` : '/calendar'
}

export function inCalendarRange(date: string, today: string): boolean {
  return date >= addDays(today, -CALENDAR_RANGE_DAYS) && date <= addDays(today, CALENDAR_RANGE_DAYS)
}
