import { calendarHref, calendarState, type CalendarView } from '@/lib/calendar-view'

const VIEWS: readonly CalendarView[] = ['list', 'day', 'week', 'month']

const DAY = /^\d{4}-\d{2}-\d{2}$/

const WHO_MAX = 200

export function calendarCourtsHref({ view, date, who }: { view: CalendarView; date: string; who?: string | null }): string {
  const query = new URLSearchParams({ view, date })
  if (who) query.set('who', who)
  return `/calendar/courts?${query.toString()}`
}

export function calendarCourtsReturnHref(params: { view?: unknown; date?: unknown; who?: unknown }, today: string): string {
  const view = typeof params.view === 'string' && VIEWS.includes(params.view as CalendarView) ? params.view : undefined
  const date = typeof params.date === 'string' && DAY.test(params.date) && !Number.isNaN(Date.parse(params.date)) ? params.date : undefined
  const who = typeof params.who === 'string' && params.who.trim() && params.who.trim().length <= WHO_MAX ? params.who : undefined
  const state = calendarState({ view, date, who }, { today, saved: null, fallback: 'week', available: VIEWS })
  return calendarHref({ ...(view ? { view: state.view } : {}), ...(date ? { date: state.date } : {}), ...(who ? { who: state.who } : {}) })
}
