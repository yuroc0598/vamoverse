import { BACK_COPY, ME_COPY, ME_LISTS_COPY, ME_TABS_COPY } from '@/lib/format'
import { safeNext } from '@/lib/navigation'

export function safeFrom(from: string | undefined | null): string | null {
  // Same rules as safeNext (backslash/control-char rejection, same-origin
  // check): '/\\evil.com' and '//evil.com' both fail closed here.
  const path = safeNext(from, '')
  if (!path) return null
  return path.slice(0, 300)
}

const LABELS: [RegExp, string][] = [
  [/^\/messages\/[^/]+(\/info)?$/, ME_TABS_COPY.chat],
  [/^\/messages(\/|$)/, ME_TABS_COPY.chat],
  [/^\/students(\/|$)/, ME_LISTS_COPY.students],
  [/^\/calendar(\/|$)/, ME_TABS_COPY.calendar],
  [/^\/sessions\//, BACK_COPY.lesson],
  [/^\/s\//, BACK_COPY.lesson],
  [/^\/b\//, BACK_COPY.booking],
  [/^\/r\//, BACK_COPY.booking],
  [/^\/e\//, BACK_COPY.camp],
  [/^\/events\//, BACK_COPY.camp],
  [/^\/p\//, BACK_COPY.coach],
  [/^\/money(\/|$)/, ME_COPY.money],
  [/^\/lessons(\/|$)/, ME_COPY.lessons],
  [/^\/find(\/|$)/, ME_TABS_COPY.find],
  [/^\/me(\/|$)/, ME_TABS_COPY.me],
  [/^\/people\//, BACK_COPY.person],
  [/^\/players\//, BACK_COPY.person],
]

export const knownPlace = (path: string): string | null => LABELS.find(([re]) => re.test(path))?.[1] ?? null

export function backTo(from: string | undefined | null, fallback: { href: string; label: string }, labels: Record<string, string> = {}): { href: string; label: string } {
  const href = safeFrom(from)
  if (!href) return fallback
  const path = href.split('?')[0]
  return { href, label: labels[path] ?? knownPlace(path) ?? BACK_COPY.back }
}

export const withFrom = (href: string, from: string) => `${href}${href.includes('?') ? '&' : '?'}from=${encodeURIComponent(from)}`
