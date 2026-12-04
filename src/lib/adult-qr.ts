import { photoSrc } from './photo-src'

const codePattern = /^[A-Za-z0-9_-]{1,256}$/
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
  return ['/login', '/onboarding', '/level'].includes(pathname) && next !== null && qrCodeAt(next) !== null
}

export function qrLoginPath(code: string): string {
  return `/login?next=${encodeURIComponent(`/q/${code}`)}`
}

export type QrState = 'none' | 'sent' | 'received' | 'connected'
export type QrOutcome = Exclude<QrState, 'none'>
export type QrAdult = { name: string; photoUrl: string | null; state: QrState }

const outcomes: ReadonlySet<unknown> = new Set(['sent', 'received', 'connected'])
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}

export function qrShareUrl(value: unknown, origin: string): string | null {
  const { eligible, code: raw, path } = record(value)
  const code = qrCode(raw)
  return eligible === true && code !== null && path === `/q/${code}` ? new URL(path, origin).href : null
}

export function qrAdult(value: unknown): QrAdult | null {
  const { available, name, photoUrl, state } = record(value)
  if (available !== true || typeof name !== 'string' || !name.trim() || (state !== 'none' && !outcomes.has(state))) return null
  return { name, photoUrl: photoSrc(typeof photoUrl === 'string' ? photoUrl : null), state: state as QrState }
}

export function qrOutcome(value: unknown): QrOutcome | null {
  const data = record(value)
  return !('available' in data) && outcomes.has(data.state) ? data.state as QrOutcome : null
}
