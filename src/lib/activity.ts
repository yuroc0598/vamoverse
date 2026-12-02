import { matchAppRoute } from './app-routes'

export type ActivitySource = 'web' | 'ios' | 'server' | 'job' | 'stripe' | 'dev'
export type ActivityKind = 'screen' | 'tap' | 'submit' | 'search' | 'error' | 'crash' | 'command' | 'event'
export type PropValue = string | number | boolean | Array<string | number | boolean>
export type Props = Record<string, PropValue>

export const CLIENT_KINDS = ['screen', 'tap', 'submit', 'search', 'error', 'crash'] as const

const ID = /^[a-z]{3}_[A-Za-z0-9]{1,40}$/
const WORD = /^[A-Za-z0-9_.:-]{1,64}$/
const DIGITS = /^\+?\d{4,}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,40}(\.[A-Za-z0-9_-]{1,40}){0,3}$/
const SCREEN = /^[A-Za-z][A-Za-z0-9]{0,40}$/
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,40}$/
const BLOCKED_KEYS = /^(token|code|slug|phone|email|name|displayName|username|note|body|text|message|reason|q|query|image|data|password|currentPassword|birthDate|contacts|address|title|description|confirm)$/i
const MAX_BYTES = 1024
const MAX_ITEMS = 20
const CLIENT_NUMBER_LIMIT = 99999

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

function cleanScalar(value: unknown, client: boolean): string | number | boolean | undefined {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined
    if (client && (!Number.isInteger(value) || Math.abs(value) > CLIENT_NUMBER_LIMIT)) return undefined
    return value
  }
  if (typeof value === 'string' && WORD.test(value) && !DIGITS.test(value)) return value
  return undefined
}

export function cleanProps(raw: unknown, opts: { client?: boolean; trustedKeys?: boolean } = {}): Props {
  const out: Props = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  let bytes = 2
  for (const [key, value] of Object.entries(raw)) {
    if (!KEY.test(key) || (!opts.trustedKeys && BLOCKED_KEYS.test(key))) continue
    let clean: PropValue | undefined
    if (Array.isArray(value)) {
      const items = value.slice(0, MAX_ITEMS).map((v) => cleanScalar(v, !!opts.client)).filter((v): v is string | number | boolean => v !== undefined)
      clean = items.length ? items : undefined
    } else clean = cleanScalar(value, !!opts.client)
    if (clean === undefined) continue
    const size = JSON.stringify(key).length + JSON.stringify(clean).length + 2
    if (bytes + size > MAX_BYTES) break
    bytes += size
    out[key] = clean
  }
  return out
}

export function screenOf(path: string): { screen: string; props: Props } {
  const match = matchAppRoute(path)
  if (!match || !isScreenName(match.route.screen)) {
    const first = new URL(path, 'https://app.invalid').pathname.split('/').filter(Boolean)[0] ?? 'home'
    return { screen: isScreenName(first) ? first : 'other', props: {} }
  }
  const props: Props = {}
  for (const [key, value] of Object.entries(match.params)) {
    if (KEY.test(key) && !BLOCKED_KEYS.test(key) && isId(value)) props[key] = value
  }
  return { screen: match.route.screen, props }
}
