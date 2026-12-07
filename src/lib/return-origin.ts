import { backTo, withFrom } from '@/lib/back'
import { validCalendarOrigin, originScope } from '@/lib/calendar-origin'
import type { CalendarScope } from '@/lib/calendar-scope'
import { ME_COPY, ME_TABS_COPY } from '@/lib/format'

export type MoneyView = 'pending' | 'completed'

const MONEY_VIEWS: readonly MoneyView[] = ['pending', 'completed']

export const parseMoneyView = (raw: unknown): MoneyView | null => (typeof raw === 'string' && (MONEY_VIEWS as readonly string[]).includes(raw) ? (raw as MoneyView) : null)

export const moneyOrigin = (view: MoneyView | null | undefined): string => (view ? `/money?view=${view}` : '/money')

export function validMoneyOrigin(from: string | undefined | null): string | null {
  if (typeof from !== 'string') return null
  const [path, query = ''] = from.split('#')[0].split('?')
  if (path !== '/money') return null
  if (from.length > 200) return '/money'
  return moneyOrigin(parseMoneyView(new URLSearchParams(query).get('view')))
}

export function knownOriginBack(from: string | undefined | null): { href: string; label: string } | null {
  const calendar = validCalendarOrigin(from)
  if (calendar) return { href: calendar, label: ME_TABS_COPY.calendar }
  const money = validMoneyOrigin(from)
  if (money) return { href: money, label: ME_COPY.money }
  return null
}

export function originBack(from: string | undefined | null, fallback: { href: string; label: string }): { href: string; label: string } {
  return knownOriginBack(from) ?? backTo(from, fallback)
}

const LIST_DETAIL_PATH = /^\/(?:sessions|events)\/[^/?#]+$/

export const listOriginPath = (path: string, origin: string | undefined): string => (origin && LIST_DETAIL_PATH.test(path) ? withFrom(path, origin) : path)

export function listOriginScope(scope: CalendarScope, origin: string): CalendarScope {
  const base = originScope(scope, origin)
  return { ...base, items: base.items.map((item) => ({ ...item, path: listOriginPath(item.path, origin) })) }
}
