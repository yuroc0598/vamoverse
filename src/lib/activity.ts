import { matchAppRoute } from './app-routes'
export type ActivityKind = 'screen' | 'tap' | 'submit' | 'search' | 'error' | 'crash' | 'command' | 'event'
export type PropValue = string | number | boolean | Array<string | number | boolean>
export type Props = Record<string, PropValue>

const ID = /^[a-z]{3}_[A-Za-z0-9]{1,40}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,40}(\.[A-Za-z0-9_-]{1,40}){0,3}$/
const SCREEN = /^[A-Za-z][A-Za-z0-9]{0,40}$/
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,40}$/
const BLOCKED_KEYS = /^(token|code|slug|phone|email|name|displayName|username|note|body|text|message|reason|q|query|image|data|password|currentPassword|birthDate|contacts|address|title|description|confirm)$/i

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}

export function isEventName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && NAME.test(value)
}

export function isScreenName(value: unknown): value is string {
  return typeof value === 'string' && SCREEN.test(value)
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value)
}

export function screenOf(path: string): { screen: string; props: Props } {
  const match = matchAppRoute(path)
  if (!match || !isScreenName(match.route.screen)) return { screen: 'other', props: {} }
  const props: Props = {}
  for (const [key, value] of Object.entries(match.params)) {
    if (KEY.test(key) && !BLOCKED_KEYS.test(key) && isId(value)) props[key] = value
  }
  return { screen: match.route.screen, props }
}
