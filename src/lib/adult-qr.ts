import { photoSrc } from './photo-src'
import { safeNext } from './navigation'

const codePattern = /^[A-Za-z0-9_-]{1,256}$/
const continuationRoutes = new Set(['/login', '/onboarding', '/level', '/settings/business', '/settings/family'])
export const qrUnavailable = 'This link isn’t available.'
export const qrRequestsPath = '/messages?view=requests'

export function qrCode(value: unknown): string | null {
  return typeof value === 'string' && codePattern.test(value) && !/\s/.test(value) ? value : null
}

export function qrCodeAt(path: string): string | null {
  return path.startsWith('/q/') ? qrCode(path.slice(3)) : null
}

export function isQrPath(path: string): boolean {
  return path === '/q' || path.startsWith('/q/')
}

export function isQrContinuation(pathname: string, next: string | null): boolean {
  while (next && continuationRoutes.has(pathname)) {
    const local = safeNext(next, '')
    if (!local) return false
    const url = new URL(local, 'https://app.invalid')
    if (qrCodeAt(url.pathname) !== null) return true
    const inner = url.searchParams.get('next')
    if (!inner || inner.length >= next.length) return false
    pathname = url.pathname
    next = inner
  }
  return false
}

export function qrLoginPath(code: string): string {
  return `/login?next=${encodeURIComponent(`/q/${code}`)}`
}

export type QrState = 'none' | 'sent' | 'received' | 'connected'
export type QrOutcome = Exclude<QrState, 'none'>
export type QrAdult = { name: string; photoUrl: string | null; state: QrState; userId?: string; follow?: { following: boolean; followedBy: boolean; connected: boolean } }

const outcomes: ReadonlySet<unknown> = new Set(['sent', 'received', 'connected'])
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}

export function qrShareUrl(value: unknown, origin: string): string | null {
  const { eligible, code: raw, path } = record(value)
  const code = qrCode(raw)
  return eligible === true && code !== null && path === `/q/${code}` ? new URL(path, origin).href : null
}

export function qrAdult(value: unknown): QrAdult | null {
  const { available, name, photoUrl, state, userId, follow } = record(value)
  if (available !== true || typeof name !== 'string' || !name.trim() || (state !== 'none' && !outcomes.has(state))) return null
  const rel = record(follow)
  const parsed = typeof rel.following === 'boolean' && typeof rel.followedBy === 'boolean' && typeof rel.connected === 'boolean'
    ? { following: rel.following, followedBy: rel.followedBy, connected: rel.connected }
    : undefined
  return {
    name,
    photoUrl: photoSrc(typeof photoUrl === 'string' ? photoUrl : null),
    state: state as QrState,
    userId: typeof userId === 'string' && userId ? userId : undefined,
    follow: parsed,
  }
}

export function qrOutcome(value: unknown): QrOutcome | null {
  const data = record(value)
  return !('available' in data) && outcomes.has(data.state) ? data.state as QrOutcome : null
}
