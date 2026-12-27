import { backTo, knownPlace, safeFrom, withFrom } from '@/lib/back'
import { validCalendarOrigin, originScope } from '@/lib/calendar-origin'
import type { CalendarScope, CalendarTypeKey } from '@/lib/calendar-scope'
import { ME_COPY, ME_TABS_COPY, SESSIONS_COPY } from '@/lib/format'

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

const SESSION_TYPES: readonly CalendarTypeKey[] = ['all', 'private', 'group', 'hitting', 'camp', 'tournament']
const SESSION_YEAR = /^\d{4}$/
const SESSION_MONTH = /^\d{4}-\d{2}$/

export function validSessionsOrigin(from: string | undefined | null): string | null {
  if (typeof from !== 'string') return null
  const [path, query = ''] = from.split('#')[0].split('?')
  if (path !== '/sessions') return null
  if (from.length > 400) return '/sessions'
  const params = new URLSearchParams(query)
  const kept = new URLSearchParams()
  const kid = params.get('kid')
  if (kid) kept.set('kid', kid)
  const type = params.get('type')
  if (type && SESSION_TYPES.includes(type as CalendarTypeKey)) kept.set('type', type)
  const year = params.get('year')
  if (year && SESSION_YEAR.test(year)) kept.set('year', year)
  const month = params.get('month')
  if (month && SESSION_MONTH.test(month)) kept.set('month', month)
  const text = kept.toString()
  return text ? `/sessions?${text}` : '/sessions'
}

export function knownOriginBack(from: string | undefined | null): { href: string; label: string } | null {
  const calendar = validCalendarOrigin(from)
  if (calendar) return { href: calendar, label: ME_TABS_COPY.calendar }
  const money = validMoneyOrigin(from)
  if (money) return { href: money, label: ME_COPY.money }
  const sessions = validSessionsOrigin(from)
  if (sessions) return { href: sessions, label: SESSIONS_COPY.title }
  return null
}

export function originBack(from: string | undefined | null, fallback: { href: string; label: string }): { href: string; label: string } {
  const known = knownOriginBack(from)
  if (known) return known
  const path = safeFrom(from)?.split(/[?#]/)[0]
  return path && knownPlace(path) ? backTo(from, fallback) : fallback
}

export function chatOrMoneyBack(from: string | undefined | null): { href: string; label: string } {
  const money = { href: '/money', label: ME_COPY.money }
  const chat = /^\/messages\/[^/?#]+$/.test(safeFrom(from)?.split(/[?#]/)[0] ?? '')
  return knownOriginBack(from) ?? (chat ? backTo(from, money) : money)
}

const LIST_DETAIL_PATH = /^\/(?:sessions|events)\/[^/?#]+(?:\?day=[^/?#&]+)?$/

export const listOriginPath = (path: string, origin: string | undefined): string => (origin && LIST_DETAIL_PATH.test(path) ? withFrom(path, origin) : path)

export function listOriginScope(scope: CalendarScope, origin: string): CalendarScope {
  const base = originScope(scope, origin)
  return { ...base, items: base.items.map((item) => ({ ...item, path: listOriginPath(item.path, origin) })) }
}
