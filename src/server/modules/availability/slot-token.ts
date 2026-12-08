import { createHmac, timingSafeEqual } from 'crypto'
import { secret } from '../../config'

export interface SlotClaims { p: string; r: 'private' | 'hitting'; s: string; e: string; c: string | null; $: number; m: number; x: number }

const TTL_MS = 10 * 60_000

const key = () => createHmac('sha256', secret('AUTH_SECRET')).update('vamo:availability-slot:v1').digest()

export const courtTag = (courtId: string) => createHmac('sha256', key()).update(`court:${courtId}`).digest('base64url').slice(0, 22)

const sign = (payload: string) => createHmac('sha256', key()).update(payload).digest('base64url')

export function signSlot(claims: Omit<SlotClaims, 'x'>, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ ...claims, x: now + TTL_MS })).toString('base64url')
  return `${payload}.${sign(payload)}`
}

export function readSlot(token: string, now = Date.now()): SlotClaims | null {
  const [payload, given, extra] = token.split('.')
  if (!payload || !given || extra !== undefined) return null
  const expected = Buffer.from(sign(payload))
  const actual = Buffer.from(given)
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as SlotClaims
    if (typeof claims.p !== 'string' || typeof claims.s !== 'string' || typeof claims.e !== 'string' || typeof claims.m !== 'number' || typeof claims.$ !== 'number' || typeof claims.x !== 'number') return null
    if (claims.r !== 'private' && claims.r !== 'hitting') return null
    return claims.x > now ? claims : null
  } catch {
    return null
  }
}
