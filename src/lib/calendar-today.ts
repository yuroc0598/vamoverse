import { weekDatesOf } from './calendar-days'
import { monthEnd, monthStart } from './calendar-month'
import type { CalendarView } from './calendar-view'

export function todayOffScreen(view: CalendarView, date: string, today: string): boolean {
  if (view === 'list') return false
  if (view === 'day') return date !== today
  if (view === 'week') return !weekDatesOf(date).includes(today)
  return today < monthStart(date) || today > monthEnd(date)
}
