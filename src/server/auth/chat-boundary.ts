import { createHmac, timingSafeEqual } from 'crypto'
import { secret } from '../config'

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
