import { createHmac } from 'crypto'
import { secret } from '../config'

export function calendarScopeMarker(authSessionKey: string, userId: string, managed: { key: string; label: string }[]): string {
  const scope = managed.map((m) => [m.key, m.label]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return createHmac('sha256', secret('LINK_SECRET')).update(JSON.stringify(['calendar-scope', 1, authSessionKey, userId, scope])).digest().subarray(0, 16).toString('base64url')
}
