import { withFrom } from '@/lib/back'
import type { CalendarScope, CalendarTypeKey } from '@/lib/calendar-scope'
import { calendarHref, type CalendarState, type CalendarView } from '@/lib/calendar-view'

const VIEWS: readonly CalendarView[] = ['list', 'day', 'week', 'month']
const TYPES: readonly CalendarTypeKey[] = ['all', 'private', 'group', 'hitting', 'camp', 'tournament']
const DAY = /^\d{4}-\d{2}-\d{2}$/
const WHO_MAX = 200

export const calendarOrigin = (state: Pick<CalendarState, 'view' | 'date' | 'who'>): string => calendarHref(state)

export const withCalendarOrigin = (href: string, origin: string): string => withFrom(href, origin)

export const isCivilDate = (value: string): boolean => {
  if (!DAY.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const at = new Date(Date.UTC(y, m - 1, d))
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d
}

const calendarPath = (from: string | undefined | null): boolean => typeof from === 'string' && from.split('#')[0].split('?')[0] === '/calendar'

export function validCalendarOrigin(from: string | undefined | null): string | null {
  if (!calendarPath(from)) return null
  if ((from as string).length > 400) return '/calendar'
  const params = new URLSearchParams((from as string).split('#')[0].split('?')[1] ?? '')
  const view = params.get('view')
  const date = params.get('date')
  const who = params.get('who')?.trim()
  const type = params.get('type')
  return calendarHref({
    ...(view && VIEWS.includes(view as CalendarView) ? { view: view as CalendarView } : {}),
    ...(date && isCivilDate(date) ? { date } : {}),
    ...(who && who.length <= WHO_MAX ? { who } : {}),
    ...(type && TYPES.includes(type as CalendarTypeKey) ? { type } : {}),
  })
}


const DETAIL_PATH = /^\/(?:b|r)\/[^/?#]+(?:\?|$)/

export const originPath = (path: string, origin: string | undefined): string => (origin && DETAIL_PATH.test(path) ? withFrom(path, origin) : path)

export function originScope(scope: CalendarScope, origin: string): CalendarScope {
  return { ...scope, items: scope.items.map((item) => ({ ...item, path: originPath(item.path, origin) })) }
}

