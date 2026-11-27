import { createHmac, timingSafeEqual } from 'crypto'
import { appUrl, secret } from '../../config'

function sign(registrationId: string): string {
  return createHmac('sha256', secret('LINK_SECRET')).update(`registration:${registrationId}`).digest('base64url').slice(0, 32)
}

export const registrationPath = (registrationId: string) => `/r/${registrationId}?t=${sign(registrationId)}`
export const registrationUrl = (registrationId: string) => `${appUrl()}${registrationPath(registrationId)}`

export function verifyRegistrationToken(registrationId: string, token: string | null | undefined): boolean {
  if (!token) return false
  const a = Buffer.from(token)
  const b = Buffer.from(sign(registrationId))
  return a.length === b.length && timingSafeEqual(a, b)
}
