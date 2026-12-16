import { backTo, withFrom } from '@/lib/back'
import { ME_TABS_COPY } from '@/lib/format'
import type { CalendarScope } from '@/lib/calendar-scope'
import { calendarHref, type CalendarState, type CalendarView } from '@/lib/calendar-view'
import type { TodoCard } from '@/server/modules/calendar/todo-list'

const VIEWS: readonly CalendarView[] = ['list', 'day', 'week', 'month']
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
  return calendarHref({
    ...(view && VIEWS.includes(view as CalendarView) ? { view: view as CalendarView } : {}),
    ...(date && isCivilDate(date) ? { date } : {}),
    ...(who && who.length <= WHO_MAX ? { who } : {}),
  })
}

export function backWithCalendarOrigin(from: string | undefined | null, fallback: { href: string; label: string }): { href: string; label: string } {
  const calendar = validCalendarOrigin(from)
  return calendar ? { href: calendar, label: ME_TABS_COPY.calendar } : backTo(from, fallback)
}

const DETAIL_PATH = /^\/(?:b|r)\/[^/?#]+(?:\?|$)/

export const originPath = (path: string, origin: string | undefined): string => (origin && DETAIL_PATH.test(path) ? withFrom(path, origin) : path)

export function originScope(scope: CalendarScope, origin: string): CalendarScope {
  return { ...scope, items: scope.items.map((item) => ({ ...item, path: originPath(item.path, origin) })) }
}

export function originCards(cards: TodoCard[], origin: string): TodoCard[] {
  return cards.map((card) => ({
    ...card,
    path: originPath(card.path, origin),
    actions: card.actions.map((action) => (action.key === 'accept' && action.path ? { ...action, path: originPath(action.path, origin) } : action)),
  }))
}
