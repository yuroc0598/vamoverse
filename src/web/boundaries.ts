import { createHmac, timingSafeEqual } from 'crypto'
import { PAY_SCOPE_SHAPE } from '@/lib/pay-scope'
import { secret } from './config'

const LENGTH = 22

export function chatBoundaryOf(authSessionKey: string): string {
  return createHmac('sha256', secret('LINK_SECRET')).update(`chat-session:v1:${authSessionKey}`).digest('base64url').slice(0, LENGTH)
}

export function chatBoundaryMatches(authSessionKey: string, given: unknown): boolean {
  if (typeof given !== 'string' || given.length !== LENGTH) return false
  const a = Buffer.from(given)
  const b = Buffer.from(chatBoundaryOf(authSessionKey))
  return a.length === b.length && timingSafeEqual(a, b)
}

export const GUEST_FIND_BOUNDARY = 'guest'

export function findBoundaryOf(authSessionKey: string): string {
  return createHmac('sha256', secret('LINK_SECRET')).update(`find-session:v1:${authSessionKey}`).digest('base64url').slice(0, LENGTH)
}

export function calendarScopeMarker(authSessionKey: string, userId: string, managed: { key: string; label: string }[]): string {
  const scope = managed.map((m) => [m.key, m.label]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return createHmac('sha256', secret('LINK_SECRET')).update(JSON.stringify(['calendar-scope', 1, authSessionKey, userId, scope])).digest().subarray(0, 16).toString('base64url')
}

export function payScopeOf(authSessionKey: string, userId: string, bookingId: string): string {
  const digest = createHmac('sha256', secret('LINK_SECRET')).update(JSON.stringify(['pay-card', 1, authSessionKey, userId, bookingId])).digest()
  const marker = digest.subarray(0, 16).toString('base64url')
  if (!PAY_SCOPE_SHAPE.test(marker)) throw new Error('pay scope marker has an unexpected shape')
  return marker
}
